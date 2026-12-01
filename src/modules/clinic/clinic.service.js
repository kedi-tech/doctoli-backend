import { Errors } from '../../lib/errors.js';
import { gnf, tx } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { newId, newVoucherId } from '../../lib/ids.js';
import { remainingCeiling, splitShares } from '../../domain/coverage.js';
import { prescriptionFingerprint } from '../../domain/prescription-checks.js';
import { toFrontDeskMemberView } from '../../views/member.views.js';
import { consultationView, voucherView } from '../patient/patient.service.js';
import { isInNetwork, verifyQrOrThrow } from '../../services/member-qr.js';
import { lockMember } from '../../services/order-core.js';
import { createClaimForVoucher, recomputeFraudSignals } from '../../services/claims.js';

const voucherInclude = {
  establishment: { select: { id: true, name: true, kind: true } },
  beneficiary: { select: { id: true, fullName: true } },
};

export function createClinicService(app) {
  const db = app.db;

  function clinicId(user) {
    if (!user.establishmentId) throw Errors.forbidden();
    return user.establishmentId;
  }

  // ── Front desk (accueil + medecin) ─────────────────────────

  /** QR check at the desk: rights, beneficiary and network — no medical data. */
  async function verifyMemberQr(user, qr) {
    const { member, parsed } = await verifyQrOrThrow(db, qr, { consume: false });
    const inNetwork = await isInNetwork(db, member.insurerId, clinicId(user));
    return toFrontDeskMemberView(member, parsed.beneficiaryId, inNetwork);
  }

  async function listActs(user) {
    const rows = await db.actTariff.findMany({ where: { establishmentId: clinicId(user) }, orderBy: { label: 'asc' } });
    return rows.map((a) => ({ act: a.act, label: a.label, tariff: a.tariff }));
  }

  async function upsertAct(user, body) {
    const est = clinicId(user);
    const row = await db.actTariff.upsert({
      where: { establishmentId_act: { establishmentId: est, act: body.act } },
      create: { establishmentId: est, ...body },
      update: { label: body.label, tariff: body.tariff },
    });
    await audit(db, { actor: user, action: 'tariff.upsert', subjectType: 'establishment', subjectId: est, after: body });
    return { act: row.act, label: row.label, tariff: row.tariff };
  }

  /**
   * issueVoucher (§5.2): beneficiary's own rate, remaining ceiling, establishment
   * in the insurer network. `consumed` is incremented under the member row lock,
   * so two concurrent vouchers can't spend the same remaining ceiling.
   * Open decision §11.2: the ceiling is reserved at issue and released on cancel.
   */
  async function issueCareVoucher(user, qr, act) {
    const est = clinicId(user);
    const voucher = await tx(db, async (t) => {
      const { member: scanned, parsed } = await verifyQrOrThrow(t, qr, { consume: true });
      if (!(await isInNetwork(t, scanned.insurerId, est))) throw Errors.outOfNetwork(scanned.insurer.name);
      const tariff = await t.actTariff.findUnique({ where: { establishmentId_act: { establishmentId: est, act } } });
      if (!tariff) throw Errors.notFound('Acte');

      const member = await lockMember(t, scanned.id);
      const beneficiary = member.beneficiaries.find((b) => b.id === parsed.beneficiaryId);
      if (!beneficiary) throw Errors.unknownBeneficiary();
      const remaining = remainingCeiling({ annualCeiling: gnf(member.annualCeiling), consumed: gnf(member.consumed) });
      const split = splitShares(tariff.tariff, beneficiary.coverageRateBps, remaining);

      const v = await t.careVoucher.create({
        data: {
          id: newVoucherId(),
          memberId: member.id,
          beneficiaryId: beneficiary.id,
          establishmentId: est,
          act: tariff.act,
          actLabel: tariff.label,
          tariff: tariff.tariff,
          insurerShare: split.insurerShare,
          patientShare: split.patientShare,
          issuedById: user.accountId,
        },
        include: voucherInclude,
      });
      if (split.insurerShare > 0) await t.insuredMember.update({ where: { id: member.id }, data: { consumed: { increment: BigInt(split.insurerShare) } } });
      await audit(t, { actor: user, action: 'voucher.issue', subjectType: 'voucher', subjectId: v.id, after: { act, ...split } });
      return v;
    });
    return voucherView(voucher);
  }

  async function listVouchers(user, q) {
    const day = q.date ? new Date(`${q.date}T00:00:00Z`) : null;
    const rows = await db.careVoucher.findMany({
      where: {
        establishmentId: clinicId(user),
        ...(q.status ? { status: q.status } : {}),
        ...(day ? { issuedAt: { gte: day, lt: new Date(day.getTime() + 86_400_000) } } : {}),
      },
      include: voucherInclude,
      orderBy: { issuedAt: 'desc' },
      take: 200,
    });
    return rows.map(voucherView);
  }

  async function lockVoucher(t, user, id) {
    await t.$queryRaw`SELECT id FROM CareVoucher WHERE id = ${id} FOR UPDATE`;
    const v = await t.careVoucher.findUnique({ where: { id }, include: { ...voucherInclude, member: { select: { insurerId: true } } } });
    if (!v || v.establishmentId !== clinicId(user)) throw Errors.notFound('Bon de soins');
    return v;
  }

  /** Care delivered: the voucher becomes a claim to the insurer. */
  async function useVoucher(user, id) {
    let insurerId = null;
    const v = await tx(db, async (t) => {
      const v = await lockVoucher(t, user, id);
      if (v.status !== 'emis') throw Errors.conflict('voucher_not_open', 'Ce bon n’est plus utilisable.');
      const usedAt = new Date();
      const updated = await t.careVoucher.update({ where: { id }, data: { status: 'utilise', usedAt }, include: voucherInclude });
      const claimId = await createClaimForVoucher(t, v, v.member, { kind: 'bon_de_soins', at: usedAt.toISOString(), by: user.accountId });
      if (claimId) insurerId = v.member.insurerId;
      await audit(t, { actor: user, action: 'voucher.use', subjectType: 'voucher', subjectId: id });
      return updated;
    });
    if (insurerId) await recomputeFraudSignals(db, insurerId).catch((err) => app.log.error({ err }, 'fraud recompute failed'));
    return voucherView(v);
  }

  /** Cancelling releases the reserved ceiling. */
  async function cancelVoucher(user, id) {
    const v = await tx(db, async (t) => {
      const v = await lockVoucher(t, user, id);
      if (v.status !== 'emis') throw Errors.conflict('voucher_not_open', 'Ce bon n’est plus annulable.');
      await lockMember(t, v.memberId);
      if (v.insurerShare > 0) await t.insuredMember.update({ where: { id: v.memberId }, data: { consumed: { decrement: BigInt(v.insurerShare) } } });
      const updated = await t.careVoucher.update({ where: { id }, data: { status: 'annule', cancelledAt: new Date() }, include: voucherInclude });
      await audit(t, { actor: user, action: 'voucher.cancel', subjectType: 'voucher', subjectId: id });
      return updated;
    });
    return voucherView(v);
  }

  // ── Doctors only ───────────────────────────────────────────

  async function listConsultations(user, status) {
    const rows = await db.consultation.findMany({
      where: { OR: [{ clinicId: clinicId(user) }, { clinicId: null }], ...(status ? { status: status } : {}) },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    return rows.map((c) => ({ ...consultationView(c), triageFlags: c.triageFlags, doctorId: c.doctorId }));
  }

  async function ownConsultation(user, id) {
    const c = await db.consultation.findUnique({ where: { id } });
    if (!c || (c.clinicId !== null && c.clinicId !== clinicId(user))) throw Errors.notFound('Téléconsultation');
    return c;
  }

  async function getConsultation(user, id) {
    const c = await ownConsultation(user, id);
    const patient = await db.patient.findUnique({ where: { id: c.patientId }, select: { firstName: true, lastName: true, birthDate: true } });
    return { ...consultationView(c), triageFlags: c.triageFlags, doctorId: c.doctorId, patient };
  }

  async function triage(user, id, body) {
    const c = await ownConsultation(user, id);
    if (c.status === 'cloturee') throw Errors.conflict('consultation_closed', 'Téléconsultation clôturée.');
    const updated = await db.consultation.update({
      where: { id },
      data: { triageFlags: body.flags, priority: body.priority, status: c.status === 'en_attente' ? 'en_cours' : c.status, clinicId: clinicId(user), doctorId: user.accountId },
    });
    await audit(db, { actor: user, action: 'consultation.triage', subjectType: 'consultation', subjectId: id, after: body });
    return consultationView(updated);
  }

  async function createRx(t, user, params) {
    const est = clinicId(user);
    const doctor = await t.account.findUniqueOrThrow({ where: { id: user.accountId }, select: { fullName: true } });
    const issuedAt = new Date();
    if (params.voucherId) {
      const v = await t.careVoucher.findUnique({ where: { id: params.voucherId } });
      if (!v || v.establishmentId !== est || v.beneficiaryId !== params.beneficiaryId) throw Errors.notFound('Bon de soins');
    }
    return t.prescription.create({
      data: {
        id: newId('rx'),
        source: 'electronic',
        prescriberEstablishmentId: est,
        prescriberName: doctor.fullName ?? 'Médecin',
        issuedAt,
        lines: params.lines,
        fingerprint: prescriptionFingerprint({ prescriberId: est, issuedAt, lineIds: params.lines.map((l) => l.catalogueItemId ?? l.name) }),
        voucherId: params.voucherId ?? null,
        patientId: params.patientId,
        beneficiaryId: params.beneficiaryId,
      },
    });
  }

  async function reply(user, id, body) {
    const c = await ownConsultation(user, id);
    if (c.status === 'cloturee') throw Errors.conflict('consultation_closed', 'Téléconsultation clôturée.');
    const updated = await tx(db, async (t) => {
      const rx = body.prescription ? await createRx(t, user, { patientId: c.patientId, beneficiaryId: c.beneficiaryId, lines: body.prescription.lines }) : null;
      const u = await t.consultation.update({
        where: { id },
        data: {
          reply: body.message,
          status: body.close ? 'cloturee' : 'repondue',
          repliedAt: new Date(),
          doctorId: user.accountId,
          clinicId: clinicId(user),
          ...(rx ? { prescriptionId: rx.id } : {}),
        },
      });
      await audit(t, { actor: user, action: 'consultation.reply', subjectType: 'consultation', subjectId: id, after: { prescriptionId: rx?.id ?? null } });
      return u;
    });
    return consultationView(updated);
  }

  /** E-prescription after an in-person visit (member QR) or a teleconsultation. */
  async function createPrescription(user, body) {
    const rx = await tx(db, async (t) => {
      let patientId;
      let beneficiaryId;
      if (body.qr) {
        const { member, parsed } = await verifyQrOrThrow(t, body.qr, { consume: false });
        patientId = member.patientId;
        beneficiaryId = parsed.beneficiaryId;
      } else {
        const c = await t.consultation.findUnique({ where: { id: body.consultationId} });
        if (!c || (c.clinicId !== null && c.clinicId !== clinicId(user))) throw Errors.notFound('Téléconsultation');
        patientId = c.patientId;
        beneficiaryId = c.beneficiaryId;
      }
      if (!patientId) throw Errors.business('patient_without_app', "Cet assuré n'a pas encore de compte patient DÔCTÔLI.");
      const created = await createRx(t, user, { patientId, beneficiaryId, lines: body.lines, voucherId: body.voucherId });
      await audit(t, { actor: user, action: 'prescription.create', subjectType: 'prescription', subjectId: created.id });
      return created;
    });
    return { id: rx.id, source: rx.source, issuedAt: rx.issuedAt.toISOString(), prescriberName: rx.prescriberName, lines: rx.lines, voucherId: rx.voucherId, beneficiaryId: rx.beneficiaryId };
  }

  async function listAttestations(user) {
    const rows = await db.clinicAttestation.findMany({
      where: { clinicId: clinicId(user) },
      include: { order: { select: { id: true, prescription: { select: { prescriberName: true, issuedAt: true, lines: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((a) => ({
      id: a.id,
      orderId: a.orderId,
      status: a.status,
      prescription: a.order.prescription ? { ...a.order.prescription, issuedAt: a.order.prescription.issuedAt.toISOString() } : null,
      createdAt: a.createdAt.toISOString(),
      decidedAt: a.decidedAt?.toISOString() ?? null,
    }));
  }

  async function decideAttestation(user, id, approved) {
    const a = await db.clinicAttestation.findUnique({ where: { id } });
    if (!a || a.clinicId !== clinicId(user)) throw Errors.notFound('Attestation');
    const res = await db.clinicAttestation.updateMany({
      where: { id, status: 'demandee' },
      data: { status: approved ? 'accordee' : 'refusee', decidedById: user.accountId, decidedAt: new Date() },
    });
    if (res.count !== 1) throw Errors.conflict('already_decided', 'Cette attestation a déjà été traitée.');
    await audit(db, { actor: user, action: 'attestation.decide', subjectType: 'attestation', subjectId: id, after: { approved } });
    return { id, status: approved ? 'accordee' : 'refusee' };
  }

  return {
    verifyMemberQr,
    listActs,
    upsertAct,
    issueCareVoucher,
    listVouchers,
    useVoucher,
    cancelVoucher,
    listConsultations,
    getConsultation,
    triage,
    reply,
    createPrescription,
    listAttestations,
    decideAttestation,
  };
}
