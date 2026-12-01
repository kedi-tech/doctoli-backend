/**
 * Insurer reliability score shown to pharmacies (§5.7, insurer-score.ts).
 *
 * @typedef {object} ScoreClaim
 * @property {'a_soumettre' | 'soumise' | 'validee' | 'rejetee' | 'payee'} status
 * @property {Date | null} submittedAt
 * @property {Date | null} paidAt
 */

const DAY_MS = 86_400_000;

export function insurerScore(claims) {
  const paid = claims.filter((c) => c.status === 'payee' && c.submittedAt && c.paidAt);
  const averagePaymentDays =
    paid.length === 0
      ? null
      : Math.round((paid.reduce((sum, c) => sum + (c.paidAt.getTime() - c.submittedAt.getTime()), 0) / paid.length / DAY_MS) * 10) / 10;
  const decided = claims.filter((c) => c.status === 'validee' || c.status === 'rejetee' || c.status === 'payee');
  const rejected = decided.filter((c) => c.status === 'rejetee').length;
  return {
    averagePaymentDays,
    rejectionRatePercent: decided.length === 0 ? null : Math.round((100 * rejected) / decided.length),
    paidCount: paid.length,
    decidedCount: decided.length,
  };
}
