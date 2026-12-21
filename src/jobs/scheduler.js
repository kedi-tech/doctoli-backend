/**
 * Background jobs (§10). Every job uses conditional updates and row locks, so
 * running several API instances at once is safe (a job may simply find nothing to do).
 */
import { env } from '../config/env.js';
import { tx } from '../lib/prisma.js';
import { lockOrder, OFFER_TTL_MS, transitionOrder, createOffer } from '../services/order-core.js';
import { purgeClaimedImages } from '../services/account-deletion.js';
import { settlePayment } from '../services/payments.js';

/** Offers expire after 90 s; an order still waiting for a courier gets a fresh offer. */
async function expireOffers(app) {
  const now = new Date();
  const expired = await app.db.courierOffer.findMany({ where: { status: 'ouverte', expiresAt: { lte: now } }, select: { id: true, orderId: true }, take: 200 });
  let n = 0;
  for (const offer of expired) {
    await tx(app.db, async (t) => {
      const res = await t.courierOffer.updateMany({ where: { id: offer.id, status: 'ouverte' }, data: { status: 'expiree' } });
      if (res.count !== 1) return;
      n++;
      const order = await lockOrder(t, offer.orderId);
      const stillOpen = await t.courierOffer.count({ where: { orderId: order.id, status: 'ouverte' } });
      if (order.status === 'PREPARE' && !order.courierId && stillOpen === 0) await createOffer(t, order);
    });
  }
  return n;
}

/** Quotes past their expiry and orders the pharmacy never answered become EXPIREE. */
async function expireOrders(app) {
  const now = new Date();
  const unanswered = new Date(now.getTime() - env.ORDER_RESPONSE_TIMEOUT_MIN * 60_000);
  const candidates = await app.db.order.findMany({
    where: {
      OR: [
        { status: { in: ['EN_ATTENTE', 'EN_ATTENTE_ACCORD'] }, quoteStatus: 'envoye', quoteExpiresAt: { lt: now } },
        { status: 'EN_ATTENTE', quoteStatus: { in: ['aucun', 'brouillon'] }, createdAt: { lt: unanswered } },
      ],
    },
    select: { id: true },
    take: 200,
  });
  let n = 0;
  for (const { id } of candidates) {
    await tx(app.db, async (t) => {
      const order = await lockOrder(t, id);
      if (order.status !== 'EN_ATTENTE' && order.status !== 'EN_ATTENTE_ACCORD') return;
      if (order.paymentStatus === 'en_attente' || order.quoteStatus === 'accepte') return;
      await transitionOrder(t, order, 'EXPIREE', null, order.quoteStatus === 'envoye' ? 'Devis expiré' : 'Pas de réponse de la pharmacie');
      n++;
    });
  }
  return n;
}

/** Mobile Money collections without confirmation in time → ECHEC_PAIEMENT. */
async function timeoutPayments(app) {
  const limit = new Date(Date.now() - env.PAYMENT_TIMEOUT_MIN * 60_000);
  const pending = await app.db.payment.findMany({ where: { status: 'en_attente', createdAt: { lt: limit } }, select: { reference: true }, take: 200 });
  for (const p of pending) await settlePayment(app.db, p.reference, 'echoue', 'Paiement non confirmé dans le délai');
  return pending.length;
}

/** Member rights expire at validUntil. */
async function expireRights(app) {
  const res = await app.db.insuredMember.updateMany({ where: { status: 'verifie', validUntil: { lt: new Date() } }, data: { status: 'expire' } });
  return res.count;
}

/** Housekeeping: OTPs, idempotency records, replay nonces, dead sessions, photos of deleted accounts. */
async function purge(app) {
  const now = Date.now();
  const [a, b, c, d, images] = await Promise.all([
    app.db.otpChallenge.deleteMany({ where: { expiresAt: { lt: new Date(now - 86_400_000) } } }),
    app.db.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(now - 7 * 86_400_000) } } }),
    app.db.qrNonce.deleteMany({ where: { usedAt: { lt: new Date(now - 10 * 60_000) } } }),
    app.db.session.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date(now) } }, { revokedAt: { lt: new Date(now - 30 * 86_400_000) } }] } }),
    purgeClaimedImages(app.db),
  ]);
  return a.count + b.count + c.count + d.count + images;
}

const JOBS = [
  { name: 'expire-offers', everyMs: Math.min(OFFER_TTL_MS / 3, 30_000), run: expireOffers },
  { name: 'expire-orders', everyMs: 60_000, run: expireOrders },
  { name: 'timeout-payments', everyMs: 60_000, run: timeoutPayments },
  { name: 'expire-rights', everyMs: 15 * 60_000, run: expireRights },
  { name: 'purge', everyMs: 60 * 60_000, run: purge },
];

export function startJobs(app) {
  const running = new Set();
  const timers = JOBS.map((job) =>
    setInterval(async () => {
      if (running.has(job.name)) return; // never overlap the same job
      running.add(job.name);
      try {
        const n = await job.run(app);
        if (n > 0) app.log.info({ job: job.name, count: n }, 'job done');
      } catch (err) {
        app.log.error({ err, job: job.name }, 'job failed');
      } finally {
        running.delete(job.name);
      }
    }, job.everyMs),
  );
  timers.forEach((t) => t.unref());
  app.log.info({ jobs: JOBS.map((j) => j.name) }, 'background jobs started');
  return () => timers.forEach(clearInterval);
}

export const jobs = { expireOffers, expireOrders, timeoutPayments, expireRights, purge };
