import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

const FILE_KEY = Buffer.from(env.FILE_ENCRYPTION_KEY, 'hex');

/** Uniform random N-digit code (OTP, counter code, reception token). */
export function randomDigits(length) {
  let out = '';
  for (let i = 0; i < length; i++) out += randomInt(0, 10).toString();
  return out;
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function hmac(secret, value) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

export function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** AES-256-GCM encryption at rest for card and prescription images (§8). */
export function encrypt(plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', FILE_KEY, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { iv: new Uint8Array(iv), tag: new Uint8Array(cipher.getAuthTag()), data: new Uint8Array(data) };
}

export function decrypt(box) {
  const decipher = createDecipheriv('aes-256-gcm', FILE_KEY, box.iv);
  decipher.setAuthTag(Buffer.from(box.tag));
  return Buffer.concat([decipher.update(box.data), decipher.final()]);
}
