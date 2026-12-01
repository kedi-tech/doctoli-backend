import fp from 'fastify-plugin';
import { Prisma } from '@prisma/client';
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from 'fastify-type-provider-zod';
import { AppError, Errors } from '../lib/errors.js';
import { InvalidTransitionError } from '../domain/order.js';

/**
 * Every error leaves as `{ code, message }` with a French message (§7).
 * Internal details (stack, SQL, English domain errors) are logged, never sent.
 */
export default fp(
  async (app) => {
    app.setErrorHandler((err, req, reply) => {
      const send = (e) => {
        const body = { code: e.code, message: e.message };
        if (e.details !== undefined) body.details = e.details;
        return reply.status(e.statusCode).send(body);
      };

      if (err instanceof AppError) return send(err);

      if (hasZodFastifySchemaValidationErrors(err)) {
        const details = err.validation.map((v) => ({ path: v.instancePath || '/', message: v.message }));
        return send(Errors.validation(details));
      }
      if (err instanceof InvalidTransitionError) {
        req.log.warn({ from: err.from, to: err.to, fulfilment: err.fulfilment }, 'invalid order transition');
        return send(Errors.invalidTransition());
      }
      if (err instanceof Prisma.PrismaClientKnownRequestError) {
        if (err.code === 'P2002') return send(Errors.conflict('already_exists', 'Cette ressource existe déjà.'));
        if (err.code === 'P2025') return send(Errors.notFound());
        if (err.code === 'P2034') return send(Errors.conflict('concurrent_update', 'Opération concurrente détectée. Réessayez.'));
      }
      if (isResponseSerializationError(err)) {
        req.log.error({ err }, 'response serialization failed');
        return send(new AppError(500, 'internal_error', 'Une erreur interne est survenue. Réessayez plus tard.'));
      }

      const e = err;
      if (e.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return send(new AppError(413, 'payload_too_large', 'Requête trop volumineuse.'));
      if (e.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') return send(new AppError(415, 'unsupported_media_type', 'Type de contenu non supporté (JSON attendu).'));
      if (e.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || e.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') return send(new AppError(400, 'invalid_json', 'Corps JSON invalide.'));
      if (e.statusCode === 429) return send(Errors.tooManyRequests());
      if (e.code?.startsWith('FST_JWT')) return send(Errors.unauthenticated());
      if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
        return send(new AppError(e.statusCode, 'bad_request', 'Requête invalide.'));
      }

      req.log.error({ err }, 'unhandled error');
      return send(new AppError(500, 'internal_error', 'Une erreur interne est survenue. Réessayez plus tard.'));
    });

    app.setNotFoundHandler((_req, reply) => reply.status(404).send({ code: 'route_not_found', message: 'Ressource introuvable.' }));
  },
  { name: 'error-handler' },
);
