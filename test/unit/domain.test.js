import { describe, expect, it } from 'vitest';
import { lineAmount, shareOf, splitCovered } from '../../src/domain/money.js';
import { assertTransitionFor, canTransition, canTransitionFor, InvalidTransitionError, isTerminal } from '../../src/domain/order.js';
import { remainingCeiling, rightsAt } from '../../src/domain/coverage.js';
import { preAuthorise } from '../../src/domain/pre-authorisation.js';
import { checkPrescription, isPrescriptionExpired, prescriptionFingerprint } from '../../src/domain/prescription-checks.js';
import { formatMemberQr, judgeQrAge, parseMemberQr, signMemberQr, verifyMemberQr, isSignatureValid } from '../../src/domain/member-qr.js';
import {
  deliveryVariance,
  isTokenValidAt,
  isWithinPickupGeofence,
  judgeReceptionCode,
  parsePickupLabel,
  parseReceptionPayload,
  RECEPTION_TOKEN_TTL_MS } from '../../src/domain/checkpoint.js';
import { detectFraud } from '../../src/domain/fraud.js';
import { insurerScore } from '../../src/domain/insurer-score.js';
import { canAssignRole, canRefund, canCancelPaidOrder, missingDocuments, settlementCommission, wouldRemoveLastOwner, canChangeEstablishmentStatus } from '../../src/domain/permissions.js';
import { isIdleExpired, normalizeGuineanPhone } from '../../src/domain/session-policy.js';

describe('money (§2.4)', () => {
  it('floors the insurer share', () => {
    expect(shareOf(10_001, 8000)).toBe(8000);
    expect(shareOf(999, 3333)).toBe(332);
  });
  it('caps the insurer share at the remaining ceiling; patient pays the rest', () => {
    expect(splitCovered(100_000, 8000, 1_000_000)).toEqual({ insurerShare: 80_000, patientShare: 20_000 });
    expect(splitCovered(100_000, 8000, 50_000)).toEqual({ insurerShare: 50_000, patientShare: 50_000 });
    expect(splitCovered(100_000, 8000, 0)).toEqual({ insurerShare: 0, patientShare: 100_000 });
  });
  it('refuses floats and invalid rates', () => {
    expect(() => shareOf(10.5, 8000)).toThrow();
    expect(() => shareOf(100, 10_001)).toThrow();
    expect(() => lineAmount(100, 0)).toThrow();
  });
});

describe('order state machine (§5.1)', () => {
  it('never allows PREPARE → LIVRE in the generic table', () => {
    expect(canTransition('PREPARE', 'LIVRE')).toBe(false);
  });
  it('retrait: PREPARE → LIVRE allowed, PREPARE → EN_COURS_DE_LIVRAISON refused', () => {
    expect(canTransitionFor('retrait', 'PREPARE', 'LIVRE')).toBe(true);
    expect(canTransitionFor('retrait', 'PREPARE', 'EN_COURS_DE_LIVRAISON')).toBe(false);
  });
  it('livraison: the reverse; a delivery order never skips the courier', () => {
    expect(canTransitionFor('livraison', 'PREPARE', 'LIVRE')).toBe(false);
    expect(canTransitionFor('livraison', 'PREPARE', 'EN_COURS_DE_LIVRAISON')).toBe(true);
    expect(canTransitionFor('livraison', 'EN_COURS_DE_LIVRAISON', 'LIVRE')).toBe(true);
  });
  it('terminal statuses have no exit', () => {
    for (const s of ['LIVRE', 'REJETEE_PHARMACIE', 'ANNULEE_PATIENT', 'EXPIREE', 'ECHEC_PAIEMENT', 'RETOURNEE']) {
      expect(isTerminal(s)).toBe(true);
      expect(canTransitionFor('livraison', s, 'EN_ATTENTE')).toBe(false);
    }
  });
  it('throws InvalidTransitionError', () => {
    expect(() => assertTransitionFor('livraison', 'LIVRE', 'EN_ATTENTE')).toThrow(InvalidTransitionError);
    expect(() => assertTransitionFor('livraison', 'EN_ATTENTE', 'EN_ATTENTE_ACCORD')).not.toThrow();
  });
});

