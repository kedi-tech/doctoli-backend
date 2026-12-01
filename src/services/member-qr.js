import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { verifyMemberQr } from '../domain/member-qr.js';
import { memberInclude } from '../views/includes.js';

/**
 * Server-side member QR verification (§5.3). `consume` records the nonce so a
 * screenshot can't be replayed (used when issuing a voucher or handing over).
 */
export async function verifyQrOrThrow(db, raw, opts) {
  let found = null;
  const verdict = await verifyMemberQr({
    raw,
    now: new Date(),
    signatureRequired: env.QR_SIGNATURE_REQUIRED,
    findMember: async (id) => {
      found = await db.insuredMember.findUnique({ where: { id }, include: memberInclude });
      return found;
    },
    isNonceUsed:
      env.QR_REPLAY_PROTECTION && opts.consume
        ? async (memberId, nonce) => (await db.qrNonce.findUnique({ where: { memberId_nonce: { memberId, nonce } } })) !== null
        : undefined,
  });
  if (!verdict.ok) {
    const status = verdict.reason === 'unknown_member' || verdict.reason === 'unknown_beneficiary' ? 404 : verdict.reason === 'rights_inactive' ? 403 : 400;
    const code = verdict.reason === 'rights_inactive' ? 'rights_not_verified' : verdict.reason === 'unknown_beneficiary' ? 'unknown_beneficiary' : `qr_${verdict.reason}`;
    throw new AppError(status, code, verdict.message);
  }
  if (opts.consume && env.QR_REPLAY_PROTECTION) {
    await db.qrNonce.create({ data: { memberId: verdict.parsed.memberId, nonce: verdict.parsed.nonce } });
  }
  return { member: found, parsed: verdict.parsed };
}

export async function isInNetwork(db, insurerId, establishmentId) {
  return (await db.insurerNetwork.findUnique({ where: { insurerId_establishmentId: { insurerId, establishmentId } } })) !== null;
}
