/**
 * Role projections of an order (§2.1, dto.ts). Each view is built field by field
 * from a whitelist: fields a role must not see are absent from the JSON, never null.
 */
import { pickupLabel } from '../domain/checkpoint.js';

const iso = (d) => (d ? d.toISOString() : null);

function quoteSummary(o) {
  const awaitingAuthorisation = o.lines.some((l) => !l.refused && l.authorisationStatus === 'en_attente');
  return {
    status: o.quoteStatus,
    sentAt: iso(o.quoteSentAt),
    expiresAt: iso(o.quoteExpiresAt),
    approvedAt: iso(o.quoteApprovedAt),
    deliveryFee: o.deliveryFee,
    totalAmount: o.totalAmount,
    insurerShare: o.insurerShare,
    patientShare: o.patientShare,
    awaitingAuthorisation,
  };
}

function quoteLines(o) {
  return o.lines.map((l) => ({
    id: l.id,
    catalogueItemId: l.catalogueItemId,
    name: l.name,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    amount: l.amount,
    covered: l.covered,
    coverageRateBps: l.coverageRateBps,
    requiresPriorAuthorisation: l.requiresPriorAuthorisation,
    authorisationStatus: l.authorisationStatus,
    authorisationNumber: l.authorisationNumber,
    refused: l.refused,
    insurerShare: l.insurerShare,
    patientShare: l.patientShare,
  }));
}

function prescriptionSummary(o) {
  const p = o.prescription;
  if (!p) return null;
  return {
    id: p.id,
    source: p.source,
    prescriberName: p.prescriberName,
    prescriberEstablishmentId: p.prescriberEstablishmentId,
    issuedAt: p.issuedAt.toISOString(),
    lines: p.lines,
    hasImage: p.imageFileId !== null,
    voucherId: p.voucherId,
  };
}

const timeline = (o) => o.events.map((e) => ({ from: e.fromState, to: e.toState, at: e.at.toISOString() }));
const checks = (o) => (o.checks) ?? [];

/** Patient: their own order, including their address and counter code availability. */
export function toPatientOrderView(o) {
  return {
    id: o.id,
    kind: o.kind,
    fulfilment: o.fulfilment,
    status: o.status,
    pharmacy: o.pharmacy,
    beneficiary: o.beneficiary ? { id: o.beneficiary.id, fullName: o.beneficiary.fullName, relation: o.beneficiary.relation } : null,
    insurer: o.member ? o.member.insurer : null,
    prescription: prescriptionSummary(o),
    checks: checks(o),
    lines: quoteLines(o),
    quote: quoteSummary(o),
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    deliveryAddress: (o.deliveryAddress) ?? null,
    courier: o.courier && o.status === 'EN_COURS_DE_LIVRAISON' ? { firstName: o.courier.fullName.split(' ')[0] } : null,
    hasCounterCode: o.fulfilment === 'retrait' && o.retraitCode !== null,
    handover: (o.handoverProof) ?? null,
    rejectionReason: o.rejectionReason,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    deliveredAt: iso(o.deliveredAt),
    timeline: timeline(o),
  };
}

/** PharmacistOrderView: never `deliveryAddress`, never the patient phone. */
export function toPharmacistOrderView(o) {
  const attestation = o.attestations[0];
  return {
    id: o.id,
    kind: o.kind,
    fulfilment: o.fulfilment,
    status: o.status,
    patient: { firstName: o.patient.firstName, lastName: o.patient.lastName },
    beneficiary: o.beneficiary ? { fullName: o.beneficiary.fullName, relation: o.beneficiary.relation } : null,
    insurer: o.member ? o.member.insurer : null,
    prescription: prescriptionSummary(o),
    checks: checks(o),
    requestedItems: o.requestedItems,
    lines: quoteLines(o),
    quote: quoteSummary(o),
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    courier: o.courier ? { id: o.courier.id, fullName: o.courier.fullName } : null,
    pickupLabel: o.fulfilment === 'livraison' ? pickupLabel(o.id) : null,
    courierHandedOverAt: iso(o.pharmacistHandoverAt),
    attestation: attestation ? { id: attestation.id, clinicId: attestation.clinicId, status: attestation.status, decidedAt: iso(attestation.decidedAt) } : null,
    handover: (o.handoverProof) ?? null,
    createdAt: o.createdAt.toISOString(),
    preparedAt: iso(o.preparedAt),
    deliveredAt: iso(o.deliveredAt),
  };
}

/** CourierMissionOffer: zone, distance and fee only. */
export function toCourierOfferView(offer) {
  return {
    id: offer.id,
    zone: offer.zone,
    distanceMetres: offer.distanceMetres,
    fee: offer.fee,
    expiresAt: offer.expiresAt.toISOString(),
  };
}

/**
 * CourierPickupView before the pickup scan: no `dropoff` at all.
 * After the pickup scan, for the assigned courier only, the dropoff unlocks
 * (address, recipient first name and a proxy phone — never the real number).
 */
export function toCourierMissionView(o, fee, proxyPhone) {
  const base = {
    orderId: o.id,
    status: o.status,
    fee,
    pickup: {
      name: o.pharmacy.name,
      address: o.pharmacy.address,
      commune: o.pharmacy.commune,
      location: { lat: o.pharmacy.lat, lng: o.pharmacy.lng },
      phone: o.pharmacy.phone,
    },
    paymentToCollect: o.paymentStatus === 'a_encaisser' ? o.patientShare : 0,
    pickedUpAt: iso(o.pickedUpAt),
  };
  const unlocked = o.pickedUpAt !== null && (o.status === 'EN_COURS_DE_LIVRAISON' || o.status === 'LIVRAISON_ECHOUEE');
  if (!unlocked) return base;
  const address = o.deliveryAddress;
  return {
    ...base,
    dropoff: address
      ? {
          address: address.label,
          commune: address.commune,
          location: { lat: address.lat, lng: address.lng },
          instructions: address.instructions ?? null,
          firstName: address.recipientFirstName ?? o.patient.firstName ?? null,
          proxyPhone,
        }
      : null,
  };
}

/** Ops: logistics and money only — never medicine names, diagnosis or prescription. */
export function toOpsOrderView(o, refunds = []) {
  const address = o.deliveryAddress;
  return {
    id: o.id,
    kind: o.kind,
    fulfilment: o.fulfilment,
    status: o.status,
    pharmacy: { id: o.pharmacy.id, name: o.pharmacy.name, commune: o.pharmacy.commune, phone: o.pharmacy.phone },
    courier: o.courier ? { id: o.courier.id, fullName: o.courier.fullName } : null,
    delivery: address ? { commune: address.commune, label: address.label } : null,
    lineCount: o.lines.filter((l) => !l.refused).length,
    money: {
      totalAmount: o.totalAmount,
      insurerShare: o.insurerShare,
      patientShare: o.patientShare,
      deliveryFee: o.deliveryFee,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      refunded: refunds.reduce((s, r) => s + r.amount, 0),
    },
    lastRelaunchAt: iso(o.lastRelaunchAt),
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    timeline: timeline(o),
  };
}
