/**
 * End-to-end flows against the real database (seeded with `npm run db:seed`).
 * Each run creates fresh orders; it never deletes business data.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../../src/app.js';
import { signWebhook } from '../../src/integrations/mobile-money.js';
import { formatMemberQr } from '../../src/domain/member-qr.js';
import { call, login, near } from './helpers.js';

const PHA_KALOUM = { lat: 9.5092, lng: -13.7122 };
const HOME = { label: 'Villa 12, Corniche Nord', commune: 'Dixinn', lat: 9.552, lng: -13.676, recipientFirstName: 'Mariama' };

let app;
const s = {};

beforeAll(async () => {
  app = await buildApp({ logger: false });
  await app.ready();
  const accounts = [
    ['patient', '620000001', 'patient'],
    ['patient2', '620000002', 'patient'],
    ['pharmacist', '621000001', 'pharmacy'],
    ['courier', '622000001', 'courier'],
    ['courier2', '622000002', 'courier'],
    ['doctor', '623000001', 'clinic'],
    ['desk', '623000002', 'clinic'],
    ['opsAgent', '624000001', 'ops'],
    ['opsSup', '624000002', 'ops'],
    ['owner', '625000001', 'governance'],
    ['admin', '625000002', 'governance'],
    ['reader', '625000003', 'governance'],
    ['insAgent', '626000001', 'insurer'],
    ['insAdmin', '626000002', 'insurer'],
    ['otherInsurer', '626000003', 'insurer'],
  ];
  for (const [key, phone, appName] of accounts) s[key] = await login(app, phone, appName);
  // Clean slate for wallet assertions.
  await call(app, s.courier, 'POST', '/v1/courier/payouts', undefined, { idem: true });
});

afterAll(async () => {
  await app.close();
});

describe('auth & sessions', () => {
  it('rotates refresh tokens and kills the session when an old one is replayed', async () => {
    const tmp = await login(app, '620000002', 'patient');
    const r1 = await call(app, null, 'POST', '/v1/auth/refresh', { refreshToken: tmp.refreshToken });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(tmp.refreshToken);
    const replay = await call(app, null, 'POST', '/v1/auth/refresh', { refreshToken: tmp.refreshToken });
    expect(replay.status).toBe(401);
    const afterTheft = await call(app, null, 'POST', '/v1/auth/refresh', { refreshToken: r1.body.refreshToken });
    expect(afterTheft.status).toBe(401);
  });

  it('refuses another app’s routes and wrong OTPs', async () => {
    expect((await call(app, s.patient, 'GET', '/v1/pharmacy/queue')).status).toBe(403);
    const wrong = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: '620000001', app: 'patient', code: '123456' }, remoteAddress: '10.88.0.1' });
    expect([401, 429]).toContain(wrong.statusCode);
    expect(wrong.json().message).toMatch(/Code|tentatives|expiré/);
  });

  it('logout revokes the session server-side', async () => {
    const tmp = await login(app, '625000003', 'governance');
    expect((await call(app, tmp, 'POST', '/v1/auth/logout')).status).toBe(200);
    expect((await call(app, tmp, 'GET', '/v1/auth/me')).status).toBe(401);
  });
});

describe('insured prescription, delivery, claim and settlement', () => {
  let orderId = '';
  let amoxLine = '';
  let insulinLine = '';

  it('patient submits a prescription order (idempotent)', async () => {
    const key = randomUUID();
    const payload = {
      pharmacyId: 'pha-kaloum',
      fulfilment: 'livraison',
      paymentMethod: 'mobile_money',
      beneficiaryId: 'ben-demo1',
      deliveryAddress: HOME,
      prescription: {
        source: 'photo',
        prescriberEstablishmentId: 'cli-demo',
        prescriberName: 'Dr Kadiatou Sylla',
        issuedAt: new Date().toISOString(),
        lines: [
          { catalogueItemId: 'med-amoxicilline', name: 'Amoxicilline 500 mg', quantity: 2 },
          { catalogueItemId: 'med-insuline', name: 'Insuline glargine', quantity: 1 },
          { catalogueItemId: 'med-paracetamol', name: `Paracétamol ${randomUUID().slice(0, 4)}`, quantity: 1 },
        ],
      },
    };
    const r = await call(app, s.patient, 'POST', '/v1/patient/orders', payload, { idem: key });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.status).toBe('EN_ATTENTE');
    orderId = r.body.id;
    const replay = await call(app, s.patient, 'POST', '/v1/patient/orders', payload, { idem: key });
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(orderId);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const mismatch = await call(app, s.patient, 'POST', '/v1/patient/orders', { ...payload, paymentMethod: 'especes' }, { idem: key });
    expect(mismatch.status).toBe(422);
  });

  it('pharmacist view never contains the delivery address', async () => {
    const r = await call(app, s.pharmacist, 'GET', `/v1/pharmacy/orders/${orderId}`);
    expect(r.status).toBe(200);
    expect(r.body).not.toHaveProperty('deliveryAddress');
    expect(JSON.stringify(r.body)).not.toContain('Corniche Nord');
  });

  it('quote with a prior-authorisation line goes to EN_ATTENTE_ACCORD', async () => {
    const save = await call(app, s.pharmacist, 'PUT', `/v1/pharmacy/orders/${orderId}/quote`, {
      lines: [
        { catalogueItemId: 'med-amoxicilline', name: 'Amoxicilline 500 mg', quantity: 2, unitPrice: 26_000 },
        { catalogueItemId: 'med-insuline', name: 'Insuline glargine', quantity: 1, unitPrice: 351_000 },
      ],
    });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    amoxLine = save.body.lines[0].id;
    insulinLine = save.body.lines[1].id;
    const sent = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${orderId}/quote/send`);
    expect(sent.body.status).toBe('EN_ATTENTE_ACCORD');
    expect(sent.body.lines[1].authorisationStatus).toBe('en_attente');
    const approve = await call(app, s.patient, 'POST', `/v1/patient/orders/${orderId}/approve-quote`, undefined, { idem: true });
    expect(approve.status).toBe(422);
    expect(approve.body.code).toBe('awaiting_authorisation');
  });

  it('insurer grants the authorisation (scoped to its own members)', async () => {
    const list = await call(app, s.insAgent, 'GET', '/v1/insurer/authorisations');
    expect(list.body.some((l) => l.orderId === orderId && l.lineId === insulinLine)).toBe(true);
    const other = await call(app, s.otherInsurer, 'GET', '/v1/insurer/authorisations');
    expect(other.body.some((l) => l.orderId === orderId)).toBe(false);
    const foreign = await call(app, s.otherInsurer, 'POST', `/v1/insurer/authorisations/${orderId}/${insulinLine}`, { approved: true, authorisationNumber: 'X' });
    expect(foreign.status).toBe(404);
    const noNumber = await call(app, s.insAgent, 'POST', `/v1/insurer/authorisations/${orderId}/${insulinLine}`, { approved: true });
    expect(noNumber.status).toBe(400);
    const ok = await call(app, s.insAgent, 'POST', `/v1/insurer/authorisations/${orderId}/${insulinLine}`, { approved: true, authorisationNumber: 'ACC-2026-001' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.orderStatus).toBe('EN_ATTENTE');
  });

  it('patient approves; shares are integer GNF; payment confirmed by signed webhook', async () => {
    const before = await app.db.insuredMember.findUniqueOrThrow({ where: { id: 'mem-demo1' } });
    const r = await call(app, s.patient, 'POST', `/v1/patient/orders/${orderId}/approve-quote`, undefined, { idem: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const remaining = Number(before.annualCeiling - before.consumed);
    const expectedInsurer = Math.min(Math.floor((52_000 * 8000) / 10_000), remaining) + Math.min(Math.floor((351_000 * 8000) / 10_000), Math.max(0, remaining - 41_600));
    expect(r.body.order.quote.insurerShare).toBe(expectedInsurer);
    expect(r.body.order.quote.patientShare).toBe(52_000 + 351_000 - expectedInsurer + 15_000);
    expect(r.body.payment.status).toBe('en_attente');
    const after = await app.db.insuredMember.findUniqueOrThrow({ where: { id: 'mem-demo1' } });
    expect(Number(after.consumed - before.consumed)).toBe(expectedInsurer); // reserved atomically

    const early = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${orderId}/prepared`);
    expect(early.body.code).toBe('payment_pending');

    const body = JSON.stringify({ reference: r.body.payment.reference, status: 'SUCCESS' });
    const forged = await app.inject({ method: 'POST', url: '/v1/payments/webhooks/mobile-money', payload: body, headers: { 'content-type': 'application/json', 'x-signature': 'f'.repeat(64) } });
    expect(forged.statusCode).toBe(403);
    const hook = await app.inject({ method: 'POST', url: '/v1/payments/webhooks/mobile-money', payload: body, headers: { 'content-type': 'application/json', 'x-signature': signWebhook(body) } });
    expect(hook.statusCode, hook.body).toBe(200);
    const again = await app.inject({ method: 'POST', url: '/v1/payments/webhooks/mobile-money', payload: body, headers: { 'content-type': 'application/json', 'x-signature': signWebhook(body) } });
    expect(again.json().changed).toBe(false);
  });

  it('courier offers are exclusive and show zone, distance and fee only', async () => {
    const prepared = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${orderId}/prepared`);
    expect(prepared.body.status).toBe('PREPARE');
    await call(app, s.courier, 'POST', '/v1/courier/offline');
    expect((await call(app, s.courier, 'GET', '/v1/courier/offers')).body).toEqual([]);
    await call(app, s.courier, 'POST', '/v1/courier/online', { location: PHA_KALOUM });
    await call(app, s.courier2, 'POST', '/v1/courier/online', {});
    const offers = await call(app, s.courier, 'GET', '/v1/courier/offers');
    const offer = offers.body.find((o) => o.zone.startsWith('Kaloum'));
    expect(offer).toBeDefined();
    expect(Object.keys(offer).sort()).toEqual(['distanceMetres', 'expiresAt', 'fee', 'id', 'zone']);
    const mine = await call(app, s.courier, 'POST', `/v1/courier/offers/${offer.id}/accept`);
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body).not.toHaveProperty('dropoff');
    const theirs = await call(app, s.courier2, 'POST', `/v1/courier/offers/${offer.id}/accept`);
    expect(theirs.status).toBe(409);
  });

  it('pickup: badge handover, geofence, idempotent scans owned by their courier', async () => {
    const badge = await call(app, s.courier, 'GET', '/v1/courier/badge');
    const wrongBadge = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${orderId}/handover/courier`, { badge: 'doctoli:courier:cou-demo2' }, { idem: true });
    expect(wrongBadge.status).toBe(400);
    const handover = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${orderId}/handover/courier`, { badge: badge.body.qr }, { idem: true });
    expect(handover.status).toBe(200);

    const far = await call(app, s.courier, 'POST', '/v1/courier/scans', { scanId: randomUUID(), orderId, checkpoint: 'pickup', payload: `doctoli:pickup:${orderId}`, scannedAt: new Date().toISOString(), location: near(PHA_KALOUM, 0.01) }, { idem: true });
    expect(far.body).toMatchObject({ accepted: false, reason: 'hors_zone' });

    const scanId = randomUUID();
    const pickup = { scanId, orderId, checkpoint: 'pickup', payload: `doctoli:pickup:${orderId}`, scannedAt: new Date().toISOString(), location: near(PHA_KALOUM, 0.0003) };
    const ok = await call(app, s.courier, 'POST', '/v1/courier/scans', pickup, { idem: true });
    expect(ok.body.accepted, JSON.stringify(ok.body)).toBe(true);
    const resent = await call(app, s.courier, 'POST', '/v1/courier/scans', pickup, { idem: true });
    expect(resent.body).toMatchObject({ scanId, accepted: true });
    const stolen = await call(app, s.courier2, 'POST', '/v1/courier/scans', pickup, { idem: true });
    expect(stolen.status).toBe(403);

    const mission = await call(app, s.courier, 'GET', `/v1/courier/missions/${orderId}`);
    expect(mission.body.status).toBe('EN_COURS_DE_LIVRAISON');
    expect(mission.body.dropoff.address).toBe(HOME.label);
    expect(mission.body.dropoff.proxyPhone).toBeTruthy();
  });

  it('reception: server-timed token; wrong code refused; delivery credits wallet and creates the claim', async () => {
    const token = await call(app, s.patient, 'GET', `/v1/patient/orders/${orderId}/reception-token`);
    expect(token.status).toBe(200);
    const wrongCode = token.body.code === '000000' ? '111111' : '000000';
    const bad = await call(app, s.courier, 'POST', '/v1/courier/scans', { scanId: randomUUID(), orderId, checkpoint: 'reception', payload: `doctoli:reception:${orderId}:${wrongCode}`, scannedAt: new Date().toISOString(), location: HOME }, { idem: true });
    expect(bad.body.reason).toBe('code_incorrect');
    const good = await call(app, s.courier, 'POST', '/v1/courier/scans', { scanId: randomUUID(), orderId, checkpoint: 'reception', payload: token.body.qr, scannedAt: new Date().toISOString(), location: HOME }, { idem: true });
    expect(good.body.accepted, JSON.stringify(good.body)).toBe(true);

    const order = await call(app, s.patient, 'GET', `/v1/patient/orders/${orderId}`);
    expect(order.body.status).toBe('LIVRE');
    const wallet = await call(app, s.courier, 'GET', '/v1/courier/wallet');
    expect(wallet.body.balance).toBe(10_000);
    const payout = await call(app, s.courier, 'POST', '/v1/courier/payouts', undefined, { idem: true });
    expect(payout.body.amount).toBe(10_000);
    const empty = await call(app, s.courier, 'POST', '/v1/courier/payouts', undefined, { idem: true });
    expect(empty.body).toMatchObject({ code: 'nothing_to_withdraw', message: 'Aucun gain à retirer.' });
  });

  it('insurer decides the claim; only the admin settles; nothing left refuses', async () => {
    const claimId = `FAC-${orderId}`;
    const claim = await call(app, s.insAgent, 'GET', `/v1/insurer/claims/${claimId}`);
    expect(claim.status, JSON.stringify(claim.body)).toBe(200);
    expect(claim.body).not.toHaveProperty('patientPhone');
    expect(claim.body).not.toHaveProperty('deliveryAddress');
    expect(claim.body.proof.kind).toBe('scan');
    expect((await call(app, s.otherInsurer, 'GET', `/v1/insurer/claims/${claimId}`)).status).toBe(404);

    const tooMuch = await call(app, s.insAgent, 'POST', `/v1/insurer/claims/${claimId}/decision`, { approved: true, amount: claim.body.claimedAmount + 1 }, { idem: true });
    expect(tooMuch.body.code).toBe('amount_exceeds_claim');
    const noCode = await call(app, s.insAgent, 'POST', `/v1/insurer/claims/${claimId}/decision`, { approved: false }, { idem: true });
    expect(noCode.body.code).toBe('rejection_code_required');
    const ok = await call(app, s.insAgent, 'POST', `/v1/insurer/claims/${claimId}/decision`, { approved: true }, { idem: true });
    expect(ok.body.status).toBe('validee');

    const agentBatch = await call(app, s.insAgent, 'POST', '/v1/insurer/batches', { pharmacyId: 'pha-kaloum' }, { idem: true });
    expect(agentBatch.body).toMatchObject({ code: 'admin_only', message: "Réservé à l'administrateur assureur." });
    const batch = await call(app, s.insAdmin, 'POST', '/v1/insurer/batches', { pharmacyId: 'pha-kaloum' }, { idem: true });
    expect(batch.status, JSON.stringify(batch.body)).toBe(201);
    expect(batch.body.id).toMatch(/^BRD-/);
    const none = await call(app, s.insAdmin, 'POST', '/v1/insurer/batches', { pharmacyId: 'pha-kaloum' }, { idem: true });
    expect(none.body).toMatchObject({ code: 'nothing_to_settle', message: 'Aucune réclamation validée à régler.' });

    const invoices = await call(app, s.pharmacist, 'GET', '/v1/pharmacy/invoices');
    expect(invoices.body.find((i) => i.id === claimId)?.status).toBe('payee');
    const scores = await call(app, s.pharmacist, 'GET', '/v1/pharmacy/insurers/scores');
    expect(scores.body.find((x) => x.insurerId === 'ins-demo').paidCount).toBeGreaterThan(0);
  });

  it('ops sees logistics and money only; agent refund cap applies', async () => {
    const view = await call(app, s.opsAgent, 'GET', `/v1/ops/orders/${orderId}`);
    expect(view.body).not.toHaveProperty('lines');
    expect(view.body).not.toHaveProperty('prescription');
    expect(JSON.stringify(view.body)).not.toContain('Amoxicilline');
    const big = await call(app, s.opsAgent, 'POST', `/v1/ops/orders/${orderId}/refund`, { amount: 600_000, reason: 'test' }, { idem: true });
    expect(big.status).toBe(403);
    const small = await call(app, s.opsAgent, 'POST', `/v1/ops/orders/${orderId}/refund`, { amount: 1_000, reason: 'Geste commercial' }, { idem: true });
    expect(small.status, JSON.stringify(small.body)).toBe(200);
    expect(small.body.money.refunded).toBe(1_000);
  });
});

describe('direct basket with counter pickup (uninsured)', () => {
  it('refuses prescription-only items, needs the counter code, creates no claim', async () => {
    const rx = await call(app, s.patient2, 'POST', '/v1/patient/orders/direct', { pharmacyId: 'pha-kaloum', fulfilment: 'retrait', paymentMethod: 'especes', items: [{ catalogueItemId: 'med-amoxicilline', quantity: 1 }] }, { idem: true });
    expect(rx.body.code).toBe('prescription_required');
    const r = await call(app, s.patient2, 'POST', '/v1/patient/orders/direct', { pharmacyId: 'pha-kaloum', fulfilment: 'retrait', paymentMethod: 'especes', items: [{ catalogueItemId: 'med-paracetamol', quantity: 2 }] }, { idem: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.quote.patientShare).toBe(18_000);
    const id = r.body.id;
    await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${id}/confirm`);
    const prepared = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${id}/prepared`);
    expect(prepared.body.status).toBe('PREPARE');
    const courier = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${id}/handover/courier`, { badge: 'C1000001' }, { idem: true });
    expect(courier.body.code).toBe('wrong_handover');
    const code = (await call(app, s.patient2, 'GET', `/v1/patient/orders/${id}/retrait-code`)).body.code;
    const wrong = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${id}/handover/retrait`, { method: 'otp', code: code === '000000' ? '111111' : '000000' }, { idem: true });
    expect(wrong.body.code).toBe('wrong_order_code');
    const ok = await call(app, s.pharmacist, 'POST', `/v1/pharmacy/orders/${id}/handover/retrait`, { method: 'otp', code }, { idem: true });
    expect(ok.body.status).toBe('LIVRE');
    expect(ok.body.handover.kind).toBe('otp');
    expect(await app.db.claim.findUnique({ where: { id: `FAC-${id}` } })).toBeNull();
  });
});

describe('front desk, care vouchers and member QR', () => {
  it('verifies rights, issues a voucher atomically, refuses replays and medical data to the desk', async () => {
    const qr = (await call(app, s.patient, 'POST', '/v1/patient/member/qr', { beneficiaryId: 'ben-demo1' })).body.payload;
    const check = await call(app, s.desk, 'POST', '/v1/clinic/front-desk/verify-qr', { qr });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body).toMatchObject({ rights: 'verifie', inNetwork: true });

    const before = await app.db.insuredMember.findUniqueOrThrow({ where: { id: 'mem-demo1' } });
    const v = await call(app, s.desk, 'POST', '/v1/clinic/vouchers', { qr, act: 'consultation_generale' }, { idem: true });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    const remaining = Number(before.annualCeiling - before.consumed);
    expect(v.body.insurerShare).toBe(Math.min(120_000, remaining));
    expect(v.body.insurerShare + v.body.patientShare).toBe(150_000);
    const after = await app.db.insuredMember.findUniqueOrThrow({ where: { id: 'mem-demo1' } });
    expect(Number(after.consumed - before.consumed)).toBe(v.body.insurerShare);

    const replay = await call(app, s.desk, 'POST', '/v1/clinic/vouchers', { qr, act: 'consultation_generale' }, { idem: true });
    expect(replay.body.code).toBe('qr_replayed');

    expect((await call(app, s.desk, 'GET', '/v1/clinic/consultations')).status).toBe(403);
    const used = await call(app, s.doctor, 'POST', `/v1/clinic/vouchers/${v.body.id}/use`);
    expect(used.body.status).toBe('utilise');
    expect(await app.db.claim.findUnique({ where: { id: `FAC-${v.body.id}` } })).not.toBeNull();
  });

  it('rejects expired and malformed QR codes with French messages', async () => {
    const expired = await call(app, s.desk, 'POST', '/v1/clinic/front-desk/verify-qr', { qr: formatMemberQr('mem-demo1', 'ben-demo1', Date.now() - 130_000, 'abc') });
    expect(expired.body).toMatchObject({ code: 'qr_expired' });
    expect(expired.body.message).toMatch(/expiré/);
    const malformed = await call(app, s.desk, 'POST', '/v1/clinic/front-desk/verify-qr', { qr: 'doctoli:member:x:y' });
    expect(malformed.body.code).toBe('qr_malformed');
  });
});

describe('enrolment and insurer verification', () => {
  it('requires consent, then the insurer verifies with an audited decision', async () => {
    const phone = `62${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
    const p = await login(app, phone, 'patient');
    expect(p.session.needsConsent).toBe(true);
    expect((await call(app, p, 'GET', '/v1/patient/member')).body.code).toBe('consent_required');
    expect((await call(app, p, 'POST', '/v1/patient/consent', { textVersion: 'v1.0' })).status).toBe(200);
    const enrol = await call(app, p, 'POST', '/v1/patient/enrolment', {
      source: 'manual',
      insurerId: 'ins-demo',
      policyNumber: 'POL-T-1',
      memberNumber: `ADH-T-${phone}`,
      holderName: 'Test Enrôlement',
      beneficiaries: [{ fullName: 'Enfant Test', relation: 'enfant' }],
    });
    expect(enrol.status, JSON.stringify(enrol.body)).toBe(200);
    expect(enrol.body.status).toBe('en_attente');

    const queue = await call(app, s.insAgent, 'GET', '/v1/insurer/enrolments');
    expect(queue.body.some((e) => e.memberId === enrol.body.id)).toBe(true);
    const noReason = await call(app, s.insAgent, 'POST', `/v1/insurer/enrolments/${enrol.body.id}/decision`, { approved: false });
    expect(noReason.body.code).toBe('reason_required');
    const ok = await call(app, s.insAgent, 'POST', `/v1/insurer/enrolments/${enrol.body.id}/decision`, { approved: true });
    expect(ok.body.status).toBe('verifie');
    expect((await call(app, p, 'GET', '/v1/patient/eligibility')).body.insured).toBe(true);
    const audit = await app.db.auditEntry.findFirst({ where: { action: 'rights.verify', subjectId: enrol.body.id } });
    expect(audit?.actorId).toBeTruthy();
  });

  it('network changes are admin only', async () => {
    const agent = await call(app, s.insAgent, 'PUT', '/v1/insurer/network/pha-matoto', { inNetwork: true });
    expect(agent.body).toMatchObject({ code: 'admin_only' });
    const dash = await call(app, s.insAgent, 'GET', '/v1/insurer/dashboard');
    expect(dash.status).toBe(200);
    expect(typeof dash.body.amountAwaitingSettlement).toBe('number');
  });
});

describe('governance', () => {
  it('enforces roles, documents before activation, commission and last owner', async () => {
    const asReader = await call(app, s.reader, 'POST', '/v1/governance/establishments', { kind: 'pharmacie', name: 'X', commune: 'Kaloum', address: 'Y', lat: 9.5, lng: -13.7, phone: '+224620000999' });
    expect(asReader.status).toBe(403);
    const created = await call(app, s.admin, 'POST', '/v1/governance/establishments', { kind: 'hopital', name: `Hôpital test ${Date.now()}`, commune: 'Matam', address: 'Rue test', lat: 9.53, lng: -13.68, phone: '+224620000998' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const activate = await call(app, s.admin, 'POST', `/v1/governance/establishments/${created.body.id}/status`, { status: 'actif' });
    expect(activate.body.code).toBe('documents_missing');
    expect(activate.body.details.missing).toEqual(['agrement_sanitaire', 'registre_commerce', 'autorisation_exercice']);
    const adminCommission = await call(app, s.admin, 'PUT', `/v1/governance/establishments/${created.body.id}/commission`, { commissionBps: 1500 });
    expect(adminCommission.status).toBe(403);
    const tooHigh = await call(app, s.owner, 'PUT', `/v1/governance/establishments/${created.body.id}/commission`, { commissionBps: 2600 });
    expect(tooHigh.body.code).toBe('commission_too_high');
    const ownerAccount = (await call(app, s.owner, 'GET', '/v1/governance/accounts?app=governance')).body.find((a) => a.role === 'owner');
    const lastOwner = await call(app, s.owner, 'PATCH', `/v1/governance/accounts/${ownerAccount.id}`, { active: false });
    expect(lastOwner.body.code).toBe('last_owner');
    const dash = await call(app, s.reader, 'GET', '/v1/governance/dashboard');
    expect(dash.status).toBe(200);
    expect(JSON.stringify(dash.body)).not.toMatch(/DOC-\d+/);
    const journal = await call(app, s.reader, 'GET', '/v1/governance/audit?action=claim.decide&limit=5');
    expect(journal.body.items.length).toBeGreaterThan(0);
  });
});