describe('coverage (§5.2)', () => {
  const now = new Date('2026-06-01T12:00:00Z');
  it('rights expire once now > validUntil', () => {
    expect(rightsAt({ status: 'verifie', validUntil: new Date('2026-06-01T12:00:00Z') }, now)).toBe('verifie');
    expect(rightsAt({ status: 'verifie', validUntil: new Date('2026-06-01T11:59:59Z') }, now)).toBe('expire');
    expect(rightsAt({ status: 'en_attente', validUntil: new Date('2027-01-01') }, now)).toBe('en_attente');
  });
  it('remaining ceiling never goes negative', () => {
    expect(remainingCeiling({ annualCeiling: 100, consumed: 150 })).toBe(0);
    expect(remainingCeiling({ annualCeiling: 100, consumed: 40 })).toBe(60);
  });
});

describe('pre-authorisation (§5.2)', () => {
  const formulary = new Map([
    ['a', { covered: true, rateBps: null, requiresPriorAuthorisation: false }],
    ['b', { covered: true, rateBps: 10_000, requiresPriorAuthorisation: false }],
    ['pa', { covered: true, rateBps: null, requiresPriorAuthorisation: true }],
    ['x', { covered: false, rateBps: null, requiresPriorAuthorisation: false }],
  ]);
  const line = (id, itemId, amount, extra = {}) => ({
    id,
    catalogueItemId: itemId,
    amount,
    refused: false,
    authorisationStatus: 'non_requise',
    authorisationNumber: null,
    ...extra,
  });

  it('consumes the ceiling line by line in input order', () => {
    const r = preAuthorise({ lines: [line('1', 'a', 100_000), line('2', 'b', 100_000)], formulary, beneficiaryRateBps: 8000, remainingCeiling: 120_000 });
    expect(r.lines[0]).toMatchObject({ insurerShare: 80_000, patientShare: 20_000 });
    expect(r.lines[1]).toMatchObject({ insurerShare: 40_000, patientShare: 60_000, coverageRateBps: 10_000 });
    expect(r.insurerShare).toBe(120_000);
  });
  it('absent or uncovered lines are patient-paid', () => {
    const r = preAuthorise({ lines: [line('1', 'x', 5000), line('2', 'unknown', 7000), line('3', null, 1000)], formulary, beneficiaryRateBps: 8000, remainingCeiling: 1e9 });
    expect(r.insurerShare).toBe(0);
    expect(r.patientShare).toBe(13_000);
  });
  it('a prior-authorisation line is patient-paid until a number is granted', () => {
    const pending = preAuthorise({ lines: [line('1', 'pa', 100_000)], formulary, beneficiaryRateBps: 8000, remainingCeiling: 1e9 });
    expect(pending.awaitingAuthorisation).toBe(true);
    expect(pending.lines[0]).toMatchObject({ authorisationStatus: 'en_attente', insurerShare: 0, patientShare: 100_000 });
    const granted = preAuthorise({ lines: [line('1', 'pa', 100_000, { authorisationNumber: 'ACC-1', authorisationStatus: 'accordee' })], formulary, beneficiaryRateBps: 8000, remainingCeiling: 1e9 });
    expect(granted.awaitingAuthorisation).toBe(false);
    expect(granted.lines[0]).toMatchObject({ insurerShare: 80_000 });
    const refused = preAuthorise({ lines: [line('1', 'pa', 100_000, { authorisationStatus: 'refusee' })], formulary, beneficiaryRateBps: 8000, remainingCeiling: 1e9 });
    expect(refused.awaitingAuthorisation).toBe(false);
    expect(refused.lines[0]).toMatchObject({ insurerShare: 0, patientShare: 100_000 });
  });
  it('refused lines count for nothing; uninsured pays everything', () => {
    const r = preAuthorise({ lines: [line('1', 'a', 100_000, { refused: true }), line('2', 'a', 10_000)], formulary, beneficiaryRateBps: null, remainingCeiling: 0 });
    expect(r.insurerShare).toBe(0);
    expect(r.patientShare).toBe(10_000);
  });
});

