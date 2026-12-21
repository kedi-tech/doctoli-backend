/**
 * Patient account deletion (required by the App Store and Google Play).
 *
 * Erased: sign-in data, profile, consents, consultations, card photos, delivery
 * addresses and unused prescriptions. Kept, with nothing that names the patient:
 * finished orders and their amounts, which the pharmacy and the insurer need for
 * their accounts. Rights held by the insurer stay in the insurer's roster but are
 * no longer linked to any DÔCTÔLI account.
 */
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { TERMINAL_STATUSES } from '../domain/order.js';
import { audit } from '../lib/audit.js';
import { randomToken } from '../lib/crypto.js';
import { Errors } from '../lib/errors.js';
import { tx } from '../lib/prisma.js';

/** Real numbers are 9 digits, so this can never be one. It frees the number for a new sign-up. */
const DELETED_PREFIX = 'x';
const deletedPhone = () => `${DELETED_PREFIX}${randomBytes(4).toString('hex')}`;

/** Claims the insurer may still have to check against the prescription photo. */
const OPEN_CLAIMS = ['a_soumettre', 'soumise', 'validee'];
/** An app-made member and its enrolment are created in the same transaction. */
const SAME_TRANSACTION_MS = 5_000;

export async function deletePatientAccount(db, user) {
  return tx(db, async (t) => {
    const patientId = user.patientId;
    // Locks out a new order (its foreign key needs this row) until we are done.
    await t.$queryRaw`SELECT id FROM Patient WHERE id = ${patientId} FOR UPDATE`;
    const patient = await t.patient.findUnique({ where: { id: patientId }, include: { account: true } });
    if (!patient || patient.accountId !== user.accountId) throw Errors.unauthenticated();

    const orders = await t.order.findMany({ where: { patientId }, select: { id: true, status: true, prescriptionId: true } });
    if (orders.some((o) => !TERMINAL_STATUSES.includes(o.status))) {
      throw Errors.conflict('orders_in_progress', 'Vous avez une commande en cours. Attendez sa livraison ou annulez-la avant de supprimer votre compte.');
    }
    const orderIds = orders.map((o) => o.id);

    await releaseMember(t, patientId);
    await erasePrescriptionsAndFiles(t, user.accountId, patientId, orders);

    const consultations = await t.consultation.findMany({ where: { patientId }, select: { id: true } });
    await t.auditEntry.updateMany({
      where: { subjectType: 'consultation', subjectId: { in: consultations.map((c) => c.id) } },
      data: { before: Prisma.DbNull, after: Prisma.DbNull },
    });
    await t.consultation.deleteMany({ where: { patientId } });
    await t.consent.deleteMany({ where: { patientId } });

    // Home address, every position recorded at the patient's door, and the beneficiary,
    // whose name the pharmacy sees on the order (the claim keeps its own link for the insurer).
    await t.order.updateMany({ where: { id: { in: orderIds } }, data: { beneficiaryId: null, deliveryAddress: Prisma.DbNull, deliveryProof: Prisma.DbNull, retraitCode: null } });
    await t.checkpointScan.updateMany({ where: { orderId: { in: orderIds }, checkpoint: 'reception' }, data: { lat: null, lng: null } });
    await t.receptionToken.deleteMany({ where: { orderId: { in: orderIds } } });
    await t.auditEntry.updateMany({ where: { subjectType: 'order', subjectId: { in: orderIds }, action: 'courier.arrival' }, data: { after: Prisma.DbNull } });

    await t.session.deleteMany({ where: { accountId: user.accountId } });
    await t.idempotencyKey.deleteMany({ where: { accountId: user.accountId } });
    await t.otpChallenge.deleteMany({ where: { phone: patient.account.phone, app: 'patient' } });

    if (orderIds.length === 0) {
      await t.patient.delete({ where: { id: patientId } });
      await t.account.delete({ where: { id: user.accountId } });
    } else {
      await t.patient.update({ where: { id: patientId }, data: { firstName: null, lastName: null, birthDate: null, commune: null } });
      await t.account.update({ where: { id: user.accountId }, data: { phone: deletedPhone(), fullName: null, active: false } });
    }
    await audit(t, { actor: user, action: 'patient.account_delete', subjectType: 'patient', subjectId: patientId, after: { ordersKept: orderIds.length } });
    return { deleted: true };
  });
}

