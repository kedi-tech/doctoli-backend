export const DEFAULT_VALIDITY_DAYS = 30;
const DAY_MS = 86_400_000;
/** `prescriberId | UTC day | sorted unique line ids` (prescription-checks.ts). */
export function prescriptionFingerprint(p) {
  const day = p.issuedAt.toISOString().slice(0, 10);
  const ids = [...new Set(p.lineIds)].sort();
  return `${p.prescriberId}|${day}|${ids.join(',')}`;
}

export function isPrescriptionExpired(issuedAt, now, validityDays = DEFAULT_VALIDITY_DAYS) {
  return now.getTime() - issuedAt.getTime() > validityDays * DAY_MS;
}

/**
 * Checks in fixed order: expiree (blocking), prescripteur_non_partenaire (warning),
 * doublon warning. Fingerprints are stored on submission, never here.
 */
export function checkPrescription(params
) {
  const issues = [];
  if (isPrescriptionExpired(params.prescription.issuedAt, params.now)) {
    issues.push({
      kind: 'expiree',
      blocking: true,
      message: `Ordonnance expirée : plus de ${DEFAULT_VALIDITY_DAYS} jours depuis sa prescription.`,
    });
  }
  if (!params.prescriberIsPartner) {
    issues.push({
      kind: 'prescripteur_non_partenaire',
      blocking: false,
      message: "Prescripteur hors réseau partenaire : l'assureur examinera la demande.",
    });
  }
  if (params.fingerprintSeen) {
    issues.push({
      kind: 'doublon',
      blocking: false,
      message: "Cette ordonnance semble déjà avoir été présentée : l'assureur examinera la demande.",
    });
  }
  return issues;
}

export function hasBlockingIssue(issues) {
  return issues.some((i) => i.blocking);
}
