import { splitCovered } from './money.js';

/** `expire` once now > validUntil, otherwise the stored status (coverage.ts `rightsAt`). */
export function rightsAt(member, now) {
  if (now.getTime() > member.validUntil.getTime()) return 'expire';
  return member.status;
}

export function hasActiveRights(member, now) {
  return rightsAt(member, now) === 'verifie';
}

export function remainingCeiling(member) {
  return Math.max(0, member.annualCeiling - member.consumed);
}

/** Care voucher split: beneficiary's own rate, capped by the remaining ceiling (care-voucher.ts `splitShares`). */
export function splitShares(tariff, beneficiaryRateBps, remaining) {
  return splitCovered(tariff, beneficiaryRateBps, remaining);
}
