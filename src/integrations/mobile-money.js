import { createHmac } from 'node:crypto';
import { env } from '../config/env.js';
import { safeEqual } from '../lib/crypto.js';

/**
 * Mobile Money (§9): Orange Money / MTN MoMo. Collection is confirmed
 * asynchronously by a signed webhook; payouts are requested synchronously.
 * The simulator provider stands in until real credentials exist.
 *
 * A provider exposes: name, requestCollection({ reference, amount, phone }) → { providerRef },
 * requestPayout({ reference, amount, phone }) → { providerRef, status: 'paye' | 'en_attente' }.
 */
export const simulatorProvider = {
  name: 'simulateur',
  async requestCollection({ reference }) {
    return { providerRef: `SIM-${reference}` };
  },
  async requestPayout({ reference }) {
    return { providerRef: `SIM-${reference}`, status: 'paye' };
  },
};

/** Webhook signature: hex HMAC-SHA256 of the raw body with PAYMENT_WEBHOOK_SECRET. */
export function signWebhook(rawBody) {
  return createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET).update(rawBody).digest('hex');
}

export function verifyWebhookSignature(rawBody, signature) {
  if (!signature) return false;
  return safeEqual(signWebhook(rawBody), signature.replace(/^sha256=/, ''));
}
