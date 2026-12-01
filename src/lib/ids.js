import { randomBytes, randomInt } from 'node:crypto';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // Crockford base32, lowercase

function suffix(length = 12) {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % 32];
  return out;
}

export const newId = (prefix) => `${prefix}-${suffix()}`;

/** Public order id, e.g. DOC-482913. Collisions are retried by the caller (unique key). */
export const newOrderId = () => `DOC-${randomInt(100_000, 10_000_000)}`;
export const newPaymentRef = () => `PAY-${suffix(14).toUpperCase()}`;
export const newBatchRef = () => `BRD-${new Date().toISOString().slice(0, 7).replace('-', '')}-${suffix(6).toUpperCase()}`;
export const newVoucherId = () => `BON-${suffix(10).toUpperCase()}`;
export const claimIdForOrder = (orderId) => `FAC-${orderId}`;
export const claimIdForVoucher = (voucherId) => `FAC-${voucherId}`;