describe('prescription checks (§5.2)', () => {
  const issuedAt = new Date('2026-05-01T10:00:00Z');
  it('expires strictly after 30 days', () => {
    expect(isPrescriptionExpired(issuedAt, new Date('2026-05-31T10:00:00Z'))).toBe(false);
    expect(isPrescriptionExpired(issuedAt, new Date('2026-05-31T10:00:01Z'))).toBe(true);
  });
  it('fingerprint = prescriber | UTC day | sorted unique line ids', () => {
    expect(prescriptionFingerprint({ prescriberId: 'cli-1', issuedAt, lineIds: ['b', 'a', 'b'] })).toBe('cli-1|2026-05-01|a,b');
  });
  it('returns issues in fixed order, only expiree blocks', () => {
    const issues = checkPrescription({ prescription: { prescriberId: 'x', issuedAt, lineIds: [] }, now: new Date('2026-07-01'), prescriberIsPartner: false, fingerprintSeen: true });
    expect(issues.map((i) => i.kind)).toEqual(['expiree', 'prescripteur_non_partenaire', 'doublon']);
    expect(issues.map((i) => i.blocking)).toEqual([true, false, false]);
  });
});

describe('member QR (§5.3)', () => {
  const now = 1_780_000_000_000;
  const member = { id: 'mem-1', status: 'verifie', validUntil: new Date(now + 1e9), qrKey: 'k'.repeat(40), beneficiaries: [{ id: 'ben-1' }] };
  const find = async (id) => (id === 'mem-1' ? member : null);

  it('accepts 0 ≤ age < 120 s and tolerates 60 s of future skew', () => {
    expect(judgeQrAge(now, now)).toBe('ok');
    expect(judgeQrAge(now - 119_999, now)).toBe('ok');
    expect(judgeQrAge(now - 120_000, now)).toBe('expired');
    expect(judgeQrAge(now + 60_000, now)).toBe('ok');
    expect(judgeQrAge(now + 60_001, now)).toBe('malformed');
  });
  it('checks malformed → expired → unknown_member → unknown_beneficiary → rights_inactive', async () => {
    const v = (raw, m = find) => verifyMemberQr({ raw, now: new Date(now), findMember: m, signatureRequired: false });
    expect(await v('nope')).toMatchObject({ ok: false, reason: 'malformed' });
    expect(await v(formatMemberQr('ghost', 'ben-1', now - 200_000, 'n1'))).toMatchObject({ reason: 'expired' });
    expect(await v(formatMemberQr('ghost', 'ben-1', now, 'n1'))).toMatchObject({ reason: 'unknown_member' });
    expect(await v(formatMemberQr('mem-1', 'ben-9', now, 'n1'))).toMatchObject({ reason: 'unknown_beneficiary' });
    const inactive = async () => ({ ...member, status: 'en_attente' });
    expect(await v(formatMemberQr('mem-1', 'ben-1', now, 'n1'), inactive)).toMatchObject({ reason: 'rights_inactive' });
    expect(await v(formatMemberQr('mem-1', 'ben-1', now, 'n1'))).toMatchObject({ ok: true });
  });
  it('rejects fields containing ":" and validates HMAC signatures', async () => {
    expect(() => formatMemberQr('a:b', 'ben', now, 'n')).toThrow();
    const signed = signMemberQr(formatMemberQr('mem-1', 'ben-1', now, 'n1'), member.qrKey);
    expect(isSignatureValid(parseMemberQr(signed), member.qrKey)).toBe(true);
    expect(isSignatureValid(parseMemberQr(signed), 'other-key-'.repeat(4))).toBe(false);
    const unsigned = formatMemberQr('mem-1', 'ben-1', now, 'n2');
    expect(await verifyMemberQr({ raw: unsigned, now: new Date(now), findMember: find, signatureRequired: true })).toMatchObject({ reason: 'bad_signature' });
  });
});

