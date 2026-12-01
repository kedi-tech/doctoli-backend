import { gnf } from '../lib/prisma.js';
import { claimIdForOrder, claimIdForVoucher } from '../lib/ids.js';
import { detectFraud } from '../domain/fraud.js';
import { snapshot } from '../lib/audit.js';

/**
 * Invoice created automatically when an insured order reaches LIVRE (§5.7),
 * through either fulfilment. Idempotent per order. Uninsured, direct and
 * zero-insurer-share orders produce no invoice.
 */
export async function createClaimForOrder(t, order, proof, varianceMetres) {
  if (order.kind !== 'ORDONNANCE' || !order.memberId || !order.member || order.insurerShare <= 0) return null;
  const id = claimIdForOrder(order.id);
  const existing = await t.claim.findUnique({ where: { id }, select: { id: true } });
  if (existing) return id;
  const fingerprint = await t.prescriptionFingerprint.findUnique({ where: { orderId: order.id }, select: { fingerprint: true } });
  await t.claim.create({
    data: {
      id,
      source: 'pharmacie',
      orderId: order.id,
      insurerId: order.member.insurerId,
      establishmentId: order.pharmacyId,
      memberId: order.memberId,
      beneficiaryId: order.beneficiaryId,
      lines: order.lines
        .filter((l) => !l.refused)
        .map((l) => ({
          name: l.name,
          catalogueItemId: l.catalogueItemId,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          amount: l.amount,
          coverageRateBps: l.coverageRateBps,
          authorisationNumber: l.authorisationNumber,
          insurerShare: l.insurerShare,
          patientShare: l.patientShare,
        })),
      claimedAmount: order.insurerShare,
      patientShare: order.patientShare,
      proof: snapshot(proof),
      fingerprint: fingerprint?.fingerprint ?? null,
      varianceMetres,
      status: 'soumise',
      submittedAt: new Date(),
    },
  });
  return id;
}

/** Care vouchers also produce claims (when the care is delivered: voucher `utilise`). */
export async function createClaimForVoucher(
  t,
  v,
  member,
  proof,
) {
  if (v.insurerShare <= 0) return null;
  const id = claimIdForVoucher(v.id);
  const existing = await t.claim.findUnique({ where: { id }, select: { id: true } });
  if (existing) return id;
  await t.claim.create({
    data: {
      id,
      source: 'etablissement',
      voucherId: v.id,
      insurerId: member.insurerId,
      establishmentId: v.establishmentId,
      memberId: v.memberId,
      beneficiaryId: v.beneficiaryId,
      lines: [{ act: v.act, label: v.actLabel, amount: v.tariff, insurerShare: v.insurerShare, patientShare: v.patientShare }],
      claimedAmount: v.insurerShare,
      patientShare: v.patientShare,
      proof,
      status: 'soumise',
      submittedAt: new Date(),
    },
  });
  return id;
}

const FRAUD_LOOKBACK_MS = 365 * 86_400_000;

/**
 * Recomputes fraud signals for one insurer (§10). Signals are upserted by a
 * stable key so a reviewed signal keeps its review; vanished ones are deactivated.
 */
export async function recomputeFraudSignals(db, insurerId) {
  const since = new Date(Date.now() - FRAUD_LOOKBACK_MS);
  const claims = await db.claim.findMany({
    where: { insurerId, submittedAt: { gte: since } },
    select: { id: true, memberId: true, establishmentId: true, fingerprint: true, claimedAmount: true, submittedAt: true, varianceMetres: true },
  });
  const memberIds = [...new Set(claims.map((c) => c.memberId))];
  const members = await db.insuredMember.findMany({ where: { id: { in: memberIds } }, select: { id: true, annualCeiling: true, consumed: true } });

  // `consumed` already includes these claims' reservations: start from consumed minus them.
  const claimedByMember = new Map();
  for (const c of claims) claimedByMember.set(c.memberId, (claimedByMember.get(c.memberId) ?? 0) + c.claimedAmount);
  const memberMap = new Map(
    members.map((m) => [m.id, { id: m.id, annualCeiling: gnf(m.annualCeiling), consumed: Math.max(0, gnf(m.consumed) - (claimedByMember.get(m.id) ?? 0)) }]),
  );

  const input = claims.map((c) => ({ ...c, submittedAt: c.submittedAt ?? new Date(0) }));
  const signals = detectFraud(input, memberMap);
  const keys = signals.map((s) => s.key);

  for (const s of signals) {
    await db.fraudSignal.upsert({
      where: { key: s.key },
      create: { insurerId, kind: s.kind, key: s.key, claimIds: s.claimIds, memberId: s.memberId },
      update: { active: true, claimIds: s.claimIds },
    });
  }
  await db.fraudSignal.updateMany({ where: { insurerId, active: true, key: { notIn: keys.length ? keys : ['__none__'] } }, data: { active: false } });
  return signals.length;
}
