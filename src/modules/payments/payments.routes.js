import { z } from 'zod';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { verifyWebhookSignature } from '../../integrations/mobile-money.js';
import { settlePayment } from '../../services/payments.js';
import { parseJsonBody } from '../../plugins/json-parser.js';

const tags = ['Paiements'];

const webhookBody = z.object({
  reference: z.string().regex(/^PAY-[A-Z0-9]{8,20}$/),
  status: z.enum(['SUCCESS', 'FAILED']),
  providerRef: z.string().max(128).optional(),
  reason: z.string().max(255).optional(),
});

const paymentRoutes = async (app) => {
  // Keep the raw body in this scope only: the HMAC is computed over the exact bytes received.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 65_536 }, (req, body, done) => {
    try {
      req.rawBody = body;
      done(null, parseJsonBody(body));
    } catch (err) {
      done(err, undefined);
    }
  });

  app.post('/webhooks/mobile-money', {
    schema: {
      tags,
      summary: 'Confirmation Mobile Money (Orange Money / MTN MoMo), signée HMAC-SHA256',
      security: [],
      headers: z.object({ 'x-signature': z.string().min(10).max(200) }),
      body: webhookBody,
    },
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    handler: async (req) => {
      if (!verifyWebhookSignature(req.rawBody ?? '', req.headers['x-signature'])) {
        throw Errors.forbidden('Signature invalide.');
      }
      const result = await settlePayment(app.db, req.body.reference, req.body.status === 'SUCCESS' ? 'confirme' : 'echoue', req.body.reason);
      if (!result.found) throw Errors.notFound('Paiement');
      return { received: true, status: result.status, changed: result.changed };
    },
  });

  if (!env.isProd) {
    // Development helper: plays the provider's role for the patient's own payment.
    app.post('/dev/:reference/simulate', {
      schema: {
        tags,
        summary: '[DEV] Simuler la réponse de l’opérateur Mobile Money',
        params: z.object({ reference: z.string().regex(/^PAY-[A-Z0-9]{8,20}$/) }),
        body: z.object({ status: z.enum(['SUCCESS', 'FAILED']) }),
      },
      onRequest: app.requireApp('patient', ['patient']),
      handler: async (req) => {
        const payment = await app.db.payment.findUnique({ where: { reference: req.params.reference }, include: { order: { select: { patientId: true } } } });
        if (!payment || payment.order.patientId !== req.user.patientId) throw Errors.notFound('Paiement');
        const result = await settlePayment(app.db, req.params.reference, req.body.status === 'SUCCESS' ? 'confirme' : 'echoue', 'Simulation');
        return { status: result.found ? result.status : null };
      },
    });
  }

};

export default paymentRoutes;
