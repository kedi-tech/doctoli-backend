import { remainingCeiling, rightsAt } from '../domain/coverage.js';
import { gnf } from '../lib/prisma.js';

export function memberRights(m, now = new Date()) {
  const ceiling = gnf(m.annualCeiling);
  const consumed = gnf(m.consumed);
  return {
    rights: rightsAt(m, now),
    validUntil: m.validUntil.toISOString(),
    annualCeiling: ceiling,
    consumed,
    remainingCeiling: remainingCeiling({ annualCeiling: ceiling, consumed }),
  };
}

const beneficiaries = (m) =>
  m.beneficiaries.map((b) => ({ id: b.id, fullName: b.fullName, relation: b.relation, coverageRateBps: b.coverageRateBps }));

/** Patient's own member card. The QR key is never sent here (see /member/qr-key). */
export function toPatientMemberView(m, now = new Date()) {
  return {
    id: m.id,
    insurer: m.insurer,
    company: m.company,
    policyNumber: m.policyNumber,
    memberNumber: m.memberNumber,
    holderName: m.holderName,
    status: m.status,
    ...memberRights(m, now),
    beneficiaries: beneficiaries(m),
  };
}

/** Insurer portal row (members are always the caller's own insurer's). */
export function toInsurerMemberView(m, now = new Date()) {
  return {
    id: m.id,
    holderName: m.holderName,
    policyNumber: m.policyNumber,
    memberNumber: m.memberNumber,
    company: m.company,
    status: m.status,
    ...memberRights(m, now),
    beneficiaries: beneficiaries(m),
  };
}

/** Front desk: rights and the scanned beneficiary only — no consultations, diagnoses or prescriptions. */
export function toFrontDeskMemberView(m, beneficiaryId, inNetwork, now = new Date()) {
  const b = m.beneficiaries.find((x) => x.id === beneficiaryId);
  return {
    memberId: m.id,
    holderName: m.holderName,
    memberNumber: m.memberNumber,
    insurer: m.insurer,
    beneficiary: { id: b.id, fullName: b.fullName, relation: b.relation, coverageRateBps: b.coverageRateBps },
    ...memberRights(m, now),
    inNetwork,
    networkMessage: inNetwork ? null : `Cet établissement n'est pas dans le réseau de ${m.insurer.name}.`,
  };
}
