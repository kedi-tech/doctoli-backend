import { env } from '../config/env.js';
import { maskPhone } from '../domain/session-policy.js';

/**
 * SMS gateway (§9). Every sender exposes `send(phone, text): Promise<void>`
 * (phone: 9 national digits) and throws SmsDeliveryError on failure.
 */

export class SmsDeliveryError extends Error {
  constructor(message, providerStatus) {
    super(message);
    this.name = 'SmsDeliveryError';
    this.providerStatus = providerStatus;
  }
}

/** Development only: the SMS goes to the logs (refused at startup in production). */
class ConsoleSms {
  constructor(log) {
    this.log = log;
  }
  async send(phone, text) {
    this.log.info({ to: maskPhone(phone), sms: text }, '[DEV SMS]');
  }
}

/**
 * Nimba SMS (Guinea) — POST {SMS_API_URL}/messages
 * Authorization: Basic <base64(service_id:secret)>, provided as is in SMS_API_KEY.
 * Body: { to: ["224XXXXXXXXX"], message, sender_name } (sender name must be accepted by Nimba).
 */
export class NimbaSms {
  constructor(log) {
    this.log = log;
  }

  async send(phone, text) {
    let res;
    try {
      res = await fetch(`${env.SMS_API_URL.replace(/\/+$/, '')}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Basic ${env.SMS_API_KEY}` },
        body: JSON.stringify({ to: [`224${phone}`], message: text, sender_name: env.SMS_SENDER_NAME }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      this.log.error({ err: err.name, to: maskPhone(phone) }, 'nimba sms: network error');
      throw new SmsDeliveryError('SMS provider unreachable');
    }
    if (!res.ok) {
      // Log the provider's error fields, never the message text (it carries the OTP).
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      this.log.error({ status: res.status, detail, to: maskPhone(phone) }, 'nimba sms: rejected');
      throw new SmsDeliveryError(`SMS provider answered ${res.status}`, res.status);
    }
    this.log.info({ to: maskPhone(phone) }, 'sms sent');
  }
}

/** Outside production, real SMS only reach allow-listed numbers (demo accounts and tests never spend credit). */
export class DevGuardSms {
  constructor(real, fallback, allow) {
    this.real = real;
    this.fallback = fallback;
    this.allow = allow;
  }
  send(phone, text) {
    return this.allow.has(phone) ? this.real.send(phone, text) : this.fallback.send(phone, text);
  }
}

export function createSmsSender(log) {
  const consoleSms = new ConsoleSms(log);
  if (env.SMS_PROVIDER !== 'nimba') return consoleSms;
  const nimba = new NimbaSms(log);
  return env.isProd ? nimba : new DevGuardSms(nimba, consoleSms, new Set(env.SMS_DEV_ALLOWLIST));
}