describe('checkpoints (§5.4)', () => {
  const pharmacy = { lat: 9.5092, lng: -13.7122 };
  it('pickup geofence is 100 m', () => {
    expect(isWithinPickupGeofence({ lat: 9.5092 + 0.0008, lng: -13.7122 }, pharmacy)).toBe(true); // ~89 m
    expect(isWithinPickupGeofence({ lat: 9.5092 + 0.001, lng: -13.7122 }, pharmacy)).toBe(false); // ~111 m
  });
  it('parses labels and reception payloads strictly', () => {
    expect(parsePickupLabel('doctoli:pickup:DOC-123456')).toEqual({ orderId: 'DOC-123456' });
    expect(parsePickupLabel('doctoli:pickup:DOC-1;DROP')).toBeNull();
    expect(parseReceptionPayload('doctoli:reception:DOC-123456:012345')).toEqual({ orderId: 'DOC-123456', code: '012345' });
  });
  it('reception token: 30 s TTL on server time, rotation invalidates the previous one', () => {
    const issuedAt = new Date('2026-06-01T10:00:00Z');
    const t = { code: '111111', issuedAt, rotatedAt: null };
    expect(isTokenValidAt(t, new Date(issuedAt.getTime() + RECEPTION_TOKEN_TTL_MS - 1))).toBe(true);
    expect(isTokenValidAt(t, new Date(issuedAt.getTime() + RECEPTION_TOKEN_TTL_MS))).toBe(false);
    const rotated = { ...t, rotatedAt: new Date(issuedAt.getTime() + 10_000) };
    expect(judgeReceptionCode([rotated], '111111', new Date(issuedAt.getTime() + 5_000))).toBe('ok'); // valid when captured (offline)
    expect(judgeReceptionCode([rotated], '111111', new Date(issuedAt.getTime() + 15_000))).toBe('code_expire');
    expect(judgeReceptionCode([rotated], '999999', issuedAt)).toBe('code_incorrect');
  });
  it('flags delivery variance above 500 m without blocking', () => {
    expect(deliveryVariance({ lat: 9.5, lng: -13.7 }, { lat: 9.5, lng: -13.7 }).flagged).toBe(false);
    expect(deliveryVariance({ lat: 9.5, lng: -13.7 }, { lat: 9.506, lng: -13.7 }).flagged).toBe(true);
  });
});

describe('fraud signals (§5.8)', () => {
  const d = (day) => new Date(Date.UTC(2026, 5, day, 12));
  const claim = (id, over = {}) => ({ id, memberId: 'm1', establishmentId: 'p1', fingerprint: null, claimedAmount: 1000, submittedAt: d(1), varianceMetres: null, ...over });
  const members = new Map([['m1', { id: 'm1', annualCeiling: 2500, consumed: 0 }]]);

  it('doublon_ordonnance and multi_pharmacies', () => {
    const s = detectFraud([claim('c1', { fingerprint: 'f' }), claim('c2', { fingerprint: 'f' }), claim('c3', { fingerprint: 'f', establishmentId: 'p2' })], new Map());
    expect(s.find((x) => x.kind === 'doublon_ordonnance')?.claimIds).toEqual(['c1', 'c2']);
    expect(s.find((x) => x.kind === 'multi_pharmacies')?.claimIds).toEqual(['c1', 'c2', 'c3']);
  });
  it('plafond_depasse: one signal per claim beyond the ceiling, in submittedAt order', () => {
    const s = detectFraud([claim('c3', { submittedAt: d(3) }), claim('c1', { submittedAt: d(1) }), claim('c2', { submittedAt: d(2) })], members);
    expect(s.filter((x) => x.kind === 'plafond_depasse').map((x) => x.claimIds[0])).toEqual(['c3']);
  });
  it('ecart_position above 500 m', () => {
    const s = detectFraud([claim('c1', { varianceMetres: 501 }), claim('c2', { varianceMetres: 500 })], new Map());
    expect(s.filter((x) => x.kind === 'ecart_position').map((x) => x.claimIds[0])).toEqual(['c1']);
  });
  it('frequence_anormale: ≥ 4 claims in a rolling 7-day window (inclusive)', () => {
    const inWindow = [1, 3, 5, 8].map((day, i) => claim(`c${i}`, { submittedAt: d(day) }));
    expect(detectFraud(inWindow, new Map()).some((x) => x.kind === 'frequence_anormale')).toBe(true);
    const spread = [1, 3, 5, 9].map((day, i) => claim(`c${i}`, { submittedAt: d(day) }));
    expect(detectFraud(spread, new Map()).some((x) => x.kind === 'frequence_anormale')).toBe(false);
  });
});

