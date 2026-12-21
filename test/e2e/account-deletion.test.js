/** Patient account deletion against the real database (seeded). Every test signs up its own numbers. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomInt } from 'node:crypto';
import { buildApp } from '../../src/app.js';
import { purgeClaimedImages } from '../../src/services/account-deletion.js';
import { newId, newOrderId } from '../../src/lib/ids.js';
import { call, login } from './helpers.js';

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]).toString('base64')}`;
const HOME = { label: 'Villa 12, Corniche Nord', commune: 'Dixinn', lat: 9.552, lng: -13.676, recipientFirstName: 'Ibrahim' };

let app;
beforeAll(async () => {
  app = await buildApp({ logger: false });
  await app.ready();
});
afterAll(() => app.close());

const newPhone = () => `66${randomInt(1_000_000, 10_000_000)}`;
const remove = (s) => call(app, s, 'DELETE', '/v1/patient/account');

async function signUp(phone = newPhone()) {
  const s = await login(app, phone, 'patient');
  expect((await call(app, s, 'POST', '/v1/patient/consent', { textVersion: 'v1.0' })).status).toBe(200);
  expect((await call(app, s, 'PUT', '/v1/patient/profile', { firstName: 'Ibrahim', lastName: 'Diaby', birthDate: '1990-05-01', commune: 'Dixinn' })).status).toBe(200);
  return { ...s, phone, patientId: s.session.patientId, accountId: s.session.accountId };
}

const enrol = (s, memberNumber) =>
  call(app, s, 'POST', '/v1/patient/enrolment', { insurerId: s.insurerId, source: 'photo', policyNumber: 'POL-1', memberNumber, holderName: 'Diaby Ibrahim', beneficiaries: [], cardFront: PNG, cardBack: PNG });

/** An order as it stands once finished, with its prescription photo. */
async function placeOrder(s, { status = 'LIVRE', claim } = {}) {
  const image = await app.db.storedFile.create({ data: { purpose: 'prescription', mime: 'image/png', size: 1, ownerAccountId: s.accountId, iv: new Uint8Array(12), tag: new Uint8Array(16), data: new Uint8Array(1) } });
  const rx = await app.db.prescription.create({
    data: { id: newId('rx'), source: 'photo', prescriberName: 'Dr Kadiatou Sylla', issuedAt: new Date(), lines: [], fingerprint: newId('fp'), patientId: s.patientId, beneficiaryId: 'ben-demo1', imageFileId: image.id },
  });
  const order = await app.db.order.create({
    data: { id: newOrderId(), kind: 'ORDONNANCE', fulfilment: 'livraison', status, patientId: s.patientId, memberId: 'mem-demo1', beneficiaryId: 'ben-demo1', pharmacyId: 'pha-kaloum', prescriptionId: rx.id, paymentMethod: 'especes', totalAmount: 52_000, deliveryAddress: HOME },
  });
  await app.db.checkpointScan.create({ data: { id: newId('scan'), orderId: order.id, checkpoint: 'reception', scannedAt: new Date(), courierId: 'cou-demo1', lat: 9.552, lng: -13.676, accepted: true } });
  if (claim) {
    const member = await app.db.insuredMember.findUniqueOrThrow({ where: { id: 'mem-demo1' } });
    await app.db.claim.create({ data: { id: `FAC-${order.id}`, source: 'pharmacie', orderId: order.id, insurerId: member.insurerId, establishmentId: 'pha-kaloum', memberId: member.id, lines: [], claimedAmount: 1, patientShare: 1, status: claim } });
  }
  return { orderId: order.id, imageId: image.id, rxId: rx.id };
}

