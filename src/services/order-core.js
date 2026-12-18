/**
 * Order core shared by every app: locking, state transitions, quote computation,
 * ceiling reservation, delivery side effects. All status writes go through
 * `transitionOrder`, which calls the state machine (§2.5).
 */
import { env } from '../config/env.js';
import { Errors } from '../lib/errors.js';
import { randomDigits } from '../lib/crypto.js';
import { gnf } from '../lib/prisma.js';
import { assertTransitionFor, isTerminal } from '../domain/order.js';
import { hasActiveRights, remainingCeiling } from '../domain/coverage.js';
import { preAuthorise } from '../domain/pre-authorisation.js';
import { distanceMetres } from '../domain/geo.js';
import { orderInclude } from '../views/includes.js';
import { returnStock, takeStock } from './stock.js';

export const OFFER_TTL_MS = 90_000;

/** Row lock (InnoDB `SELECT … FOR UPDATE`) for the rest of the transaction. */
export async function lockOrder(t, orderId) {
  await t.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
  const order = await t.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!order) throw Errors.notFound('Commande');
  return order;
}

export async function lockMember(t, memberId) {
  await t.$queryRaw`SELECT id FROM InsuredMember WHERE id = ${memberId} FOR UPDATE`;
  const member = await t.insuredMember.findUnique({ where: { id: memberId }, include: { beneficiaries: true, insurer: true } });
  if (!member) throw Errors.notFound('Assuré');
  return member;
}

export function loadOrder(t, orderId) {
  return t.order.findUnique({ where: { id: orderId }, include: orderInclude });
}

export async function transitionOrder(
  t,
  order,
  to,
  actor,
  note,
  data = {},
) {
  assertTransitionFor(order.fulfilment, order.status, to);
  // Optimistic guard on top of the row lock: the status must still be `from`.
  const res = await t.order.updateMany({ where: { id: order.id, status: order.status }, data: { ...data, status: to } });
  if (res.count !== 1) throw Errors.conflict('concurrent_update', 'La commande a été modifiée entre-temps. Actualisez.');
  await t.orderEvent.create({
    data: { orderId: order.id, fromState: order.status, toState: to, actorId: actor?.accountId ?? null, actorRole: actor?.role ?? 'system', note: note?.slice(0, 255) },
  });
  if (to === 'PREPARE') await takeStock(t, order);
  // A parcel that left and came back (RETOURNEE) is not put back on sale: the pharmacist decides.
  if (order.status === 'PREPARE' && to === 'ANNULEE_PATIENT') await returnStock(t, order);
  if (isTerminal(to) && to !== 'LIVRE') await releaseOnFailure(t, order.id, actor, note);
}

/**
 * Re-runs pre-authorisation on the order lines and stores shares and totals.
 * Rights are judged now; the ceiling is the member's current remaining ceiling.
 */
export async function recomputeQuote(t, order) {
  let rate = null;
  let remaining = 0;
  const formulary = new Map();

  if (order.kind === 'ORDONNANCE' && order.memberId && order.beneficiaryId) {
    const member = await t.insuredMember.findUnique({ where: { id: order.memberId }, include: { beneficiaries: true } });
    const beneficiary = member?.beneficiaries.find((b) => b.id === order.beneficiaryId);
    if (member && beneficiary && hasActiveRights(member, new Date())) {
      rate = beneficiary.coverageRateBps;
      // The order's own reservation is still available to it.
      remaining = remainingCeiling({ annualCeiling: gnf(member.annualCeiling), consumed: gnf(member.consumed) - order.reservedCeiling });
      const ids = order.lines.map((l) => l.catalogueItemId).filter((x) => x !== null);
      const entries = await t.formularyEntry.findMany({ where: { insurerId: member.insurerId, catalogueItemId: { in: ids } } });
      for (const e of entries) formulary.set(e.catalogueItemId, { covered: e.covered, rateBps: e.rateBps, requiresPriorAuthorisation: e.requiresPriorAuthorisation });
    }
  }

  const result = preAuthorise({
    lines: order.lines.map((l) => ({
      id: l.id,
      catalogueItemId: l.catalogueItemId,
      amount: l.amount,
      refused: l.refused,
      authorisationStatus: l.authorisationStatus,
      authorisationNumber: l.authorisationNumber,
    })),
    formulary,
    beneficiaryRateBps: rate,
    remainingCeiling: remaining,
  });

  for (const line of result.lines) {
    await t.quoteLine.update({
      where: { id: line.id },
      data: {
        covered: line.covered,
        coverageRateBps: line.coverageRateBps,
        requiresPriorAuthorisation: line.requiresPriorAuthorisation,
        authorisationStatus: line.authorisationStatus,
        insurerShare: line.insurerShare,
        patientShare: line.patientShare,
      },
    });
  }
  const linesTotal = order.lines.filter((l) => !l.refused).reduce((s, l) => s + l.amount, 0);
  await t.order.update({
    where: { id: order.id },
    data: {
      totalAmount: linesTotal + order.deliveryFee,
      insurerShare: result.insurerShare,
      // The delivery fee is charged to the patient and never reimbursed.
      patientShare: result.patientShare + order.deliveryFee,
    },
  });
  return result;
}

