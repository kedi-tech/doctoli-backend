import { env } from '../config/env.js';
import { tx } from '../lib/prisma.js';
import { newPaymentRef } from '../lib/ids.js';
import { simulatorProvider } from '../integrations/mobile-money.js';
import { lockOrder, transitionOrder } from './order-core.js';

export function paymentView(p) {
  return {
    reference: p.reference,
    amount: p.amount,
    method: p.method,
    status: p.status,
    createdAt: p.createdAt.toISOString(),
    confirmedAt: p.confirmedAt?.toISOString() ?? null,
    failedAt: p.failedAt?.toISOString() ?? null,
    expiresAt: new Date(p.createdAt.getTime() + env.PAYMENT_TIMEOUT_MIN * 60_000).toISOString(),
  };
}

/**
 * Starts the patient-share payment once the quote is approved.
 * Mobile Money → a pending collection confirmed by webhook; cash → collected at handover.
 */
export async function startPayment(t, orderId, phone) {
  const order = await t.order.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, paymentMethod: true, patientShare: true } });
  if (order.patientShare === 0) {
    await t.order.update({ where: { id: orderId }, data: { paymentStatus: 'confirme' } });
    return null;
  }
  if (order.paymentMethod === 'especes') {
    await t.order.update({ where: { id: orderId }, data: { paymentStatus: 'a_encaisser' } });
    return null;
  }
  const reference = newPaymentRef();
  const { providerRef } = await simulatorProvider.requestCollection({ reference, amount: order.patientShare, phone });
  const payment = await t.payment.create({
    data: { reference, orderId, amount: order.patientShare, method: 'mobile_money', provider: simulatorProvider.name, providerRef },
  });
  await t.order.update({ where: { id: orderId }, data: { paymentStatus: 'en_attente' } });
  return payment;
}

/** Provider outcome (webhook or timeout). Idempotent: a settled payment is never changed again. */
export async function settlePayment(db, reference, outcome, reason) {
  return tx(db, async (t) => {
    const payment = await t.payment.findUnique({ where: { reference } });
    if (!payment) return { found: false };
    if (payment.status !== 'en_attente') return { found: true, status: payment.status, changed: false };
    const order = await lockOrder(t, payment.orderId);
    const now = new Date();
    if (outcome === 'confirme') {
      await t.payment.update({ where: { reference }, data: { status: 'confirme', confirmedAt: now } });
      await t.order.update({ where: { id: order.id }, data: { paymentStatus: 'confirme' } });
    } else {
      await t.payment.update({ where: { reference }, data: { status: 'echoue', failedAt: now } });
      await t.order.update({ where: { id: order.id }, data: { paymentStatus: 'echoue' } });
      if (order.status === 'EN_ATTENTE') {
        await transitionOrder(t, order, 'ECHEC_PAIEMENT', null, reason ?? 'Paiement refusé ou expiré');
      }
    }
    return { found: true, status: outcome, changed: true };
  });
}