/** Unlinks the insurance card; a request this patient made and nobody used is removed. */
async function releaseMember(t, patientId) {
  const member = await t.insuredMember.findUnique({
    where: { patientId },
    include: {
      enrolments: { orderBy: { createdAt: 'asc' }, take: 1, select: { createdAt: true } },
      _count: { select: { orders: true, claims: true, vouchers: true } },
    },
  });
  if (!member) return;
  const first = member.enrolments[0];
  // Otherwise the insurer imported it: it is the insurer's record, not ours to delete.
  const madeInApp = first && Math.abs(first.createdAt - member.createdAt) < SAME_TRANSACTION_MS;
  const unused = member._count.orders + member._count.claims + member._count.vouchers === 0;
  if (madeInApp && unused && member.status !== 'verifie' && member.status !== 'expire') {
    await t.insuredMember.delete({ where: { id: member.id } });
    return;
  }
  // A new key also kills any member QR still shown on the phone.
  await t.insuredMember.update({ where: { id: member.id }, data: { patientId: null, qrKey: randomToken(32) } });
}

async function erasePrescriptionsAndFiles(t, accountId, patientId, orders) {
  const ordered = orders.map((o) => o.prescriptionId).filter(Boolean);
  await t.prescription.deleteMany({ where: { patientId, id: { notIn: ordered } } });
  await t.prescription.updateMany({ where: { id: { in: ordered } }, data: { patientId: null, beneficiaryId: null } });

  // The photo behind an undecided or unpaid claim waits for the insurer (see purgeClaimedImages).
  const open = await t.claim.findMany({ where: { orderId: { in: orders.map((o) => o.id) }, status: { in: OPEN_CLAIMS } }, select: { orderId: true } });
  const openOrders = new Set(open.map((c) => c.orderId));
  const waiting = orders.filter((o) => openOrders.has(o.id) && o.prescriptionId).map((o) => o.prescriptionId);
  const kept = await t.prescription.findMany({ where: { id: { in: waiting }, imageFileId: { not: null } }, select: { imageFileId: true } });

  const files = await t.storedFile.findMany({
    where: { ownerAccountId: accountId, id: { notIn: kept.map((p) => p.imageFileId) } },
    select: { id: true },
  });
  await eraseFiles(t, files.map((f) => f.id));
}

async function eraseFiles(t, ids) {
  if (ids.length === 0) return;
  await t.prescription.updateMany({ where: { imageFileId: { in: ids } }, data: { imageFileId: null } });
  await t.enrolment.updateMany({ where: { cardFrontFileId: { in: ids } }, data: { cardFrontFileId: null } });
  await t.enrolment.updateMany({ where: { cardBackFileId: { in: ids } }, data: { cardBackFileId: null } });
  await t.storedFile.deleteMany({ where: { id: { in: ids } } });
}

/** Background job: erases the photos kept above once their claim is paid or rejected. */
export async function purgeClaimedImages(db) {
  const orders = await db.order.findMany({
    where: { patient: { account: { active: false, phone: { startsWith: DELETED_PREFIX } } }, prescription: { imageFileId: { not: null } } },
    select: { id: true, prescription: { select: { imageFileId: true } } },
    take: 200,
  });
  if (orders.length === 0) return 0;
  const open = await db.claim.findMany({ where: { orderId: { in: orders.map((o) => o.id) }, status: { in: OPEN_CLAIMS } }, select: { orderId: true } });
  const openOrders = new Set(open.map((c) => c.orderId));
  const ids = orders.filter((o) => !openOrders.has(o.id)).map((o) => o.prescription.imageFileId);
  await tx(db, (t) => eraseFiles(t, ids));
  return ids.length;
}
