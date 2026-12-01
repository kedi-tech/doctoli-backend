import { DELIVERY_VARIANCE_FLAG_METRES } from './checkpoint.js';

/** Fraud signals (§5.8): flags for human review, never automatic rejections. */
export const FRAUD_KINDS = ['doublon_ordonnance', 'multi_pharmacies', 'plafond_depasse', 'ecart_position', 'frequence_anormale'];
export const FRAUD_LABELS = {
  doublon_ordonnance: 'Ordonnance présentée plusieurs fois dans la même pharmacie',
  multi_pharmacies: 'Même ordonnance présentée dans plusieurs pharmacies',
  plafond_depasse: 'Plafond annuel dépassé',
  ecart_position: 'Livraison à plus de 500 m de l’adresse enregistrée',
  frequence_anormale: 'Fréquence de réclamations anormale (4 ou plus en 7 jours)',
};

export const FREQUENCY_WINDOW_MS = 7 * 86_400_000;
export const FREQUENCY_THRESHOLD = 4;
function signal(kind, claimIds, memberId) {
  const ids = [...claimIds].sort();
  return { kind, claimIds: ids, memberId, key: `${kind}:${ids.join(',')}`.slice(0, 191) };
}

function groupBy(items, key) {
  const map = new Map();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

export function detectFraud(claims, members) {
  const out = [];

  // doublon_ordonnance: same pharmacy + same fingerprint, ≥ 2 claims
  for (const group of groupBy(claims, (c) => (c.fingerprint ? `${c.establishmentId}|${c.fingerprint}` : null)).values()) {
    if (group.length >= 2) out.push(signal('doublon_ordonnance', group.map((c) => c.id), group[0].memberId));
  }

  // multi_pharmacies: same fingerprint at ≥ 2 distinct pharmacies
  for (const group of groupBy(claims, (c) => c.fingerprint).values()) {
    if (new Set(group.map((c) => c.establishmentId)).size >= 2) {
      out.push(signal('multi_pharmacies', group.map((c) => c.id), group[0].memberId));
    }
  }

  // plafond_depasse: running total from `consumed`, claims in submittedAt order; one signal per claim
  for (const [memberId, group] of groupBy(claims, (c) => c.memberId)) {
    const member = members.get(memberId);
    if (!member) continue;
    let running = member.consumed;
    for (const c of [...group].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime())) {
      running += c.claimedAmount;
      if (running > member.annualCeiling) out.push(signal('plafond_depasse', [c.id], memberId));
    }
  }

  // ecart_position: variance > 500 m; one signal per claim
  for (const c of claims) {
    if (c.varianceMetres !== null && c.varianceMetres > DELIVERY_VARIANCE_FLAG_METRES) {
      out.push(signal('ecart_position', [c.id], c.memberId));
    }
  }

  // frequence_anormale: ≥ 4 claims by one member in any rolling 7-day window (inclusive)
  for (const [memberId, group] of groupBy(claims, (c) => c.memberId)) {
    const sorted = [...group].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
    const flagged = new Set();
    let start = 0;
    for (let end = 0; end < sorted.length; end++) {
      while (sorted[end].submittedAt.getTime() - sorted[start].submittedAt.getTime() > FREQUENCY_WINDOW_MS) start++;
      if (end - start + 1 >= FREQUENCY_THRESHOLD) for (let i = start; i <= end; i++) flagged.add(sorted[i].id);
    }
    if (flagged.size > 0) out.push(signal('frequence_anormale', [...flagged], memberId));
  }

  return out;
}
