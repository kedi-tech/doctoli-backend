import { createClaimForOrder } from './claims.js';

/**
 * Side effects when an order reaches LIVRE, in the same transaction:
 * courier fee credited to the wallet (once), cash marked collected,
 * insurer invoice created once. Returns the insurer id to recompute fraud for.
 */
export async function onDelivered(
  t,
  order,
  proof,
  varianceMetres,
) {
  if (order.fulfilment === 'livraison' && order.courierId) {
    const offer = await t.courierOffer.findFirst({ where: { orderId: order.id, status: 'acceptee' }, orderBy: { acceptedAt: 'desc' } });
    const fee = offer?.fee ?? 0;
    const already = await t.walletEntry.findUnique({ where: { orderId: order.id } });
    if (fee > 0 && !already) {
      await t.walletEntry.create({ data: { courierId: order.courierId, amount: fee, kind: 'gain', orderId: order.id } });
      await t.courier.update({ where: { id: order.courierId }, data: { walletBalance: { increment: BigInt(fee) } } });
    }
  }
  if (order.paymentStatus === 'a_encaisser') {
    await t.order.update({ where: { id: order.id }, data: { paymentStatus: 'encaisse' } });
  }
  const claimId = await createClaimForOrder(t, order, proof, varianceMetres);
  return { claimId, insurerId: claimId ? (order.member?.insurerId ?? null) : null };
}
