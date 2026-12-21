import { Errors } from '../../lib/errors.js';
import { gnf, tx } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { newId } from '../../lib/ids.js';
import { randomDigits } from '../../lib/crypto.js';
import { storeEncryptedFile } from '../../lib/files.js';
import { normalizeGuineanPhone, maskPhone } from '../../domain/session-policy.js';
import { isSameMedicine, isSimilarMedicine } from '../../domain/medicine.js';
import { toMedicineProposalView } from '../../views/medicine.views.js';
import { isRoleOfApp } from '../../domain/roles.js';
import {
  canAssignRole,
  canChangeCommission,
  canChangeEstablishmentStatus,
  canWriteGovernance,
  missingDocuments,
  settlementCommission,
  wouldRemoveLastOwner,
  MAX_COMMISSION_BPS,
  REQUIRED_DOCUMENTS } from '../../domain/permissions.js';

const ESTABLISHMENT_PREFIX = { pharmacie: 'pha', clinique: 'cli', hopital: 'hop' };

export function createGovernanceService(app) {
  const db = app.db;
  const role = (u) => u.role;

  function requireWrite(user) {
    if (!canWriteGovernance(role(user))) throw Errors.forbidden('Lecture seule : action réservée aux administrateurs.');
  }

  // ── Dashboard: aggregates only, never an order or a patient ─────

  async function dashboard(period) {
    const p = period ?? new Date().toISOString().slice(0, 7);
    const [y, m] = p.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, 1));
    const end = new Date(Date.UTC(y, m, 1));
    const [byStatus, delivered, establishments, accounts, claims, vouchers] = await Promise.all([
      db.order.groupBy({ by: ['status'], where: { createdAt: { gte: start, lt: end } }, _count: { _all: true } }),
      db.order.aggregate({ where: { status: 'LIVRE', deliveredAt: { gte: start, lt: end } }, _sum: { totalAmount: true, insurerShare: true, patientShare: true }, _count: { _all: true } }),
      db.establishment.groupBy({ by: ['kind', 'status'], _count: { _all: true } }),
      db.account.groupBy({ by: ['app'], where: { active: true }, _count: { _all: true } }),
      db.claim.groupBy({ by: ['status'], where: { createdAt: { gte: start, lt: end } }, _count: { _all: true }, _sum: { claimedAmount: true } }),
      db.careVoucher.aggregate({ where: { issuedAt: { gte: start, lt: end }, status: { not: 'annule' } }, _count: { _all: true }, _sum: { tariff: true } }),
    ]);
    return {
      period: p,
      ordersByStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      delivered: { count: delivered._count._all, volume: delivered._sum.totalAmount ?? 0, insurerShare: delivered._sum.insurerShare ?? 0, patientShare: delivered._sum.patientShare ?? 0 },
      establishments: establishments.map((e) => ({ kind: e.kind, status: e.status, count: e._count._all })),
      activeAccountsByApp: Object.fromEntries(accounts.map((a) => [a.app, a._count._all])),
      claimsByStatus: claims.map((c) => ({ status: c.status, count: c._count._all, amount: c._sum.claimedAmount ?? 0 })),
      vouchers: { count: vouchers._count._all, volume: vouchers._sum.tariff ?? 0 },
    };
  }

  // ── Establishments ────────────────────────────────────────

  const establishmentView = (e) => ({
    id: e.id,
    kind: e.kind,
    name: e.name,
    commune: e.commune,
    address: e.address,
    location: { lat: e.lat, lng: e.lng },
    phone: e.phone,
    specialties: e.specialties,
    weeklyHours: e.weeklyHours,
    status: e.status,
    commissionBps: e.commissionBps,
    requiredDocuments: REQUIRED_DOCUMENTS[e.kind],
    missingDocuments: missingDocuments(e.kind, e.documents.filter((d) => d.status === 'verifie').map((d) => d.type)),
    documents: e.documents.map((d) => ({ id: d.id, type: d.type, status: d.status, hasFile: d.fileId !== null, verifiedAt: d.verifiedAt?.toISOString() ?? null, createdAt: d.createdAt.toISOString() })),
    createdAt: e.createdAt.toISOString(),
  });

  async function listEstablishments(q) {
    const rows = await db.establishment.findMany({ where: { ...(q.kind ? { kind: q.kind } : {}), ...(q.status ? { status: q.status } : {}) }, include: { documents: true }, orderBy: { name: 'asc' } });
    return rows.map(establishmentView);
  }

  async function getEstablishment(id) {
    const e = await db.establishment.findUnique({ where: { id }, include: { documents: true } });
    if (!e) throw Errors.notFound('Établissement');
    return establishmentView(e);
  }

  async function createEstablishment(user, body) {
    requireWrite(user);
    const e = await db.establishment.create({
      data: { id: newId(ESTABLISHMENT_PREFIX[body.kind]), ...body, status: 'en_attente' },
      include: { documents: true },
    });
    await audit(db, { actor: user, action: 'establishment.create', subjectType: 'establishment', subjectId: e.id, after: body });
    return establishmentView(e);
  }

  async function addDocument(user, id, type, file) {
    requireWrite(user);
    const e = await db.establishment.findUnique({ where: { id } });
    if (!e) throw Errors.notFound('Établissement');
    const fileId = file ? await storeEncryptedFile(db, file, 'document', user.accountId) : null;
    const d = await db.establishmentDocument.create({ data: { establishmentId: id, type, fileId } });
    await audit(db, { actor: user, action: 'document.add', subjectType: 'establishment', subjectId: id, after: { documentId: d.id, type } });
    return getEstablishment(id);
  }

  async function decideDocument(user, id, docId, approved) {
    requireWrite(user);
    const d = await db.establishmentDocument.findUnique({ where: { id: docId } });
    if (!d || d.establishmentId !== id) throw Errors.notFound('Document');
    await db.establishmentDocument.update({ where: { id: docId }, data: { status: approved ? 'verifie' : 'rejete', verifiedById: user.accountId, verifiedAt: new Date() } });
    await audit(db, { actor: user, action: 'document.decide', subjectType: 'establishment', subjectId: id, after: { documentId: docId, approved } });
    return getEstablishment(id);
  }

  /** Lifecycle: refuse and resilie are terminal; activation needs every required document verified. */
  async function setStatus(user, id, status, reason) {
    requireWrite(user);
    const e = await db.establishment.findUnique({ where: { id }, include: { documents: true } });
    if (!e) throw Errors.notFound('Établissement');
    if (!canChangeEstablishmentStatus(e.status, status)) throw Errors.business('invalid_status_change', 'Changement de statut impossible depuis l’état actuel.');
    if (status === 'actif') {
      const missing = missingDocuments(e.kind, e.documents.filter((d) => d.status === 'verifie').map((d) => d.type));
      if (missing.length) throw Errors.business('documents_missing', 'Activation impossible : documents obligatoires non vérifiés.', { missing });
    }
    await db.establishment.update({ where: { id }, data: { status, ...(status !== 'actif' ? { counterStatus: 'fermee' } : {}) } });
    await audit(db, { actor: user, action: 'establishment.status', subjectType: 'establishment', subjectId: id, before: { status: e.status }, after: { status, reason } });
    return getEstablishment(id);
  }

  /** Owner only: default 1 200 bps, ceiling 2 500 bps. */
  async function setCommission(user, id, bps) {
    if (!canChangeCommission(role(user))) throw Errors.forbidden('Seul un propriétaire peut modifier la commission.');
    if (bps > MAX_COMMISSION_BPS) throw Errors.business('commission_too_high', 'Commission maximale : 25 %.');
    const e = await db.establishment.findUnique({ where: { id } });
    if (!e) throw Errors.notFound('Établissement');
    await db.establishment.update({ where: { id }, data: { commissionBps: bps } });
    await audit(db, { actor: user, action: 'commission.change', subjectType: 'establishment', subjectId: id, before: { commissionBps: e.commissionBps }, after: { commissionBps: bps } });
    return getEstablishment(id);
  }

  // ── Accounts & roles ──────────────────────────────────────

  const accountView = (a) => ({
    id: a.id,
    phone: maskPhone(a.phone),
    app: a.app,
    role: a.role,
    fullName: a.fullName,
    establishmentId: a.establishmentId,
    insurerId: a.insurerId,
    active: a.active,
    createdAt: a.createdAt.toISOString(),
  });

  // ── Medicine catalogue ────────────────────────────────────

  async function proposalViews(rows) {
    const [items, authors] = await Promise.all([
      db.catalogueItem.findMany({ select: { name: true, form: true } }),
      db.account.findMany({ where: { id: { in: rows.map((p) => p.proposedById) } }, select: { id: true, fullName: true } }),
    ]);
    return rows.map((p) => ({
      ...toMedicineProposalView(p),
      pharmacy: p.pharmacy,
      proposedBy: authors.find((a) => a.id === p.proposedById)?.fullName ?? null,
      similar: items.filter((i) => isSimilarMedicine(i, p)).slice(0, 5).map((i) => (i.form ? `${i.name} (${i.form})` : i.name)),
    }));
  }

  const proposalInclude = { pharmacy: { select: { id: true, name: true } } };

  async function listProposals(status) {
    const rows = await db.medicineProposal.findMany({ where: status ? { status } : {}, include: proposalInclude, orderBy: { createdAt: 'desc' }, take: 200 });
    return proposalViews(rows);
  }

  /**
   * Approval adds the medicine to the shared catalogue and to the shelf of the
   * pharmacy that asked. If it was added in the meantime, the existing one is used.
   */
  async function decideProposal(user, id, body) {
    requireWrite(user);
    await tx(db, async (t) => {
      const p = await t.medicineProposal.findUnique({ where: { id } });
      if (!p) throw Errors.notFound('Proposition');
      const decision = { decidedById: user.accountId, decidedAt: new Date() };
      const claimed = await t.medicineProposal.updateMany({
        where: { id, status: 'en_attente' },
        data: body.approved ? { ...decision, status: 'approuve' } : { ...decision, status: 'refuse', reason: body.reason },
      });
      if (claimed.count !== 1) throw Errors.conflict('already_decided', 'Cette proposition a déjà été traitée.');
      if (body.approved) {
        const { name, form, dispensingClass } = body;
        const items = await t.catalogueItem.findMany();
        const item = items.find((i) => isSameMedicine(i, body)) ?? (await t.catalogueItem.create({ data: { id: newId('med'), name, form, dispensingClass } }));
        await t.pharmacyStock.upsert({
          where: { pharmacyId_catalogueItemId: { pharmacyId: p.pharmacyId, catalogueItemId: item.id } },
          create: { pharmacyId: p.pharmacyId, catalogueItemId: item.id, unitPrice: p.unitPrice, quantity: p.quantity, inStock: p.quantity > 0 },
          update: {},
        });
        await t.medicineProposal.update({ where: { id }, data: { name: item.name, form: item.form ?? form, dispensingClass: item.dispensingClass, catalogueItemId: item.id } });
      }
      await audit(t, {
        actor: user,
        action: body.approved ? 'medicine.approve' : 'medicine.refuse',
        subjectType: 'medicine_proposal',
        subjectId: id,
        before: { name: p.name, form: p.form, dispensingClass: p.dispensingClass },
        after: body,
      });
    });
    const [view] = await proposalViews([await db.medicineProposal.findUniqueOrThrow({ where: { id }, include: proposalInclude })]);
    return view;
  }

  async function listAccounts(q) {
    const rows = await db.account.findMany({
      where: { app: q.app ? q.app : { not: 'patient' }, ...(q.active !== undefined ? { active: q.active } : {}) },
      orderBy: [{ app: 'asc' }, { fullName: 'asc' }],
      take: 500,
    });
    return rows.map(accountView);
  }

  async function activeOwners() {
    return db.account.count({ where: { app: 'governance', role: 'owner', active: true } });
  }

  async function createAccount(user, body) {
    requireWrite(user);
    const phone = normalizeGuineanPhone(body.phone);
    if (!phone) throw Errors.invalidPhone();
    if (!isRoleOfApp(body.app, body.role)) throw Errors.validation([{ path: '/role', message: 'Rôle inconnu pour cette application.' }]);
    if (body.app === 'governance' && !canAssignRole(role(user), body.role)) throw Errors.forbidden('Un administrateur ne peut pas nommer un propriétaire.');

    let establishmentId = null;
    let insurerId = null;
    if (body.app === 'pharmacy' || body.app === 'clinic') {
      const e = body.establishmentId ? await db.establishment.findUnique({ where: { id: body.establishmentId } }) : null;
      const kindOk = e && (body.app === 'pharmacy' ? e.kind === 'pharmacie' : e.kind !== 'pharmacie');
      if (!kindOk) throw Errors.validation([{ path: '/establishmentId', message: 'Établissement requis et compatible avec l’application.' }]);
      establishmentId = e.id;
    }
    if (body.app === 'insurer') {
      if (!body.insurerId || !(await db.insurer.findUnique({ where: { id: body.insurerId } }))) throw Errors.validation([{ path: '/insurerId', message: 'Assureur requis.' }]);
      insurerId = body.insurerId;
    }

    const account = await tx(db, async (t) => {
      const a = await t.account.create({ data: { phone, app: body.app, role: body.role, fullName: body.fullName, establishmentId, insurerId } });
      if (body.app === 'courier') {
        await t.courier.create({ data: { id: newId('cou'), accountId: a.id, fullName: body.fullName, badgeCode: `C${randomDigits(7)}` } });
      }
      await audit(t, { actor: user, action: 'account.create', subjectType: 'account', subjectId: a.id, after: { app: body.app, role: body.role, establishmentId, insurerId } });
      return a;
    });
    return accountView(account);
  }

  async function updateAccount(user, id, body) {
    requireWrite(user);
    const a = await db.account.findUnique({ where: { id } });
    if (!a || a.app === 'patient') throw Errors.notFound('Compte');
    if (body.role && !isRoleOfApp(a.app, body.role)) throw Errors.validation([{ path: '/role', message: 'Rôle inconnu pour cette application.' }]);
    if (a.app === 'governance') {
      const actor = role(user);
      if (a.role === 'owner' && actor !== 'owner') throw Errors.forbidden('Seul un propriétaire peut modifier un propriétaire.');
      if (body.role && !canAssignRole(actor, body.role)) throw Errors.forbidden('Un administrateur ne peut pas nommer un propriétaire.');
      const removesOwnership = (body.role !== undefined && body.role !== 'owner') || body.active === false;
      if (wouldRemoveLastOwner(await activeOwners(), a.role === 'owner' && a.active, removesOwnership)) {
        throw Errors.business('last_owner', 'Le dernier propriétaire ne peut pas être retiré.');
      }
    }
    const updated = await db.account.update({
      where: { id },
      data: { ...(body.role ? { role: body.role } : {}), ...(body.active !== undefined ? { active: body.active } : {}), ...(body.fullName ? { fullName: body.fullName } : {}) },
    });
    if (body.active === false || (body.role && body.role !== a.role)) {
      // Role change or deactivation: open sessions must re-authenticate.
      await db.session.updateMany({ where: { accountId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'account_changed' } });
    }
    await audit(db, { actor: user, action: 'account.update', subjectType: 'account', subjectId: id, before: { role: a.role, active: a.active }, after: body });
    return accountView(updated);
  }

  // ── Settlements ───────────────────────────────────────────

  async function listSettlements(period) {
    const rows = await db.settlement.findMany({ where: period ? { period } : {}, orderBy: [{ period: 'desc' }, { establishmentId: 'asc' }], take: 500 });
    const names = await db.establishment.findMany({ where: { id: { in: rows.map((r) => r.establishmentId) } }, select: { id: true, name: true, kind: true } });
    return rows.map((s) => ({
      id: s.id,
      establishment: names.find((n) => n.id === s.establishmentId) ?? null,
      period: s.period,
      volume: gnf(s.volume),
      commissionBps: s.commissionBps,
      commission: gnf(s.commission),
      net: gnf(s.net),
      status: s.status,
      paidAt: s.paidAt?.toISOString() ?? null,
    }));
  }

  /** Monthly settlement: delivered order volume (pharmacies) and used vouchers clinics. Commission rounded down. */
  async function runSettlements(user, period) {
    requireWrite(user);
    const [y, m] = period.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, 1));
    const end = new Date(Date.UTC(y, m, 1));
    if (end > new Date()) throw Errors.business('period_not_closed', 'La période n’est pas encore terminée.');
    const [orders, vouchers, establishments] = await Promise.all([
      db.order.groupBy({ by: ['pharmacyId'], where: { status: 'LIVRE', deliveredAt: { gte: start, lt: end } }, _sum: { totalAmount: true } }),
      db.careVoucher.groupBy({ by: ['establishmentId'], where: { status: 'utilise', usedAt: { gte: start, lt: end } }, _sum: { tariff: true } }),
      db.establishment.findMany({ select: { id: true, commissionBps: true } }),
    ]);
    const volumes = new Map();
    for (const o of orders) volumes.set(o.pharmacyId, (volumes.get(o.pharmacyId) ?? 0) + (o._sum.totalAmount ?? 0));
    for (const v of vouchers) volumes.set(v.establishmentId, (volumes.get(v.establishmentId) ?? 0) + (v._sum.tariff ?? 0));
    let count = 0;
    for (const [establishmentId, volume] of volumes) {
      const est = establishments.find((e) => e.id === establishmentId);
      if (!est || volume <= 0) continue;
      const commission = settlementCommission(volume, est.commissionBps);
      const existing = await db.settlement.findUnique({ where: { establishmentId_period: { establishmentId, period } } });
      if (existing?.status === 'paye') continue;
      await db.settlement.upsert({
        where: { establishmentId_period: { establishmentId, period } },
        create: { establishmentId, period, volume: BigInt(volume), commissionBps: est.commissionBps, commission: BigInt(commission), net: BigInt(volume - commission) },
        update: { volume: BigInt(volume), commissionBps: est.commissionBps, commission: BigInt(commission), net: BigInt(volume - commission) },
      });
      count++;
    }
    await audit(db, { actor: user, action: 'settlement.run', subjectType: 'settlement', subjectId: period, after: { establishments: count } });
    return { period, settlements: count, items: await listSettlements(period) };
  }

  async function markSettlementPaid(user, id) {
    requireWrite(user);
    const res = await db.settlement.updateMany({ where: { id, status: 'calcule' }, data: { status: 'paye', paidAt: new Date() } });
    if (res.count !== 1) throw Errors.conflict('already_paid', 'Règlement introuvable ou déjà payé.');
    await audit(db, { actor: user, action: 'settlement.paid', subjectType: 'settlement', subjectId: id });
    return { id, status: 'paye' };
  }

  // ── Audit journal ─────────────────────────────────────────

  async function listAudit(q) {
    const where = {
      ...(q.subjectType ? { subjectType: q.subjectType } : {}),
      ...(q.subjectId ? { subjectId: q.subjectId } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.from || q.to ? { at: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([db.auditEntry.findMany({ where, orderBy: { at: 'desc' }, take: q.limit, skip: q.offset }), db.auditEntry.count({ where })]);
    const actors = await db.account.findMany({ where: { id: { in: rows.map((r) => r.actorId).filter((x) => Boolean(x)) } }, select: { id: true, fullName: true } });
    return {
      total,
      items: rows.map((r) => ({
        id: r.id,
        actor: r.actorId ? { id: r.actorId, fullName: actors.find((a) => a.id === r.actorId)?.fullName ?? null } : null,
        role: r.actorRole,
        app: r.actorApp,
        action: r.action,
        subject: { type: r.subjectType, id: r.subjectId },
        before: r.before,
        after: r.after,
        at: r.at.toISOString(),
      })),
    };
  }

  return {
    dashboard,
    listEstablishments,
    getEstablishment,
    createEstablishment,
    addDocument,
    decideDocument,
    setStatus,
    setCommission,
    listProposals,
    decideProposal,
    listAccounts,
    createAccount,
    updateAccount,
    listSettlements,
    runSettlements,
    markSettlementPaid,
    listAudit,
  };
}
