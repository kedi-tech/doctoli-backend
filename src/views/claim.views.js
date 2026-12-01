import { FRAUD_LABELS } from '../domain/fraud.js';

const iso = (d) => (d ? d.toISOString() : null);

export function fraudBadge(s) {
  const kind = s.kind;
  return { id: s.id, kind, label: FRAUD_LABELS[kind] ?? kind, reviewed: s.reviewedAt !== null };
}

/** InsurerClaimView: never `patientPhone`, never `deliveryAddress`. */
export function toInsurerClaimView(c, badges = []) {
  return {
    id: c.id,
    source: c.source,
    orderId: c.orderId,
    voucherId: c.voucherId,
    establishment: c.establishment,
    member: { id: c.member.id, holderName: c.member.holderName, memberNumber: c.member.memberNumber, policyNumber: c.member.policyNumber },
    beneficiary: c.beneficiary,
    lines: c.lines,
    claimedAmount: c.claimedAmount,
    patientShare: c.patientShare,
    approvedAmount: c.approvedAmount,
    status: c.status,
    rejectionCode: c.rejectionCode,
    batchId: c.batchId,
    submittedAt: iso(c.submittedAt),
    decidedAt: iso(c.decidedAt),
    paidAt: iso(c.paidAt),
    proof: c.proof,
    hasProof: c.proof !== null,
    varianceMetres: c.varianceMetres,
    varianceWarning: c.varianceMetres !== null && c.varianceMetres > 500 ? 'Livraison à plus de 500 m de l’adresse enregistrée.' : null,
    fraud: badges,
  };
}

/** Pharmacy / establishment side of its own invoices (no member internals beyond names). */
export function toEstablishmentInvoiceView(c) {
  return {
    id: c.id,
    orderId: c.orderId,
    voucherId: c.voucherId,
    beneficiary: c.beneficiary ? { fullName: c.beneficiary.fullName } : null,
    lines: c.lines,
    claimedAmount: c.claimedAmount,
    patientShare: c.patientShare,
    approvedAmount: c.approvedAmount,
    status: c.status,
    rejectionCode: c.rejectionCode,
    batchId: c.batchId,
    submittedAt: iso(c.submittedAt),
    decidedAt: iso(c.decidedAt),
    paidAt: iso(c.paidAt),
  };
}
