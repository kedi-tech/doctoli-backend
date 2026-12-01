/** Idle timeouts (session-policy.ts `IDLE_TIMEOUT_MS`). null = no idle timeout. */
export const IDLE_TIMEOUT_MS = {
  clinic: 15 * 60_000,
  ops: 15 * 60_000,
  governance: 15 * 60_000,
  insurer: 15 * 60_000,
  pharmacy: 60 * 60_000,
  patient: null,
  courier: null,
};

export const DEMO_OTP_CODE = '000000';

export function isIdleExpired(app, lastSeenAt, now) {
  const limit = IDLE_TIMEOUT_MS[app];
  return limit !== null && now.getTime() - lastSeenAt.getTime() > limit;
}

// ── Guinean phone numbers (session.ts helpers): 9 digits starting with 6.
export function normalizeGuineanPhone(input) {
  const digits = input.replace(/[\s.\-()]/g, '');
  const m = /^(?:\+?224|00224)?(6\d{8})$/.exec(digits);
  return m ? m[1]: null;
}

export function formatInternational(phone) {
  return `+224 ${phone.slice(0, 3)} ${phone.slice(3, 5)} ${phone.slice(5, 7)} ${phone.slice(7, 9)}`;
}

export function maskPhone(phone) {
  return `+224 ${phone.slice(0, 3)} •• •• ${phone.slice(7, 9)}`;
}