describe('DELETE /patient/account', () => {
  it('erases a patient who never ordered, card photos and consultation included', async () => {
    const s = await signUp();
    s.insurerId = (await app.db.insurer.findFirstOrThrow()).id;
    const enrolled = await enrol(s, newId('adh'));
    expect(enrolled.status, JSON.stringify(enrolled.body)).toBe(200);
    await app.db.consultation.create({ data: { id: newId('con'), patientId: s.patientId, motive: 'Fièvre', symptoms: 'Depuis deux jours' } });

    const r = await remove(s);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ deleted: true });

    const { db } = app;
    expect(await db.account.findUnique({ where: { id: s.accountId } })).toBeNull();
    expect(await db.patient.findUnique({ where: { id: s.patientId } })).toBeNull();
    expect(await db.storedFile.count({ where: { ownerAccountId: s.accountId } })).toBe(0);
    expect(await db.consultation.count({ where: { patientId: s.patientId } })).toBe(0);
    expect(await db.consent.count({ where: { patientId: s.patientId } })).toBe(0);
    expect(await db.insuredMember.count({ where: { id: enrolled.body.id } })).toBe(0);
    expect(await db.otpChallenge.count({ where: { phone: s.phone } })).toBe(0);
  });

  it('signs out every device and lets the number start again from nothing', async () => {
    const phone = newPhone();
    const s = await signUp(phone);
    const other = await login(app, phone, 'patient');
    expect((await remove(s)).status).toBe(200);
    expect((await call(app, other, 'GET', '/v1/auth/me')).status).toBe(401);
    expect((await call(app, null, 'POST', '/v1/auth/refresh', { refreshToken: other.refreshToken })).status).toBe(401);
    const again = await login(app, phone, 'patient');
    expect(again.session).toMatchObject({ needsConsent: true, needsProfile: true, fullName: null });
    expect(again.session.patientId).not.toBe(s.patientId);
  });

  it('works for someone who refuses the consent', async () => {
    expect((await remove(await login(app, newPhone(), 'patient'))).status).toBe(200);
  });

  it('is refused while an order is running, and changes nothing', async () => {
    const s = await signUp();
    await placeOrder(s, { status: 'PREPARE' });
    const r = await remove(s);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('orders_in_progress');
    expect((await call(app, s, 'GET', '/v1/auth/me')).body.fullName).toBe('Ibrahim Diaby');
  });

  it('keeps finished orders and amounts, with nothing that names the patient', async () => {
    const phone = newPhone();
    const s = await signUp(phone);
    const { orderId, imageId, rxId } = await placeOrder(s);
    expect((await remove(s)).status).toBe(200);

    const order = await app.db.order.findUniqueOrThrow({ where: { id: orderId }, include: { patient: { include: { account: true } }, scans: true } });
    expect(order).toMatchObject({ status: 'LIVRE', totalAmount: 52_000, deliveryAddress: null, deliveryProof: null });
    expect(order.patient).toMatchObject({ firstName: null, lastName: null, birthDate: null, commune: null });
    expect(order.patient.account.active).toBe(false);
    expect(order.patient.account.phone).toMatch(/^x[0-9a-f]{8}$/);
    expect(order.scans[0]).toMatchObject({ lat: null, lng: null });
    expect(await app.db.prescription.findUnique({ where: { id: rxId } })).toMatchObject({ patientId: null, beneficiaryId: null, imageFileId: null });
    expect(await app.db.storedFile.findUnique({ where: { id: imageId } })).toBeNull();
    const pharmacist = await login(app, '621000001', 'pharmacy');
    const seen = await call(app, pharmacist, 'GET', `/v1/pharmacy/orders/${orderId}`);
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({ beneficiary: null, patient: { firstName: null, lastName: null } });
    expect((await login(app, phone, 'patient')).session.patientId).not.toBe(s.patientId);
  });

  it('keeps the prescription photo until the insurer closes the claim', async () => {
    const s = await signUp();
    const { orderId, imageId } = await placeOrder(s, { claim: 'soumise' });
    expect((await remove(s)).status).toBe(200);
    await purgeClaimedImages(app.db);
    expect(await app.db.storedFile.count({ where: { id: imageId } })).toBe(1);
    await app.db.claim.update({ where: { orderId }, data: { status: 'payee' } });
    await purgeClaimedImages(app.db);
    expect(await app.db.storedFile.count({ where: { id: imageId } })).toBe(0);
  });

  it('leaves the insurer’s own roster in place, unlinked', async () => {
    const s = await signUp();
    s.insurerId = (await app.db.insurer.findFirstOrThrow()).id;
    const memberNumber = newId('adh');
    const imported = await app.db.insuredMember.create({
      data: { id: newId('mem'), insurerId: s.insurerId, policyNumber: 'POL-1', memberNumber, holderName: 'Diaby Ibrahim', validUntil: new Date(Date.now() + 86_400_000), status: 'verifie', annualCeiling: 1_000n, qrKey: 'old-key' },
    });
    expect((await enrol(s, memberNumber)).status).toBe(200);
    expect((await remove(s)).status).toBe(200);
    const member = await app.db.insuredMember.findUniqueOrThrow({ where: { id: imported.id }, include: { enrolments: true } });
    expect(member).toMatchObject({ patientId: null, status: 'verifie' });
    expect(member.qrKey).not.toBe('old-key');
    expect(member.enrolments[0]).toMatchObject({ cardFrontFileId: null, cardBackFileId: null });
  });

  it('is only for patients', async () => {
    expect((await remove(await login(app, '621000001', 'pharmacy'))).status).toBe(403);
    expect((await remove(null)).status).toBe(401);
  });
});
