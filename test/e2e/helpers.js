import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';

let ipCounter = 10;

/** Logs in with the demo OTP. Each user gets its own client IP so per-IP auth limits don't collide. */
export async function login(app, phone, appName) {
  const ip = `10.20.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  await app.db.otpChallenge.deleteMany({ where: { phone, app: appName } }); // reset the resend cooldown
  const req = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone, app: appName }, remoteAddress: ip });
  expect(req.statusCode, req.body).toBe(200);
  const res = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, app: appName, code: '000000' }, remoteAddress: ip });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json();
  return { token: body.accessToken, refreshToken: body.refreshToken, ip, session: body.session };
}
export async function call(app, s, method, url, payload, opts = {}) {
  const headers = { ...(opts.headers ?? {}) };
  if (s) headers.authorization = `Bearer ${s.token}`;
  if (opts.idem) headers['idempotency-key'] = opts.idem === true ? randomUUID() : opts.idem;
  const res = await app.inject({ method: method, url, payload: payload, headers, remoteAddress: s?.ip ?? '10.99.0.1' });
  let body = null;
  try {
    body = res.json();
  } catch {
    body = res.body;
  }
  return { status: res.statusCode, body, headers: res.headers };
}

export const near = (p, dLat = 0) => ({ lat: p.lat + dLat, lng: p.lng });
