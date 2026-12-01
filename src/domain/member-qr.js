import { createHmac, timingSafeEqual } from 'node:crypto';
import { hasActiveRights } from './coverage.js';

/**
 * Member QR card (§5.3).
 * Payload: `doctoli:member:<memberId>:<beneficiaryId>:<issuedAt ms>:<nonce>`
 * Production hardening: an optional 7th segment carries an HMAC-SHA256 signature
 * (base64url, 22 chars) made with the member's `qrKey`, fetched at login.
 */
export const MEMBER_QR_PREFIX = 'doctoli:member';
export const MEMBER_QR_MAX_AGE_MS = 120_000;
export const MEMBER_QR_MAX_FUTURE_SKEW_MS = 60_000;
export const MEMBER_QR_REISSUE_MS = 60_000;
const MESSAGES = {
  malformed: "QR code illisible ou invalide. Demandez à l'assuré d'afficher sa carte.",
  expired: "QR code expiré. Demandez à l'assuré de rafraîchir sa carte.",
  unknown_member: 'Assuré inconnu.',
  unknown_beneficiary: 'Bénéficiaire inconnu pour cet assuré.',
  rights_inactive: 'Droits non vérifiés : prise en charge impossible.',
  bad_signature: "QR code non authentique. Demandez à l'assuré d'afficher sa carte.",
  replayed: "Ce QR code a déjà été utilisé. Demandez à l'assuré de rafraîchir sa carte.",
};

export function memberQrRejectionMessage(reason) {
  return MESSAGES[reason];
}
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

export function formatMemberQr(memberId, beneficiaryId, issuedAt, nonce) {
  for (const part of [memberId, beneficiaryId, nonce]) {
    if (!SEGMENT.test(part)) throw new RangeError('QR segments must not contain ":"');
  }
  return `${MEMBER_QR_PREFIX}:${memberId}:${beneficiaryId}:${issuedAt}:${nonce}`;
}

export function signMemberQr(payload, qrKey) {
  const sig = createHmac('sha256', qrKey).update(payload).digest('base64url').slice(0, 22);
  return `${payload}:${sig}`;
}

export function parseMemberQr(raw) {
  if (typeof raw !== 'string' || raw.length > 400) return null;
  const parts = raw.split(':');
  if (parts.length !== 6 && parts.length !== 7) return null;
  const [scheme, kind, memberId, beneficiaryId, issuedAtRaw, nonce, signature] = parts;
  if (scheme !== 'doctoli' || kind !== 'member') return null;
  if (!memberId || !beneficiaryId || !nonce || !issuedAtRaw) return null;
  if (!SEGMENT.test(memberId) || !SEGMENT.test(beneficiaryId) || !SEGMENT.test(nonce)) return null;
  if (!/^\d{1,16}$/.test(issuedAtRaw)) return null;
  const issuedAt = Number(issuedAtRaw);
  if (!Number.isSafeInteger(issuedAt)) return null;
  if (signature !== undefined && !/^[A-Za-z0-9_-]{22}$/.test(signature)) return null;
  return {
    memberId,
    beneficiaryId,
    issuedAt,
    nonce,
    signature: signature ?? null,
    signedPart: parts.slice(0, 6).join(':'),
  };
}

export function isSignatureValid(parsed, qrKey) {
  if (!parsed.signature) return false;
  const expected = signMemberQr(parsed.signedPart, qrKey).slice(-22);
  const a = Buffer.from(expected);
  const b = Buffer.from(parsed.signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Time window only: malformed beyond 60 s in the future, expired from 120 s old. */
export function judgeQrAge(issuedAt, now) {
  const age = now - issuedAt;
  if (age < -MEMBER_QR_MAX_FUTURE_SKEW_MS) return 'malformed';
  if (age >= MEMBER_QR_MAX_AGE_MS) return 'expired';
  return 'ok';
}
function reject(reason) {
  return { ok: false, reason, message: memberQrRejectionMessage(reason) };
}

/**
 * Check order (§5.3): malformed → expired → unknown_member → unknown_beneficiary
 * → rights_inactive. Signature and replay checks come last hardening.
 */
export async function verifyMemberQr(params
) {
  const parsed = parseMemberQr(params.raw);
  if (!parsed) return reject('malformed');
  const age = judgeQrAge(parsed.issuedAt, params.now.getTime());
  if (age !== 'ok') return reject(age);
  const member = await params.findMember(parsed.memberId);
  if (!member) return reject('unknown_member');
  if (!member.beneficiaries.some((b) => b.id === parsed.beneficiaryId)) return reject('unknown_beneficiary');
  if (!hasActiveRights(member, params.now)) return reject('rights_inactive');
  if (parsed.signature !== null || params.signatureRequired) {
    if (!isSignatureValid(parsed, member.qrKey)) return reject('bad_signature');
  }
  if (params.isNonceUsed && (await params.isNonceUsed(member.id, parsed.nonce))) return reject('replayed');
  return { ok: true, parsed };
}
