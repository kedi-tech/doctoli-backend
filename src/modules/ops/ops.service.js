import { Errors } from '../../lib/errors.js';
import { tx } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { canCancelPaidOrder, canRefund, AGENT_REFUND_CAP_GNF } from '../../domain/permissions.js';
import { ORDER_STATUSES } from '../../domain/order.js';
import { orderInclude } from '../../views/includes.js';
import { toOpsOrderView } from '../../views/order.views.js';
import { env } from '../../config/env.js';
import { isInNetwork } from '../../services/member-qr.js';
import { lockOrder, transitionOrder, issueReceptionToken } from '../../services/order-core.js';

export function createOpsService(app) {
  const db = app.db;
  const role = (u) => u.role;

  async function refundsOf(orderIds) {
    return db.refund.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true, amount: true, createdAt: true } });
  }

  async function view(orderId) {
    const o = await db.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!o) throw Errors.notFound('Commande');
    return toOpsOrderView(o, await refundsOf([o.id]));
  }

  async function listOrders(q) {
    const status = q.status && ORDER_STATUSES.includes(q.status) ? (q.status) : undefined;
    const where = {
      ...(status ? { status } : {}),
      ...(q.query ? { id: { contains: q.query.toUpperCase() } } : {}),
      ...(q.pharmacyId ? { pharmacyId: q.pharmacyId } : {}),
    };
    const [rows, total] = await Promise.all([
      db.order.findMany({ where, include: orderInclude, orderBy: { createdAt: 'desc' }, take: q.limit, skip: q.offset }),
      db.order.count({ where }),
    ]);
    const refunds = await refundsOf(rows.map((r) => r.id));
    return { total, items: rows.map((o) => toOpsOrderView(o, refunds.filter((r) => r.orderId === o.id))) };
  }

  async function relaunchPharmacy(user, orderId) {
    await tx(db, async (t) => {
      const o = await lockOrder(t, orderId);
      if (o.status !== 'EN_ATTENTE' && o.status !== 'EN_ATTENTE_ACCORD') throw Errors.invalidTransition();
      await t.order.update({ where: { id: orderId }, data: { lastRelaunchAt: new Date() } });
      await audit(t, { actor: user, action: 'ops.relaunch_pharmacy', subjectType: 'order', subjectId: orderId });
    });
    return view(orderId);
  }

  async function reassignPharmacy(user, orderId, pharmacyId) {
    await tx(db, async (t) => {
      const o = await lockOrder(t, orderId);
      if (o.status !== 'EN_ATTENTE' || o.quoteStatus === 'envoye' || o.quoteStatus === 'accepte') throw Errors.invalidTransition();
      if (o.pharmacyId === pharmacyId) throw Errors.business('same_pharmacy', 'La commande est déjà dans cette pharmacie.');
      const p = await t.establishment.findUnique({ where: { id: pharmacyId } });
      if (!p || p.kind !== 'pharmacie' || p.status !== 'actif') throw Errors.notFound('Pharmacie');
      if (o.member && !(await isInNetwork(t, o.member.insurerId, pharmacyId))) throw Errors.outOfNetwork(o.member.insurer.name);
      if (o.kind === 'ORDONNANCE') {
        await t.quoteLine.deleteMany({ where: { orderId } });
        await t.order.update({ where: { id: orderId }, data: { quoteStatus: 'aucun', totalAmount: 0, insurerShare: 0, patientShare: 0 } });
      }
      await t.order.update({ where: { id: orderId }, data: { pharmacyId } });
      await t.prescriptionFingerprint.updateMany({ where: { orderId }, data: { pharmacyId } });
      await audit(t, { actor: user, action: 'ops.reassign_pharmacy', subjectType: 'order', subjectId: orderId, before: { pharmacyId: o.pharmacyId }, after: { pharmacyId } });
    });
    return view(orderId);
  }

  /** Manual dispatch (before pickup): replaces any open offer by a direct assignment. */
  async function assignCourier(user, orderId, courierId) {
    await tx(db, async (t) => {
      const o = await lockOrder(t, orderId);
      if (o.fulfilment !== 'livraison' || o.status !== 'PREPARE') throw Errors.invalidTransition();
      const courier = await t.courier.findUnique({ where: { id: courierId }, include: { account: { select: { active: true } } } });
      if (!courier || !courier.account.active) throw Errors.notFound('Coursier');
      await t.courierOffer.updateMany({ where: { orderId, status: { in: ['ouverte', 'acceptee'] } }, data: { status: 'annulee' } });
      await t.courierOffer.create({
        data: { orderId, zone: o.pharmacy.commune, distanceMetres: 0, fee: env.COURIER_FEE_GNF, status: 'acceptee', acceptedById: courierId, acceptedAt: new Date(), expiresAt: new Date() },
      });
      await t.order.update({ where: { id: orderId }, data: { courierId, pharmacistHandoverAt: null, pharmacistHandoverBy: null } });
      await audit(t, { actor: user, action: 'ops.assign_courier', subjectType: 'order', subjectId: orderId, before: { courierId: o.courierId }, after: { courierId } });
    });
    return view(orderId);
  }

  /** After a failed delivery: send the courier again, or return the order to the pharmacy. */
  async function relaunchDelivery(user, orderId) {
    await tx(db, async (t) => {
      const o = await lockOrder(t, orderId);
      await transitionOrder(t, o, 'EN_COURS_DE_LIVRAISON', user, 'Nouvelle tentative de livraison');
      await issueReceptionToken(t, orderId);
      await audit(t, { actor: user, action: 'ops.relaunch_delivery', subjectType: 'order', subjectId: orderId });
    });
    return view(orderId);
  }

  async function returnOrder(user, orderId, reason) {
    await tx(db, async (t) => {
      const o = await lockOrder(t, orderId);
      await transitionOrder(t, o, 'RETOURNEE', user, reason);
      await audit(t, { actor: user, action: 'ops.return', subjectType: 'order', subjectId: orderId, after: { reason } });
    });
    return view(orderId);
  }

  /** Agents refund up to 500 000 GNF inclusive; above needs a supervisor. Never more than what the patient paid. */
  async function refund(user, orderId, amount, reason) {
    if (!canRefund(role(user), amount)) {
      throw Errors.supervisorOnly(`Remboursement supérieur à ${AGENT_REFUND_CAP_GNF.toLocaleString('fr-FR')} GNF : validation du superviseur requise.`);
    }
    await tx(db, async (t) => {
      const o = await lockOrder(t, orderId);
      if (o.paymentStatus !== 'confirme' && o.paymentStatus !== 'encaisse') throw Errors.business('not_paid', 'Cette commande n’a pas été payée.');
      const already = await t.refund.aggregate({ where: { orderId }, _sum: { amount: true } });
      const refundable = o.patientShare - (already._sum.amount ?? 0);
      if (amount > refundable) throw Errors.business('refund_exceeds_paid', `Montant remboursable maximum : ${refundable} GNF.`);
      const r = await t.refund.create({ data: { orderId, amount, reason, requestedById: user.accountId, role: user.role } });
      await audit(t, { actor: user, action: 'ops.refund', subjectType: 'order', subjectId: orderId, after: { refundId: r.id, amount, reason } });
    });
    return view(orderId);
  }

  async function cancel(user, orderId, reason) {
    await tx(db, async (t) => {
      const o = await lockOrder(t, orderId);
      const paid = o.paymentStatus === 'confirme' || o.paymentStatus === 'encaisse';
      if (paid && !canCancelPaidOrder(role(user))) throw Errors.supervisorOnly('Seul un superviseur peut annuler une commande payée.');
      await transitionOrder(t, o, 'ANNULEE_PATIENT', user, `Annulée par l’exploitation : ${reason}`, { cancelReason: reason });
      await audit(t, { actor: user, action: 'ops.cancel', subjectType: 'order', subjectId: orderId, before: { status: o.status }, after: { reason } });
    });
    return view(orderId);
  }

  async function listDeliveries() {
    const rows = await db.order.findMany({
      where: { fulfilment: 'livraison', status: { in: ['PREPARE', 'EN_COURS_DE_LIVRAISON', 'LIVRAISON_ECHOUEE'] } },
      include: { ...orderInclude, offers: { where: { status: 'ouverte' }, select: { id: true, expiresAt: true } } },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((o) => ({ ...toOpsOrderView(o), openOffer: o.offers[0] ? { id: o.offers[0].id, expiresAt: o.offers[0].expiresAt.toISOString() } : null }));
  }

  async function listCouriers() {
    const rows = await db.courier.findMany({ include: { account: { select: { active: true, phone: true, createdAt: true } }, _count: { select: { orders: { where: { status: 'EN_COURS_DE_LIVRAISON' } } } } } });
    return rows.map((c) => ({
      id: c.id,
      fullName: c.fullName,
      online: c.online,
      active: c.account.active,
      activeDeliveries: c._count.orders,
      status: c.status,
      phone: c.account.phone,
      registeredAt: c.account.createdAt.toISOString(),
    }));
  }

  /** Self-registered couriers: a supervisor approves or refuses them before they may go online. */
  async function reviewCourier(user, courierId, decision) {
    if (role(user) !== 'SUPERVISEUR') throw Errors.supervisorOnly('Seul un superviseur peut valider un coursier.');
    const status = decision === 'approve' ? 'approuve' : 'refuse';
    const before = await db.courier.findUnique({ where: { id: courierId }, select: { status: true } });
    if (!before) throw Errors.notFound('Coursier');
    await tx(db, async (t) => {
      await t.courier.update({ where: { id: courierId }, data: { status, ...(status === 'refuse' ? { online: false } : {}) } });
      await audit(t, { actor: user, action: `ops.courier_${decision}`, subjectType: 'courier', subjectId: courierId, before: { status: before.status }, after: { status } });
    });
    return { id: courierId, status };
  }

  async function listIncidents(status) {
    const rows = await db.incident.findMany({ where: status ? { status } : {}, orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((i) => ({ ...i, createdAt: i.createdAt.toISOString(), resolvedAt: i.resolvedAt?.toISOString() ?? null }));
  }

  async function createIncident(user, body) {
    if (body.orderId && !(await db.order.findUnique({ where: { id: body.orderId }, select: { id: true } }))) throw Errors.notFound('Commande');
    const i = await db.incident.create({ data: { orderId: body.orderId ?? null, kind: body.kind, description: body.description, createdById: user.accountId } });
    await audit(db, { actor: user, action: 'incident.create', subjectType: 'incident', subjectId: i.id, after: body });
    return { ...i, createdAt: i.createdAt.toISOString(), resolvedAt: null };
  }

  async function resolveIncident(user, id, resolution) {
    const res = await db.incident.updateMany({ where: { id, status: 'ouvert' }, data: { status: 'resolu', resolution, resolvedById: user.accountId, resolvedAt: new Date() } });
    if (res.count !== 1) throw Errors.notFound('Incident ouvert');
    await audit(db, { actor: user, action: 'incident.resolve', subjectType: 'incident', subjectId: id, after: { resolution } });
    return { id, status: 'resolu' };
  }

  async function listRefunds() {
    const rows = await db.refund.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  return {
    listOrders,
    getOrder: view,
    relaunchPharmacy,
    reassignPharmacy,
    assignCourier,
    relaunchDelivery,
    returnOrder,
    refund,
    cancel,
    listDeliveries,
    listCouriers,
    reviewCourier,
    listIncidents,
    createIncident,
    resolveIncident,
    listRefunds,
  };
}
