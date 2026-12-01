/**
 * Money rules (§2.4). GNF has no minor unit: every amount is a non-negative
 * integer. Rates are basis points (0–10 000).
 *
 * @typedef {number} Gnf
 * @typedef {number} Bps
 */

export const BPS_DENOMINATOR = 10_000;

export function isGnf(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function assertGnf(value, label = 'montant') {
  if (!isGnf(value)) throw new RangeError(`${label} must be a non-negative integer GNF amount`);
  return value;
}

export function assertBps(value, label = 'taux') {
  if (!Number.isInteger(value) || value < 0 || value > BPS_DENOMINATOR) {
    throw new RangeError(`${label} must be an integer between 0 and 10000 bps`);
  }
  return value;
}

/** floor(amount × rate / 10 000), computed exactly on integers. */
export function shareOf(amount, rateBps) {
  assertGnf(amount);
  assertBps(rateBps);
  return Math.floor((amount * rateBps) / BPS_DENOMINATOR);
}
/**
 * Insurer share = floor(amount × rate), capped at the remaining ceiling.
 * The patient pays the remainder (money.ts `splitCovered`).
 */
export function splitCovered(amount, rateBps, remainingCeiling) {
  assertGnf(remainingCeiling, 'plafond restant');
  const insurerShare = Math.min(shareOf(amount, rateBps), remainingCeiling);
  return { insurerShare, patientShare: amount - insurerShare };
}

/** Line total = unit price × quantity, refusing anything that is not integer GNF. */
export function lineAmount(unitPrice, quantity) {
  assertGnf(unitPrice, 'prix unitaire');
  if (!Number.isInteger(quantity) || quantity <= 0) throw new RangeError('quantity must be a positive integer');
  return assertGnf(unitPrice * quantity);
}
