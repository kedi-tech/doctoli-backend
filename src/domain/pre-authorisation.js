import { splitCovered } from './money.js';

/**
 * Per-line pre-authorisation (pre-authorisation.ts `preAuthorise`):
 * - the ceiling is consumed line by line in input order;
 * - a line absent from the formulary, or `covered: false`, is paid by the patient;
 * - a line needing prior authorisation is paid by the patient until a number is granted;
 * - rate = entry.rateBps ?? beneficiary rate.
 * Lines refused by the patient are not dispensed and count for nothing.
 * Without a beneficiary (uninsured / rights inactive), everything is patient-paid.
 */
export function preAuthorise(params
) {
  let remaining = params.remainingCeiling;
  let insurerTotal = 0;
  let patientTotal = 0;
  let awaiting = false;

  const lines = params.lines.map((line) => {
    const entry = line.catalogueItemId ? params.formulary.get(line.catalogueItemId) : undefined;
    const requiresPA = Boolean(entry?.covered && entry.requiresPriorAuthorisation);
    let authorisationStatus = requiresPA
      ? line.authorisationStatus === 'non_requise'
        ? 'en_attente'
        : line.authorisationStatus
      : 'non_requise';
    if (requiresPA && line.authorisationNumber && authorisationStatus !== 'refusee') authorisationStatus = 'accordee';

    const base = { id: line.id, requiresPriorAuthorisation: requiresPA, authorisationStatus };

    if (line.refused) {
      return { ...base, covered: false, coverageRateBps: 0, insurerShare: 0, patientShare: 0 };
    }
    if (params.beneficiaryRateBps === null || !entry || !entry.covered) {
      patientTotal += line.amount;
      return { ...base, covered: false, coverageRateBps: 0, insurerShare: 0, patientShare: line.amount };
    }
    const rate = entry.rateBps ?? params.beneficiaryRateBps;
    if (requiresPA && authorisationStatus !== 'accordee') {
      if (authorisationStatus === 'en_attente') awaiting = true;
      patientTotal += line.amount;
      return { ...base, covered: true, coverageRateBps: rate, insurerShare: 0, patientShare: line.amount };
    }
    const split = splitCovered(line.amount, rate, remaining);
    remaining -= split.insurerShare;
    insurerTotal += split.insurerShare;
    patientTotal += split.patientShare;
    return { ...base, covered: true, coverageRateBps: rate, ...split };
  });

  return { lines, insurerShare: insurerTotal, patientShare: patientTotal, awaitingAuthorisation: awaiting };
}
