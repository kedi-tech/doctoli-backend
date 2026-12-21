/** Counted stock and the medicines pharmacies propose, against the real database (seeded). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../../src/app.js';
import { call, login } from './helpers.js';

const ITEM = 'med-sro';
let app;
const s = {};

beforeAll(async () => {
  app = await buildApp({ logger: false });
  await app.ready();
  s.patient = await login(app, '620000002', 'patient');
  s.pharmacist = await login(app, '621000001', 'pharmacy');
  s.other = await login(app, '621000002', 'pharmacy');
  s.admin = await login(app, '625000002', 'governance');
  s.reader = await login(app, '625000003', 'governance');
  s.ops = await login(app, '624000002', 'ops');
});
afterAll(() => app.close());

const setQuantity = (quantity) => call(app, s.pharmacist, 'PUT', `/v1/pharmacy/catalogue/${ITEM}/quantity`, { quantity });
const row = async (id = ITEM, who = s.pharmacist) => (await call(app, who, 'GET', '/v1/pharmacy/catalogue')).body.find((i) => i.catalogueItemId === id);
const order = (quantity) =>
  call(app, s.patient, 'POST', '/v1/patient/orders/direct', { pharmacyId: 'pha-kaloum', fulfilment: 'retrait', paymentMethod: 'especes', items: [{ catalogueItemId: ITEM, quantity }] }, { idem: true });
async function prepared(quantity) {
  const o = await order(quantity);
  expect(o.status, JSON.stringify(o.body)).toBe(201);
  await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${o.body.id}/confirm`);
  const p = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${o.body.id}/prepared`);
  expect(p.body.status, JSON.stringify(p.body)).toBe('PREPARE');
  return o.body.id;
}

describe('counted stock', () => {
  it('goes down when the order is prepared and comes back when it is cancelled', async () => {
    expect((await setQuantity(5)).body).toMatchObject({ quantity: 5, inStock: true });
    const id = await prepared(2);
    expect(await row()).toMatchObject({ quantity: 3, inStock: true });
    expect((await call(app, s.patient, 'POST', `/v1/patient/orders/${id}/cancel`)).body.status).toBe('ANNULEE_PATIENT');
    expect(await row()).toMatchObject({ quantity: 5, inStock: true });
  });

  it('runs out at zero, refuses to reopen without a count, and comes back on cancellation', async () => {
    await setQuantity(2);
    const id = await prepared(2);
    expect(await row()).toMatchObject({ quantity: 0, inStock: false });
    expect((await order(1)).body.code).toBe('out_of_stock');
    const reopen = await call(app, s.pharmacist, 'PUT', `/v1/pharmacy/catalogue/${ITEM}/stock`, { inStock: true });
    expect(reopen.body.code).toBe('quantity_required');
    await call(app, s.ops, 'POST', `/v1/ops/orders/${id}/cancel`, { reason: 'Test' });
    expect(await row()).toMatchObject({ quantity: 2, inStock: true });
  });

  it('refuses a basket larger than what is left', async () => {
    await setQuantity(2);
    const r = await order(3);
    expect(r.status).toBe(422);
    expect(r.body.message).toContain('reste que 2');
  });

  it('gives back only what was really taken when the count was too low', async () => {
    await setQuantity(3);
    const a = await order(3);
    await setQuantity(1);
    await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${a.body.id}/confirm`);
    await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${a.body.id}/prepared`);
    expect((await row()).quantity).toBe(0);
    await call(app, s.patient, 'POST', `/v1/patient/orders/${a.body.id}/cancel`);
    expect((await row()).quantity).toBe(1);
  });

  it('leaves an uncounted item alone', async () => {
    await app.db.pharmacyStock.update({ where: { pharmacyId_catalogueItemId: { pharmacyId: 'pha-kaloum', catalogueItemId: ITEM } }, data: { quantity: null, inStock: true } });
    await prepared(1);
    expect(await row()).toMatchObject({ quantity: null, inStock: true });
  });
});

describe('medicine proposals', () => {
  const proposal = (name) => ({ name, form: 'sirop, flacon 125 ml', dispensingClass: 'libre', unitPrice: 20_000, quantity: 12 });
  const propose = (body, who = s.pharmacist) => call(app, who, 'POST', '/v1/pharmacy/medicine-proposals', body);
  const decide = (id, body, who = s.admin) => call(app, who, 'POST', `/v1/governance/medicine-proposals/${id}/decision`, body);

  it('refuses a medicine already in the catalogue, however it is typed', async () => {
    const r = await propose({ ...proposal('paracetamol 500MG'), form: 'comprime, boite de 16' });
    expect(r.body.code).toBe('medicine_exists');
  });

  it('joins the catalogue only once governance approves it, with its corrections', async () => {
    const name = `Testoline ${randomUUID().slice(0, 8)}`;
    const p = await propose(proposal(name));
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect((await propose(proposal(name))).body.code).toBe('proposal_pending');
    expect((await call(app, s.pharmacist, 'GET', '/v1/pharmacy/catalogue')).body.some((i) => i.name === name)).toBe(false);

    const corrected = { approved: true, name, form: 'sirop, flacon 125 ml', dispensingClass: 'sur_ordonnance' };
    expect((await decide(p.body.id, corrected, s.reader)).status).toBe(403);
    const ok = await decide(p.body.id, corrected);
    expect(ok.body, JSON.stringify(ok.body)).toMatchObject({ status: 'approuve', dispensingClass: 'sur_ordonnance', pharmacy: { id: 'pha-kaloum' } });
    expect((await decide(p.body.id, corrected)).body.code).toBe('already_decided');

    const mine = (await call(app, s.pharmacist, 'GET', '/v1/pharmacy/catalogue')).body.find((i) => i.name === name);
    expect(mine).toMatchObject({ unitPrice: 20_000, quantity: 12, inStock: true, dispensingClass: 'sur_ordonnance' });
    expect(await row(mine.catalogueItemId, s.other)).toMatchObject({ listed: false, inStock: false });
  });

  it('uses the existing medicine when two pharmacies propose the same one', async () => {
    const name = `Doublon ${randomUUID().slice(0, 8)}`;
    const a = await propose(proposal(name));
    const b = await propose(proposal(name.toUpperCase()), s.other);
    for (const p of [a, b]) await decide(p.body.id, { approved: true, name: p.body.name, form: p.body.form, dispensingClass: 'libre' });
    expect((await call(app, s.other, 'GET', '/v1/pharmacy/catalogue')).body.filter((i) => i.name.toLowerCase() === name.toLowerCase())).toHaveLength(1);
  });

  it('tells the pharmacy why a medicine was refused', async () => {
    const p = await propose(proposal(`Refus ${randomUUID().slice(0, 8)}`));
    expect((await decide(p.body.id, { approved: false })).status).toBe(400);
    await decide(p.body.id, { approved: false, reason: 'Non autorisé en Guinée' });
    const mine = (await call(app, s.pharmacist, 'GET', '/v1/pharmacy/medicine-proposals')).body.find((x) => x.id === p.body.id);
    expect(mine).toMatchObject({ status: 'refuse', reason: 'Non autorisé en Guinée' });
  });
});
