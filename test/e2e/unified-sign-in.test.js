/** Unified sign-in (staff web PWA, patient/courier mobile) and courier self-signup, against the seeded database. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomInt } from 'node:crypto';
import { buildApp } from '../../src/app.js';
import { call, login } from './helpers.js';

let app;
let ipCounter = 1;
beforeAll(async () => {
  app = await buildApp({ logger: false });
  await app.ready();
});
afterAll(() => app.close());

const newPhone = () => `66${randomInt(1_000_000, 10_000_000)}`;

/** request + verify on one surface, with the demo code. */
async function signIn(phone, surface) {
  const remoteAddress = `10.30.0.${ipCounter++}`;
  await app.db.otpChallenge.deleteMany({ where: { phone } });
  const req = await app.inject({ method: 'POST', url: '/v1/auth/sign-in/request', payload: { phone, surface }, remoteAddress });
  if (req.statusCode !== 200) return { status: req.statusCode, body: req.json() };
  const res = await app.inject({ method: 'POST', url: '/v1/auth/sign-in/verify', payload: { phone, surface, code: '000000' }, remoteAddress });
  return { status: res.statusCode, body: res.json(), remoteAddress };
}

const post = (url, payload) => app.inject({ method: 'POST', url, payload, remoteAddress: `10.31.0.${ipCounter++}` });
const asSession = (body, ip) => ({ token: body.accessToken, ip });

describe('web surface', () => {
  it('signs a single-account pharmacist straight in, with the role that picks the dashboard', async () => {
    const r = await signIn('621000001', 'web');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('signed_in');
    expect(r.body.session).toMatchObject({ app: 'pharmacy', role: 'pharmacien' });
    const me = await call(app, asSession(r.body, r.remoteAddress), 'GET', '/v1/auth/me');
    expect(me.body.app).toBe('pharmacy');
  });

  it('refuses a number with no staff account before sending a code', async () => {
    const r = await signIn(newPhone(), 'web');
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('unknown_account');
  });

  it('refuses patient and courier accounts on the web surface', async () => {
    const r = await signIn('622000001', 'web');
    expect(r.status).toBe(404);
  });

  it('lets a person with two staff accounts choose one', async () => {
    const phone = newPhone();
    const ops = await app.db.account.create({ data: { phone, app: 'ops', role: 'AGENT', fullName: 'Sekou Keita' } });
    await app.db.account.create({ data: { phone, app: 'pharmacy', role: 'pharmacien', fullName: 'Sekou Keita', establishmentId: 'pha-kaloum' } });

    const r = await signIn(phone, 'web');
    expect(r.body.status).toBe('choose_account');
    expect(r.body.accounts.map((a) => a.app)).toEqual(['pharmacy', 'ops']);
    expect(r.body.accounts[0].organisation).toBeTruthy();

    const chosen = await post('/v1/auth/sign-in/select', { selectionToken: r.body.selectionToken, surface: 'web', accountId: ops.id });
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect(chosen.json().session).toMatchObject({ app: 'ops', role: 'AGENT' });

    // The selection token is for this surface only, and is not an access token.
    const wrongSurface = await post('/v1/auth/sign-in/select', { selectionToken: r.body.selectionToken, surface: 'mobile', accountId: ops.id });
    expect(wrongSurface.statusCode).toBe(401);
    const asBearer = await call(app, { token: r.body.selectionToken, ip: '10.32.0.1' }, 'GET', '/v1/auth/me');
    expect(asBearer.status).toBe(401);
  });

  it('refuses to select an account that belongs to another number', async () => {
    const phone = newPhone();
    await app.db.account.create({ data: { phone, app: 'ops', role: 'AGENT', fullName: 'Aliou Diallo' } });
    await app.db.account.create({ data: { phone, app: 'governance', role: 'reader', fullName: 'Aliou Diallo' } });
    const r = await signIn(phone, 'web');
    const other = await app.db.account.findFirstOrThrow({ where: { phone: '621000001', app: 'pharmacy' } });
    const res = await post('/v1/auth/sign-in/select', { selectionToken: r.body.selectionToken, surface: 'web', accountId: other.id });
    expect(res.statusCode).toBe(403);
  });
});

describe('mobile surface', () => {
  it('asks a new number whether they are a patient or a courier', async () => {
    const r = await signIn(newPhone(), 'mobile');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'choose_role', accounts: [] });
  });

  it('registers a patient', async () => {
    const r = await signIn(newPhone(), 'mobile');
    const res = await post('/v1/auth/sign-in/register', { selectionToken: r.body.selectionToken, as: 'patient' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().session).toMatchObject({ app: 'patient', role: 'patient', needsConsent: true });
  });

  it('signs an existing courier straight in', async () => {
    const r = await signIn('622000001', 'mobile');
    expect(r.body.status).toBe('signed_in');
    expect(r.body.session).toMatchObject({ app: 'courier', courierStatus: 'approuve' });
  });

  it('keeps a self-registered courier off missions until a supervisor approves them', async () => {
    const phone = newPhone();
    const r = await signIn(phone, 'mobile');
    const noName = await post('/v1/auth/sign-in/register', { selectionToken: r.body.selectionToken, as: 'courier' });
    expect(noName.statusCode).toBe(400);

    const res = await post('/v1/auth/sign-in/register', { selectionToken: r.body.selectionToken, as: 'courier', fullName: 'Mamadou Saliou Diallo' });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.session).toMatchObject({ app: 'courier', courierStatus: 'en_attente' });
    const courier = asSession(body, '10.33.0.1');

    expect((await call(app, courier, 'GET', '/v1/courier/badge')).status).toBe(200);
    const blocked = await call(app, courier, 'POST', '/v1/courier/online', { lat: 9.55, lng: -13.67 });
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('courier_pending');

    const agent = await login(app, '624000001', 'ops');
    const supervisor = await login(app, '624000002', 'ops');
    const listed = await call(app, agent, 'GET', '/v1/ops/couriers');
    expect(listed.body.find((c) => c.id === body.session.courierId)).toMatchObject({ status: 'en_attente', phone });

    expect((await call(app, agent, 'POST', `/v1/ops/couriers/${body.session.courierId}/approve`)).status).toBe(403);
    const approved = await call(app, supervisor, 'POST', `/v1/ops/couriers/${body.session.courierId}/approve`);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);

    const online = await call(app, courier, 'POST', '/v1/courier/online', { lat: 9.55, lng: -13.67 });
    expect(online.status, JSON.stringify(online.body)).toBe(200);
    await call(app, courier, 'POST', '/v1/courier/offline');
  });

  it('offers the choice when a number is both patient and courier', async () => {
    const phone = newPhone();
    const first = await signIn(phone, 'mobile');
    await post('/v1/auth/sign-in/register', { selectionToken: first.body.selectionToken, as: 'patient' });
    // The courier account is added directly here (staff-created couriers exist the same way).
    const acc = await app.db.account.create({ data: { phone, app: 'courier', role: 'coursier', fullName: 'Jean Claude Kolie' } });
    await app.db.courier.create({ data: { id: `cou-t${randomInt(1e6, 1e7)}`, accountId: acc.id, fullName: 'Jean Claude Kolie', badgeCode: `C${randomInt(1e6, 1e7)}` } });
    const r = await signIn(phone, 'mobile');
    expect(r.body.status).toBe('choose_account');
    expect(r.body.accounts.map((a) => a.app)).toEqual(['patient', 'courier']);
  });
});