describe('insurer score (§5.7)', () => {
  it('average payment days (1 decimal) and rejection rate', () => {
    const s = insurerScore([
      { status: 'payee', submittedAt: new Date('2026-06-01'), paidAt: new Date('2026-06-04') },
      { status: 'payee', submittedAt: new Date('2026-06-01'), paidAt: new Date('2026-06-05') },
      { status: 'rejetee', submittedAt: new Date('2026-06-01'), paidAt: null },
      { status: 'soumise', submittedAt: new Date('2026-06-01'), paidAt: null },
    ]);
    expect(s.averagePaymentDays).toBe(3.5);
    expect(s.rejectionRatePercent).toBe(33);
    expect(insurerScore([]).averagePaymentDays).toBeNull();
  });
});

describe('permissions (§3, §5.9)', () => {
  it('agent refund cap is 500 000 GNF inclusive; only a supervisor cancels a paid order', () => {
    expect(canRefund('AGENT', 500_000)).toBe(true);
    expect(canRefund('AGENT', 500_001)).toBe(false);
    expect(canRefund('SUPERVISEUR', 5_000_000)).toBe(true);
    expect(canCancelPaidOrder('AGENT')).toBe(false);
  });
  it('governance: admin cannot name an owner; the last owner stays', () => {
    expect(canAssignRole('administrator', 'owner')).toBe(false);
    expect(canAssignRole('administrator', 'reader')).toBe(true);
    expect(wouldRemoveLastOwner(1, true, true)).toBe(true);
    expect(wouldRemoveLastOwner(2, true, true)).toBe(false);
  });
  it('commission rounds down and is capped at 2 500 bps', () => {
    expect(settlementCommission(1_000_001, 1200)).toBe(120_000);
    expect(() => settlementCommission(1000, 2501)).toThrow();
  });
  it('establishment lifecycle: refuse and resilie are terminal; hospitals need clinic documents', () => {
    expect(canChangeEstablishmentStatus('refuse', 'actif')).toBe(false);
    expect(canChangeEstablishmentStatus('resilie', 'actif')).toBe(false);
    expect(canChangeEstablishmentStatus('en_attente', 'actif')).toBe(true);
    expect(missingDocuments('hopital', ['agrement_sanitaire'])).toEqual(missingDocuments('clinique', ['agrement_sanitaire']));
  });
});

describe('sessions and phones (§3)', () => {
  it('normalizes Guinean numbers', () => {
    expect(normalizeGuineanPhone('+224 620 00 00 01')).toBe('620000001');
    expect(normalizeGuineanPhone('00224620000001')).toBe('620000001');
    expect(normalizeGuineanPhone('720000001')).toBeNull();
    expect(normalizeGuineanPhone('62000000')).toBeNull();
  });
  it('idle timeouts per app', () => {
    const last = new Date('2026-06-01T10:00:00Z');
    expect(isIdleExpired('clinic', last, new Date('2026-06-01T10:15:01Z'))).toBe(true);
    expect(isIdleExpired('pharmacy', last, new Date('2026-06-01T10:59:00Z'))).toBe(false);
    expect(isIdleExpired('patient', last, new Date('2027-06-01T10:00:00Z'))).toBe(false);
  });
});