/** Reserves the insurer share on the member ceiling (under the member row lock). */
export async function reserveCeiling(t, orderId) {
  const order = await t.order.findUniqueOrThrow({ where: { id: orderId }, select: { memberId: true, insurerShare: true, reservedCeiling: true } });
  if (!order.memberId) return;
  const delta = order.insurerShare - order.reservedCeiling;
  if (delta === 0) return;
  await t.insuredMember.update({ where: { id: order.memberId }, data: { consumed: { increment: BigInt(delta) } } });
  await t.order.update({ where: { id: orderId }, data: { reservedCeiling: order.insurerShare } });
}

/** Failed/cancelled orders give back their ceiling reservation and refund a confirmed payment. */
async function releaseOnFailure(t, orderId, actor, note) {
  const order = await t.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { memberId: true, reservedCeiling: true, paymentStatus: true, patientShare: true },
  });
  if (order.memberId && order.reservedCeiling > 0) {
    await t.insuredMember.update({ where: { id: order.memberId }, data: { consumed: { decrement: BigInt(order.reservedCeiling) } } });
    await t.order.update({ where: { id: orderId }, data: { reservedCeiling: 0 } });
  }
  await t.courierOffer.updateMany({ where: { orderId, status: 'ouverte' }, data: { status: 'annulee' } });
  if (order.paymentStatus === 'confirme' && order.patientShare > 0) {
    const already = await t.refund.findFirst({ where: { orderId, role: 'system' } });
    if (!already) {
      await t.refund.create({
        data: { orderId, amount: order.patientShare, reason: `Remboursement automatique : ${note ?? 'commande non aboutie'}`.slice(0, 255), requestedById: actor?.accountId ?? 'system', role: 'system' },
      });
    }
  }
}

export function quoteExpiry(now = new Date()) {
  return new Date(now.getTime() + env.QUOTE_TTL_MIN * 60_000);
}

export function newRetraitCode() {
  return randomDigits(6);
}

/** New courier offer for a livraison order at PREPARE (zone, distance and fee only). */
export async function createOffer(t, order) {
  const address = order.deliveryAddress;
  const distance = address ? Math.round(distanceMetres({ lat: order.pharmacy.lat, lng: order.pharmacy.lng }, address)) : 0;
  await t.courierOffer.create({
    data: {
      orderId: order.id,
      zone: address ? `${order.pharmacy.commune} → ${address.commune}` : order.pharmacy.commune,
      distanceMetres: distance,
      fee: env.COURIER_FEE_GNF,
      expiresAt: new Date(Date.now() + OFFER_TTL_MS),
    },
  });
}

export async function issueReceptionToken(t, orderId, now = new Date()) {
  await t.receptionToken.updateMany({ where: { orderId, rotatedAt: null }, data: { rotatedAt: now } });
  return t.receptionToken.create({ data: { orderId, code: randomDigits(6), issuedAt: now } });
}
