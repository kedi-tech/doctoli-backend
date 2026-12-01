import { Errors } from '../../lib/errors.js';
import { gnf, tx } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { newBatchRef } from '../../lib/ids.js';
import { readEncryptedFile } from '../../lib/files.js';
import { canManageNetwork, canSettle } from '../../domain/permissions.js';
import { FRAUD_KINDS, FRAUD_LABELS } from '../../domain/fraud.js';
import { claimInclude, memberInclude } from '../../views/includes.js';
import { toInsurerMemberView } from '../../views/member.views.js';
import { fraudBadge, toInsurerClaimView } from '../../views/claim.views.js';
import { lockMember, lockOrder, quoteExpiry, recomputeQuote, transitionOrder, loadOrder } from '../../services/order-core.js';
import { recomputeFraudSignals } from '../../services/claims.js';

function monthRange(month) {
  const m = month ?? new Date().toISOString().slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  return { start: new Date(Date.UTC(y, mo - 1, 1)), end: new Date(Date.UTC(y, mo, 1)), month: m };
}

export function createInsurerService(app) {
  const db = app.db;

  /** Every query is scoped to the caller's insurer, taken from the token. */
  function insurerId(user) {
    if (!user.insurerId) throw Errors.forbidden();
    return user.insurerId;
  }
  const role = (user) => user.role;

  async function badgesFor(ins, claimIds) {
    const signals = await db.fraudSignal.findMany({ where: { insurerId: ins, active: true }, select: { id: true, kind: true, claimIds: true, reviewedAt: true } });
    const map = new Map();
    const wanted = new Set(claimIds);
    for (const s of signals) {
      for (const id of s.claimIds) {
        if (!wanted.has(id)) continue;
        const list = map.get(id) ?? [];
        list.push(fraudBadge(s));
        map.set(id, list);
      }
    }
    return map;
  }

  // ── Dashboard ──────────────────────────────────────────────

  async function dashboard(user, month) {
    const ins = insurerId(user);
    const range = monthRange(month);
    const claims = await db.claim.findMany({
      where: { insurerId: ins, submittedAt: { gte: range.start, lt: range.end }, status: { not: 'rejetee' } },
      select: { memberId: true, claimedAmount: true, approvedAmount: true, member: { select: { holderName: true, memberNumber: true, companyId: true } } },
    });
    const companies = await db.company.findMany({ where: { insurerId: ins }, select: { id: true, name: true } });
    const byCompany = new Map();
    const byMember = new Map();
    for (const c of claims) {
      const amount = c.approvedAmount ?? c.claimedAmount;
      const key = c.member.companyId ?? '__individuel__';
      byCompany.set(key, (byCompany.get(key) ?? 0) + amount);
      const m = byMember.get(c.memberId) ?? { memberId: c.memberId, holderName: c.member.holderName, memberNumber: c.member.memberNumber, amount: 0 };
      m.amount += amount;
      byMember.set(c.memberId, m);
    }
    const [toProcess, openAlerts, awaiting, pendingEnrolments, pendingAuthorisations] = await Promise.all([
      db.claim.count({ where: { insurerId: ins, status: 'soumise' } }),
      db.fraudSignal.count({ where: { insurerId: ins, active: true, reviewedAt: null } }),
      db.claim.aggregate({ where: { insurerId: ins, status: 'validee' }, _sum: { approvedAmount: true } }),
      db.insuredMember.count({ where: { insurerId: ins, status: 'en_attente' } }),
      db.quoteLine.count({ where: { authorisationStatus: 'en_attente', refused: false, order: { status: 'EN_ATTENTE_ACCORD', member: { insurerId: ins } } } }),
    ]);
    return {
      month: range.month,
      consumptionByCompany: [
        ...companies.map((co) => ({ companyId: co.id, name: co.name, amount: byCompany.get(co.id) ?? 0 })),
        { companyId: null, name: 'Adhérents individuels', amount: byCompany.get('__individuel__') ?? 0 },
      ],
      topMembers: [...byMember.values()].sort((a, b) => b.amount - a.amount).slice(0, 10),
      claimsToProcess: toProcess,
      openFraudAlerts: openAlerts,
      amountAwaitingSettlement: awaiting._sum.approvedAmount ?? 0,
      pendingEnrolments,
      pendingAuthorisations,
    };
  }

  // ── Members & enrolment ────────────────────────────────────

  async function listMembers(user, q) {
    const ins = insurerId(user);
    const where = {
      insurerId: ins,
      ...(q.status ? { status: q.status } : {}),
      ...(q.query ? { OR: [{ holderName: { contains: q.query } }, { memberNumber: { contains: q.query } }, { policyNumber: { contains: q.query } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      db.insuredMember.findMany({ where, include: memberInclude, orderBy: { holderName: 'asc' }, take: q.limit, skip: q.offset }),
      db.insuredMember.count({ where }),
    ]);
    return { total, items: rows.map((m) => toInsurerMemberView(m)) };
  }

  async function getMember(user, id) {
    const m = await db.insuredMember.findUnique({ where: { id }, include: memberInclude });
    if (!m || m.insurerId !== insurerId(user)) throw Errors.notFound('Assuré');
    const [vouchers, claims] = await Promise.all([
      db.careVoucher.findMany({ where: { memberId: id }, include: { establishment: { select: { id: true, name: true } } }, orderBy: { issuedAt: 'desc' }, take: 100 }),
      db.claim.findMany({ where: { memberId: id }, include: claimInclude, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    return {
      ...toInsurerMemberView(m),
      vouchers: vouchers.map((v) => ({ id: v.id, act: v.actLabel, establishment: v.establishment, tariff: v.tariff, insurerShare: v.insurerShare, status: v.status, issuedAt: v.issuedAt.toISOString() })),
      claims: claims.map((c) => toInsurerClaimView(c)),
    };
  }

  async function listEnrolments(user, status) {
    const ins = insurerId(user);
    const rows = await db.enrolment.findMany({
      where: { member: { insurerId: ins }, decision: status === 'en_attente' ? null : status },
      include: { member: { include: memberInclude } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    return rows.map((e) => ({
      id: e.id,
      memberId: e.memberId,
      source: e.source,
      submittedAt: e.createdAt.toISOString(),
      extractedFields: e.extractedFields,
      confidence: e.confidence,
      cardFrontUrl: e.cardFrontFileId ? `/v1/insurer/enrolments/${e.id}/card/front` : null,
      cardBackUrl: e.cardBackFileId ? `/v1/insurer/enrolments/${e.id}/card/back` : null,
      decision: e.decision,
      reason: e.reason,
      decidedAt: e.decidedAt?.toISOString() ?? null,
      member: toInsurerMemberView(e.member),
    }));
  }

  async function enrolmentCard(user, enrolmentId, side, ip) {
    const e = await db.enrolment.findUnique({ where: { id: enrolmentId }, include: { member: { select: { insurerId: true } } } });
    if (!e || e.member.insurerId !== insurerId(user)) throw Errors.notFound('Enrôlement');
    const fileId = side === 'front' ? e.cardFrontFileId : e.cardBackFileId;
    if (!fileId) throw Errors.notFound('Image de carte');
    await audit(db, { actor: user, action: 'enrolment.card_view', subjectType: 'enrolment', subjectId: enrolmentId, ip });
    return readEncryptedFile(db, fileId);
  }

  /** en_attente → verifie | refuse. Refusing needs a reason. Audited. */
  async function decideEnrolment(user, memberId, approved, reason) {
    const ins = insurerId(user);
    if (!approved && !reason) throw Errors.reasonRequired();
    return tx(db, async (t) => {
      const member = await lockMember(t, memberId);
      if (member.insurerId !== ins) throw Errors.notFound('Assuré');
      if (member.status !== 'en_attente') throw Errors.conflict('already_decided', 'Cet enrôlement a déjà été traité.');
      const status = approved ? 'verifie' : 'refuse';
      await t.insuredMember.update({ where: { id: memberId }, data: { status } });
      const pending = await t.enrolment.findFirst({ where: { memberId, decision: null }, orderBy: { createdAt: 'desc' } });
      if (pending) {
        await t.enrolment.update({ where: { id: pending.id }, data: { decision: status, decidedById: user.accountId, decidedAt: new Date(), reason: reason ?? null } });
      }
      await audit(t, { actor: user, action: 'rights.verify', subjectType: 'member', subjectId: memberId, before: { status: member.status }, after: { status, reason } });
      return { memberId, status, reason: reason ?? null };
    });
  }

  async function listCompanies(user) {
    const ins = insurerId(user);
    const companies = await db.company.findMany({ where: { insurerId: ins }, include: { _count: { select: { members: true } } }, orderBy: { name: 'asc' } });
    const consumption = await db.insuredMember.groupBy({ by: ['companyId'], where: { insurerId: ins }, _sum: { consumed: true } });
    return companies.map((c) => ({
      id: c.id,
      name: c.name,
      memberCount: c._count.members,
      consumed: gnf(consumption.find((x) => x.companyId === c.id)?._sum.consumed ?? 0n),
    }));
  }

  // ── Network ────────────────────────────────────────────────

  async function listNetwork(user) {
    const ins = insurerId(user);
    const [establishments, volumes] = await Promise.all([
      db.establishment.findMany({
        where: { status: { in: ['actif', 'suspendu'] } },
        include: { network: { where: { insurerId: ins }, select: { createdAt: true } } },
        orderBy: { name: 'asc' },
      }),
      db.claim.groupBy({ by: ['establishmentId'], where: { insurerId: ins }, _count: { _all: true }, _sum: { claimedAmount: true } }),
    ]);
    return establishments.map((e) => {
      const v = volumes.find((x) => x.establishmentId === e.id);
      return {
        id: e.id,
        kind: e.kind,
        name: e.name,
        commune: e.commune,
        status: e.status,
        inNetwork: e.network.length > 0,
        claimCount: v?._count._all ?? 0,
        claimVolume: v?._sum.claimedAmount ?? 0,
      };
    });
  }

  async function setNetwork(user, establishmentId, inNetwork) {
    if (!canManageNetwork(role(user))) throw Errors.adminOnly();
    const ins = insurerId(user);
    const est = await db.establishment.findUnique({ where: { id: establishmentId } });
    if (!est) throw Errors.notFound('Établissement');
    const before = await db.insurerNetwork.findUnique({ where: { insurerId_establishmentId: { insurerId: ins, establishmentId } } });
    if (inNetwork && !before) await db.insurerNetwork.create({ data: { insurerId: ins, establishmentId } });
    if (!inNetwork && before) await db.insurerNetwork.delete({ where: { insurerId_establishmentId: { insurerId: ins, establishmentId } } });
    await audit(db, { actor: user, action: 'network.update', subjectType: 'establishment', subjectId: establishmentId, before: { inNetwork: Boolean(before) }, after: { inNetwork } });
    return { establishmentId, inNetwork };
  }

  // ── Prior authorisations ───────────────────────────────────

  async function listAuthorisations(user) {
    const ins = insurerId(user);
    const lines = await db.quoteLine.findMany({
      where: { authorisationStatus: 'en_attente', refused: false, order: { status: 'EN_ATTENTE_ACCORD', member: { insurerId: ins } } },
      include: {
        order: {
          select: {
            id: true,
            quoteSentAt: true,
            pharmacy: { select: { id: true, name: true } },
            member: { select: { id: true, holderName: true, memberNumber: true } },
            beneficiary: { select: { id: true, fullName: true, relation: true } },
          },
        },
      },
      orderBy: { order: { quoteSentAt: 'asc' } },
    });
    return lines.map((l) => ({
      orderId: l.orderId,
      lineId: l.id,
      medicine: l.name,
      catalogueItemId: l.catalogueItemId,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      amount: l.amount,
      coverageRateBps: l.coverageRateBps,
      member: l.order.member,
      beneficiary: l.order.beneficiary,
      pharmacy: l.order.pharmacy,
      requestedAt: l.order.quoteSentAt?.toISOString() ?? null,
    }));
  }

  /** Approve needs a number, refuse needs a reason. Re-runs pre-authorisation; leaves EN_ATTENTE_ACCORD when done. */
  async function decideAuthorisation(user, orderId, lineId, body) {
    const ins = insurerId(user);
    if (body.approved && !body.authorisationNumber) throw Errors.authorisationNumberRequired();
    if (!body.approved && !body.reason) throw Errors.reasonRequired();
    return tx(db, async (t) => {
      const order = await lockOrder(t, orderId);
      if (!order.member || order.member.insurerId !== ins) throw Errors.notFound('Commande');
      if (order.status !== 'EN_ATTENTE_ACCORD') throw Errors.invalidTransition();
      const line = order.lines.find((l) => l.id === lineId);
      if (!line || line.authorisationStatus !== 'en_attente') throw Errors.conflict('already_decided', 'Cette demande d’accord a déjà été traitée.');
      await t.quoteLine.update({
        where: { id: lineId },
        data: {
          authorisationStatus: body.approved ? 'accordee' : 'refusee',
          authorisationNumber: body.approved ? body.authorisationNumber : null,
          authorisationReason: body.approved ? null : body.reason,
          authorisationDecidedBy: user.accountId,
          authorisationDecidedAt: new Date(),
        },
      });
      const result = await recomputeQuote(t, (await loadOrder(t, orderId)));
      if (!result.awaitingAuthorisation) {
        // The patient gets a fresh window to approve the updated quote.
        await transitionOrder(t, order, 'EN_ATTENTE', user, 'Accords préalables rendus', { quoteExpiresAt: quoteExpiry() });
      }
      await audit(t, { actor: user, action: 'authorisation.decide', subjectType: 'order', subjectId: orderId, after: { lineId, ...body } });
      return { orderId, lineId, status: body.approved ? 'accordee' : 'refusee', orderStatus: result.awaitingAuthorisation ? 'EN_ATTENTE_ACCORD' : 'EN_ATTENTE' };
    });
  }

  // ── Claims ─────────────────────────────────────────────────

  async function listClaims(user, q) {
    const ins = insurerId(user);
    const where = {
      insurerId: ins,
      ...(q.status ? { status: q.status } : {}),
      ...(q.source ? { source: q.source } : {}),
      ...(q.establishmentId ? { establishmentId: q.establishmentId } : {}),
    };
    const [rows, total] = await Promise.all([
      db.claim.findMany({ where, include: claimInclude, orderBy: { submittedAt: 'desc' }, take: q.limit, skip: q.offset }),
      db.claim.count({ where }),
    ]);
    const badges = await badgesFor(ins, rows.map((r) => r.id));
    return { total, items: rows.map((c) => toInsurerClaimView(c, badges.get(c.id) ?? [])) };
  }

  async function ownClaim(user, id) {
    const c = await db.claim.findUnique({ where: { id }, include: claimInclude });
    if (!c || c.insurerId !== insurerId(user)) throw Errors.notFound('Réclamation');
    return c;
  }

  async function getClaim(user, id) {
    const c = await ownClaim(user, id);
    const badges = await badgesFor(c.insurerId, [c.id]);
    let prescription = null;
    let voucher = null;
    if (c.orderId) {
      const order = await db.order.findUnique({ where: { id: c.orderId }, select: { prescription: { select: { source: true, prescriberName: true, issuedAt: true, lines: true, imageFileId: true, voucherId: true } } } });
      const p = order?.prescription;
      if (p) {
        prescription = {
          source: p.source,
          prescriberName: p.prescriberName,
          issuedAt: p.issuedAt.toISOString(),
          lines: p.lines,
          imageUrl: p.imageFileId ? `/v1/insurer/claims/${c.id}/prescription-image` : null,
          voucherId: p.voucherId,
        };
      }
    }
    if (c.voucherId) {
      const v = await db.careVoucher.findUnique({ where: { id: c.voucherId } });
      if (v) voucher = { id: v.id, act: v.actLabel, tariff: v.tariff, issuedAt: v.issuedAt.toISOString(), usedAt: v.usedAt?.toISOString() ?? null };
    }
    return { ...toInsurerClaimView(c, badges.get(c.id) ?? []), prescription, voucher };
  }

  async function claimPrescriptionImage(user, id, ip) {
    const c = await ownClaim(user, id);
    const order = c.orderId ? await db.order.findUnique({ where: { id: c.orderId }, select: { prescription: { select: { imageFileId: true } } } }) : null;
    const fileId = order?.prescription?.imageFileId;
    if (!fileId) throw Errors.notFound('Image d’ordonnance');
    await audit(db, { actor: user, action: 'claim.image_view', subjectType: 'claim', subjectId: id, ip });
    return readEncryptedFile(db, fileId);
  }

  /**
   * Approved amount ≤ claimed; rejection needs a code; approval needs proof.
   * Fraud badges never auto-reject. The unpaid part of the claim goes back to the ceiling.
   */
  async function decideClaim(user, id, body) {
    const ins = insurerId(user);
    if (!body.approved && !body.rejectionCode) throw Errors.rejectionCodeRequired();
    const decided = await tx(db, async (t) => {
      await t.$queryRaw`SELECT id FROM Claim WHERE id = ${id} FOR UPDATE`;
      const c = await t.claim.findUnique({ where: { id } });
      if (!c || c.insurerId !== ins) throw Errors.notFound('Réclamation');
      if (c.status !== 'soumise' && c.status !== 'a_soumettre') throw Errors.conflict('already_decided', 'Cette réclamation a déjà été traitée.');
      const amount = body.approved ? (body.amount ?? c.claimedAmount) : 0;
      if (amount > c.claimedAmount) throw Errors.amountExceedsClaim();
      if (body.approved && c.proof === null) throw Errors.business('proof_missing', 'Preuve de délivrance absente : validation impossible.');
      const released = c.claimedAmount - amount;
      if (released > 0) {
        await lockMember(t, c.memberId);
        await t.insuredMember.update({ where: { id: c.memberId }, data: { consumed: { decrement: BigInt(released) } } });
      }
      const updated = await t.claim.update({
        where: { id },
        data: {
          status: body.approved ? 'validee' : 'rejetee',
          approvedAmount: body.approved ? amount : null,
          rejectionCode: body.approved ? null : body.rejectionCode,
          decidedAt: new Date(),
          decidedById: user.accountId,
        },
        include: claimInclude,
      });
      await audit(t, { actor: user, action: 'claim.decide', subjectType: 'claim', subjectId: id, before: { status: c.status }, after: { status: updated.status, amount, rejectionCode: body.rejectionCode } });
      return updated;
    });
    await recomputeFraudSignals(db, ins).catch((err) => app.log.error({ err }, 'fraud recompute failed'));
    const badges = await badgesFor(ins, [id]);
    return toInsurerClaimView(decided, badges.get(id) ?? []);
  }

  // ── Fraud alerts ───────────────────────────────────────────

  async function listAlerts(user, kind, includeReviewed = false) {
    const ins = insurerId(user);
    const signals = await db.fraudSignal.findMany({
      where: { insurerId: ins, active: true, ...(kind ? { kind } : {}), ...(includeReviewed ? {} : { reviewedAt: null }) },
      orderBy: { createdAt: 'desc' },
    });
    return FRAUD_KINDS.filter((k) => !kind || k === kind).map((k) => {
      const list = signals.filter((s) => s.kind === k);
      return {
        kind: k,
        label: FRAUD_LABELS[k],
        count: list.length,
        alerts: list.map((s) => ({
          id: s.id,
          claimIds: s.claimIds,
          memberId: s.memberId,
          reviewed: s.reviewedAt !== null,
          reviewedAt: s.reviewedAt?.toISOString() ?? null,
          createdAt: s.createdAt.toISOString(),
        })),
      };
    });
  }

  /** "Marquer comme examinée": records reviewer and time; never changes the claim. */
  async function reviewAlert(user, id) {
    const s = await db.fraudSignal.findUnique({ where: { id } });
    if (!s || s.insurerId !== insurerId(user)) throw Errors.notFound('Alerte');
    const updated = await db.fraudSignal.update({ where: { id }, data: { reviewedById: user.accountId, reviewedAt: s.reviewedAt ?? new Date() } });
    await audit(db, { actor: user, action: 'fraud.review', subjectType: 'fraud_signal', subjectId: id });
    return { id, reviewed: true, reviewedAt: updated.reviewedAt.toISOString() };
  }

  // ── Settlement batches ─────────────────────────────────────

  async function listBatches(user) {
    if (!canSettle(role(user))) throw Errors.adminOnly();
    const rows = await db.reimbursementBatch.findMany({ where: { insurerId: insurerId(user) }, orderBy: { createdAt: 'desc' }, take: 200 });
    const names = await db.establishment.findMany({ where: { id: { in: rows.map((r) => r.establishmentId) } }, select: { id: true, name: true } });
    return rows.map((b) => ({
      id: b.id,
      establishment: names.find((n) => n.id === b.establishmentId) ?? { id: b.establishmentId, name: '' },
      total: gnf(b.total),
      claimCount: b.claimCount,
      createdAt: b.createdAt.toISOString(),
      paidAt: b.paidAt?.toISOString() ?? null,
    }));
  }

  /** Admin only. Totals the payee's `validee` claims (with proof), which become `payee` with the BRD reference. */
  async function generateBatch(user, establishmentId) {
    if (!canSettle(role(user))) throw Errors.adminOnly();
    const ins = insurerId(user);
    return tx(db, async (t) => {
      const claims = await t.$queryRaw`
        SELECT id, approvedAmount FROM Claim
        WHERE insurerId = ${ins} AND establishmentId = ${establishmentId} AND status = 'validee' AND proof IS NOT NULL
        FOR UPDATE`;
      if (claims.length === 0) throw Errors.nothingToSettle();
      const total = claims.reduce((s, c) => s + Number(c.approvedAmount ?? 0), 0);
      const now = new Date();
      const batch = await t.reimbursementBatch.create({
        data: { id: newBatchRef(), insurerId: ins, establishmentId, total: BigInt(total), claimCount: claims.length, createdById: user.accountId, paidAt: now },
      });
      await t.claim.updateMany({ where: { id: { in: claims.map((c) => c.id) }, status: 'validee' }, data: { status: 'payee', batchId: batch.id, paidAt: now } });
      await audit(t, { actor: user, action: 'batch.generate', subjectType: 'batch', subjectId: batch.id, after: { establishmentId, total, claimCount: claims.length } });
      return { id: batch.id, establishmentId, total, claimCount: claims.length, paidAt: now.toISOString() };
    });
  }

  return {
    dashboard,
    listMembers,
    getMember,
    listEnrolments,
    enrolmentCard,
    decideEnrolment,
    listCompanies,
    listNetwork,
    setNetwork,
    listAuthorisations,
    decideAuthorisation,
    listClaims,
    getClaim,
    claimPrescriptionImage,
    decideClaim,
    listAlerts,
    reviewAlert,
    listBatches,
    generateBatch,
  };
}
