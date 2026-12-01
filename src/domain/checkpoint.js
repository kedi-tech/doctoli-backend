import { distanceMetres } from './geo.js';

/** Delivery checkpoints (§5.4). */
export const PICKUP_GEOFENCE_METRES = 100;
export const RECEPTION_TOKEN_TTL_MS = 30_000;
export const DELIVERY_VARIANCE_FLAG_METRES = 500;
/** A scan received this long after capture is marked `capturedOffline`. */
export const OFFLINE_CAPTURE_THRESHOLD_MS = 60_000;
/** Capture times further than this in the future are refused. */
export const SCAN_FUTURE_SKEW_MS = 60_000;

export const FAILED_DELIVERY_REASONS = ['absent', 'adresse_introuvable', 'refus_patient', 'injoignable'];
const SCAN_MESSAGES = {
  format_invalide: "QR code non reconnu. Scannez l'étiquette DÔCTÔLI.",
  mauvaise_commande: 'Ce code ne correspond pas à cette course.',
  mauvais_coursier: "Cette course n'est pas attribuée à votre compte.",
  etat_invalide: "Ce scan n'est pas possible à cette étape de la course.",
  hors_zone: 'Vous devez être à moins de 100 m de la pharmacie pour récupérer la commande.',
  code_incorrect: 'Code incorrect.',
  code_expire: 'Code expiré. Demandez au patient de rafraîchir son QR code.',
  horodatage_invalide: "L'heure du scan est invalide. Vérifiez l'heure de votre téléphone.",
  position_requise: 'Position GPS requise pour valider ce scan.',
};

export function rejectionMessage(reason) {
  return SCAN_MESSAGES[reason];
}

export function pickupLabel(orderId) {
  return `doctoli:pickup:${orderId}`;
}

export function receptionPayload(orderId, code) {
  return `doctoli:reception:${orderId}:${code}`;
}

export function courierBadgePayload(courierId) {
  return `doctoli:courier:${courierId}`;
}

export function parsePickupLabel(raw) {
  const m = /^doctoli:pickup:(DOC-\d{4,10})$/.exec(raw);
  return m ? { orderId: m[1]} : null;
}

export function parseReceptionPayload(raw) {
  const m = /^doctoli:reception:(DOC-\d{4,10}):(\d{6})$/.exec(raw);
  return m ? { orderId: m[1], code: m[2]} : null;
}

export function parseCourierBadge(raw) {
  const m = /^doctoli:courier:([A-Za-z0-9_-]{1,64})$/.exec(raw);
  return m ? { courierId: m[1]} : null;
}

export function isWithinPickupGeofence(courier, pharmacy) {
  return distanceMetres(courier, pharmacy) <= PICKUP_GEOFENCE_METRES;
}
/**
 * A token is valid at `at` when issuedAt ≤ at < min(issuedAt + TTL, rotatedAt).
 * The server stores issuedAt and computes expiry itself; client expiry is ignored.
 */
export function isTokenValidAt(token, at) {
  const t = at.getTime();
  const start = token.issuedAt.getTime();
  let end = start + RECEPTION_TOKEN_TTL_MS;
  if (token.rotatedAt) end = Math.min(end, token.rotatedAt.getTime());
  return t >= start && t < end;
}

/** Judge a reception code at its capture time (offline scans are judged when captured). */
export function judgeReceptionCode(tokens, code, scannedAt) {
  const matching = tokens.filter((t) => t.code === code);
  if (matching.length === 0) return 'code_incorrect';
  return matching.some((t) => isTokenValidAt(t, scannedAt)) ? 'ok' : 'code_expire';
}

export function deliveryVariance(scan, address) {
  if (!scan || !address) return { metres: null, flagged: false };
  const metres = Math.round(distanceMetres(scan, address));
  return { metres, flagged: metres > DELIVERY_VARIANCE_FLAG_METRES };
}

export function judgeCaptureTime(scannedAt, receivedAt, notBefore) {
  if (scannedAt.getTime() > receivedAt.getTime() + SCAN_FUTURE_SKEW_MS) return 'horodatage_invalide';
  if (notBefore && scannedAt.getTime() < notBefore.getTime() - SCAN_FUTURE_SKEW_MS) return 'horodatage_invalide';
  return 'ok';
}

export function isCapturedOffline(scannedAt, receivedAt, clientFlag) {
  return clientFlag || receivedAt.getTime() - scannedAt.getTime() > OFFLINE_CAPTURE_THRESHOLD_MS;
}
