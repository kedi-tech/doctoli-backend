import { Errors } from '../../lib/errors.js';
import { safeEqual } from '../../lib/crypto.js';
import { tx } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { readEncryptedFile } from '../../lib/files.js';
import { lineAmount } from '../../domain/money.js';
import { parseCourierBadge } from '../../domain/checkpoint.js';
import { insurerScore } from '../../domain/insurer-score.js';
import { claimInclude, orderInclude } from '../../views/includes.js';
import { toPharmacistOrderView } from '../../views/order.views.js';
import { toEstablishmentInvoiceView } from '../../views/claim.views.js';
import { toMedicineProposalView } from '../../views/medicine.views.js';
import { isSameMedicine } from '../../domain/medicine.js';
import { createOffer, lockOrder, loadOrder, quoteExpiry, recomputeQuote, transitionOrder } from '../../services/order-core.js';
import { onDelivered } from '../../services/delivery.js';
import { recomputeFraudSignals } from '../../services/claims.js';
import { verifyQrOrThrow } from '../../services/member-qr.js';
import { startPayment } from '../../services/payments.js';

const ACTIVE = ['EN_ATTENTE', 'EN_ATTENTE_ACCORD', 'PREPARE', 'EN_COURS_DE_LIVRAISON', 'LIVRAISON_ECHOUEE'];

export function createPharmacyService(app) {
  const db = app.db;

  function pharmacyId(user) {
    if (!user.establishmentId) throw Errors.forbidden();
    return user.establishmentId;
  }

  async function lockOwn(t, user, orderId) {
    const order = await lockOrder(t, orderId);
    if (order.pharmacyId !== pharmacyId(user)) throw Errors.notFound('Commande');
    return order;
  }

  async function view(user, orderId) {
    const order = await db.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!order || order.pharmacyId !== pharmacyId(user)) throw Errors.notFound('Commande');
    return toPharmacistOrderView(order);
  }

  async function listQueue(user, status) {
    const rows = await db.order.findMany({
      where: { pharmacyId: pharmacyId(user), status: status ?? { in: ACTIVE } },
      include: orderInclude,
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    return rows.map(toPharmacistOrderView);
  }

  async function recordPrescriptionView(user, orderId, ip) {
    await view(user, orderId);
    await audit(db, { actor: user, action: 'prescription.view', subjectType: 'order', subjectId: orderId, ip });
    return { recorded: true };
  }

  /** Decrypted prescription image, for the pharmacist of this order only (§8). */
  async function prescriptionImage(user, orderId, ip) {
    const order = await db.order.findUnique({ where: { id: orderId }, include: { prescription: true } });
    if (!order || order.pharmacyId !== pharmacyId(user)) throw Errors.notFound('Commande');
    if (!order.prescription?.imageFileId) throw Errors.notFound('Image d’ordonnance');
    await audit(db, { actor: user, action: 'prescription.image', subjectType: 'order', subjectId: orderId, ip });
    return readEncryptedFile(db, order.prescription.imageFileId);
  }

  async function saveQuoteLines(user, orderId, body) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.kind !== 'ORDONNANCE' || order.status !== 'EN_ATTENTE' || (order.quoteStatus !== 'aucun' && order.quoteStatus !== 'brouillon')) {
        throw Errors.invalidTransition();
      }
      const ids = body.lines.map((l) => l.catalogueItemId).filter((x) => Boolean(x));
      if (ids.length) {
        const known = await t.catalogueItem.count({ where: { id: { in: ids } } });
        if (known !== new Set(ids).size) throw Errors.notFound('Article du catalogue');
      }
      await t.quoteLine.deleteMany({ where: { orderId } });
      await t.quoteLine.createMany({
        data: body.lines.map((l, position) => ({
          orderId,
          position,
          catalogueItemId: l.catalogueItemId ?? null,
          name: l.name,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          amount: lineAmount(l.unitPrice, l.quantity),
        })),
      });
      await t.order.update({ where: { id: orderId }, data: { quoteStatus: 'brouillon' } });
      await recomputeQuote(t, (await loadOrder(t, orderId)));
      await audit(t, { actor: user, action: 'quote.save', subjectType: 'order', subjectId: orderId, after: { lines: body.lines.length } });
    });
    return view(user, orderId);
  }

  /** Sends the quote. Lines needing an accord préalable move the order to EN_ATTENTE_ACCORD. */
  async function sendQuote(user, orderId) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.kind !== 'ORDONNANCE' || order.status !== 'EN_ATTENTE' || order.quoteStatus !== 'brouillon') throw Errors.invalidTransition();
      if (order.lines.length === 0) throw Errors.business('empty_quote', 'Ajoutez au moins un médicament au devis.');
      const result = await recomputeQuote(t, order);
      const now = new Date();
      await t.order.update({ where: { id: orderId }, data: { quoteStatus: 'envoye', quoteSentAt: now, quoteExpiresAt: quoteExpiry(now) } });
      if (result.awaitingAuthorisation) await transitionOrder(t, order, 'EN_ATTENTE_ACCORD', user, 'Accord préalable demandé à l’assureur');
      await audit(t, { actor: user, action: 'quote.send', subjectType: 'order', subjectId: orderId, after: { insurerShare: result.insurerShare, patientShare: result.patientShare } });
    });
    return view(user, orderId);
  }

  /** Direct basket: the pharmacist confirms availability; payment starts. */
  async function confirmDirectOrder(user, orderId) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.kind !== 'DIRECT' || order.status !== 'EN_ATTENTE' || order.quoteStatus !== 'brouillon') throw Errors.invalidTransition();
      await t.order.update({ where: { id: orderId }, data: { quoteStatus: 'accepte', quoteApprovedAt: new Date() } });
      const account = await t.account.findFirstOrThrow({ where: { patient: { id: order.patientId } }, select: { phone: true } });
      await startPayment(t, orderId, account.phone);
      await audit(t, { actor: user, action: 'order.confirm_direct', subjectType: 'order', subjectId: orderId });
    });
    return view(user, orderId);
  }

  async function rejectOrder(user, orderId, reason) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      await transitionOrder(t, order, 'REJETEE_PHARMACIE', user, reason, { rejectionReason: reason });
      await audit(t, { actor: user, action: 'order.reject', subjectType: 'order', subjectId: orderId, after: { reason } });
    });
    return view(user, orderId);
  }

  async function requestAttestation(user, orderId, clinicId) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.kind !== 'ORDONNANCE' || (order.status !== 'EN_ATTENTE' && order.status !== 'EN_ATTENTE_ACCORD')) throw Errors.invalidTransition();
      const clinic = await t.establishment.findUnique({ where: { id: clinicId } });
      if (!clinic || clinic.kind === 'pharmacie' || clinic.status !== 'actif') throw Errors.notFound('Établissement');
      if (order.attestations.some((a) => a.status === 'demandee')) throw Errors.conflict('attestation_pending', 'Une attestation est déjà en attente pour cette commande.');
      await t.clinicAttestation.create({ data: { orderId, clinicId, requestedById: user.accountId } });
      await audit(t, { actor: user, action: 'attestation.request', subjectType: 'order', subjectId: orderId, after: { clinicId } });
    });
    return view(user, orderId);
  }

  async function markPrepared(user, orderId) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.quoteStatus !== 'accepte') throw Errors.business('quote_not_approved', 'Le devis n’a pas encore été accepté.');
      if (order.paymentStatus !== 'confirme' && order.paymentStatus !== 'a_encaisser') {
        throw Errors.business('payment_pending', 'Le paiement du patient n’est pas encore confirmé.');
      }
      await transitionOrder(t, order, 'PREPARE', user, 'Commande préparée', { preparedAt: new Date() });
      if (order.fulfilment === 'livraison') await createOffer(t, order);
      await audit(t, { actor: user, action: 'order.prepared', subjectType: 'order', subjectId: orderId });
    });
    return view(user, orderId);
  }

  /** Pharmacist side of the pickup: the courier's badge must be the assigned courier. */
  async function handOverToCourier(user, orderId, badge) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.fulfilment !== 'livraison') throw Errors.business('wrong_handover', 'Commande à retirer en pharmacie : utilisez la remise au comptoir.');
      if (order.status !== 'PREPARE' && order.status !== 'EN_COURS_DE_LIVRAISON') throw Errors.invalidTransition();
      if (!order.courierId || !order.courier) throw Errors.business('no_courier', 'Aucun coursier n’est encore attribué à cette commande.');
      const parsed = parseCourierBadge(badge);
      const matches = parsed ? parsed.courierId === order.courierId : safeEqual(badge.trim().toUpperCase(), order.courier.badgeCode);
      if (!matches) throw Errors.wrongOrderCode(true);
      await t.order.update({ where: { id: orderId }, data: { pharmacistHandoverAt: new Date(), pharmacistHandoverBy: user.accountId } });
      await audit(t, { actor: user, action: 'handover.courier', subjectType: 'order', subjectId: orderId, after: { courierId: order.courierId } });
    });
    return view(user, orderId);
  }

  /**
   * Retrait reaches LIVRE only through a counter handover proving the patient is
   * present: the member QR of the order's exact member and beneficiary, or the
   * order's random 6-digit counter code (§5.5).
   */
  async function handOverRetrait(user, orderId, body) {
    let insurerId = null;
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.fulfilment !== 'retrait') throw Errors.business('wrong_handover', 'Commande en livraison : remise au coursier uniquement.');
      if (order.status !== 'PREPARE') throw Errors.invalidTransition();
      if (body.method === 'qr') {
        if (!order.memberId || !order.beneficiaryId) throw Errors.business('qr_not_applicable', 'Commande sans assurance : utilisez le code comptoir.');
        const { parsed } = await verifyQrOrThrow(t, body.qr, { consume: true });
        if (parsed.memberId !== order.memberId || parsed.beneficiaryId !== order.beneficiaryId) throw Errors.wrongOrderCode();
      } else if (!order.retraitCode || !safeEqual(body.code, order.retraitCode)) {
        throw Errors.wrongOrderCode();
      }
      const proof = { kind: body.method, at: new Date().toISOString(), by: user.accountId };
      await transitionOrder(t, order, 'LIVRE', user, `Remise au comptoir (${body.method})`, { handoverProof: proof, deliveredAt: new Date() });
      const result = await onDelivered(t, order, proof, null);
      insurerId = result.insurerId;
      await audit(t, { actor: user, action: 'handover.retrait', subjectType: 'order', subjectId: orderId, after: proof });
    });
    if (insurerId) await recomputeFraudSignals(db, insurerId).catch((err) => app.log.error({ err }, 'fraud recompute failed'));
    return view(user, orderId);
  }

  async function listInvoices(user) {
    const rows = await db.claim.findMany({ where: { establishmentId: pharmacyId(user) }, include: claimInclude, orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map(toEstablishmentInvoiceView);
  }

  async function listCatalogue(user) {
    const pid = pharmacyId(user);
    const items = await db.catalogueItem.findMany({ include: { stock: { where: { pharmacyId: pid } } }, orderBy: { name: 'asc' } });
    return items.map((i) => ({
      catalogueItemId: i.id,
      name: i.name,
      form: i.form,
      dispensingClass: i.dispensingClass,
      unitPrice: i.stock[0]?.unitPrice ?? null,
      inStock: i.stock[0]?.inStock ?? false,
      quantity: i.stock[0]?.quantity ?? null,
      listed: i.stock.length > 0,
    }));
  }

  async function setStock(user, itemId, inStock) {
    const pid = pharmacyId(user);
    const row = await db.pharmacyStock.findUnique({ where: { pharmacyId_catalogueItemId: { pharmacyId: pid, catalogueItemId: itemId } } });
    if (!row) throw Errors.business('price_required', 'Fixez d’abord un prix pour cet article.');
    if (inStock && row.quantity === 0) throw Errors.business('quantity_required', 'La quantité est à 0 : indiquez d’abord ce qu’il y a en rayon.');
    await db.pharmacyStock.update({ where: { pharmacyId_catalogueItemId: { pharmacyId: pid, catalogueItemId: itemId } }, data: { inStock } });
    return { catalogueItemId: itemId, inStock, unitPrice: row.unitPrice, quantity: row.quantity };
  }

  /** A count is also an availability: zero is out of stock, anything else is on sale. */
  async function setQuantity(user, itemId, quantity) {
    const pid = pharmacyId(user);
    const key = { pharmacyId_catalogueItemId: { pharmacyId: pid, catalogueItemId: itemId } };
    const row = await db.pharmacyStock.findUnique({ where: key });
    if (!row) throw Errors.business('price_required', 'Fixez d’abord un prix pour cet article.');
    await db.pharmacyStock.update({ where: key, data: { quantity, inStock: quantity > 0 } });
    await audit(db, { actor: user, action: 'stock.quantity', subjectType: 'catalogue', subjectId: itemId, before: { quantity: row.quantity }, after: { quantity } });
    return { catalogueItemId: itemId, inStock: quantity > 0, unitPrice: row.unitPrice, quantity };
  }

  async function listProposals(user) {
    const rows = await db.medicineProposal.findMany({ where: { pharmacyId: pharmacyId(user) }, orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map(toMedicineProposalView);
  }

  async function proposeMedicine(user, body) {
    const pid = pharmacyId(user);
    const [items, pending] = await Promise.all([
      db.catalogueItem.findMany({ select: { name: true, form: true } }),
      db.medicineProposal.findMany({ where: { pharmacyId: pid, status: 'en_attente' }, select: { name: true, form: true } }),
    ]);
    if (items.some((i) => isSameMedicine(i, body))) throw Errors.conflict('medicine_exists', 'Ce médicament est déjà dans le catalogue : cherchez-le et fixez votre prix.');
    if (pending.some((p) => isSameMedicine(p, body))) throw Errors.conflict('proposal_pending', 'Vous avez déjà proposé ce médicament. La gouvernance doit encore se prononcer.');
    const p = await db.medicineProposal.create({ data: { ...body, pharmacyId: pid, proposedById: user.accountId } });
    await audit(db, { actor: user, action: 'medicine.propose', subjectType: 'medicine_proposal', subjectId: p.id, after: body });
    return toMedicineProposalView(p);
  }

  async function setPrice(user, itemId, unitPrice) {
    const pid = pharmacyId(user);
    const item = await db.catalogueItem.findUnique({ where: { id: itemId } });
    if (!item) throw Errors.notFound('Article du catalogue');
    const row = await db.pharmacyStock.upsert({
      where: { pharmacyId_catalogueItemId: { pharmacyId: pid, catalogueItemId: itemId } },
      create: { pharmacyId: pid, catalogueItemId: itemId, unitPrice, inStock: true },
      update: { unitPrice },
    });
    await audit(db, { actor: user, action: 'stock.price', subjectType: 'catalogue', subjectId: itemId, after: { unitPrice } });
    return { catalogueItemId: itemId, inStock: row.inStock, unitPrice: row.unitPrice, quantity: row.quantity };
  }

  async function getCounterStatus(user) {
    const p = await db.establishment.findUniqueOrThrow({ where: { id: pharmacyId(user) }, select: { counterStatus: true, onDutyUntil: true } });
    return { status: p.counterStatus, onDutyUntil: p.onDutyUntil?.toISOString() ?? null };
  }

  async function setCounterStatus(user, body) {
    if (body.status === 'en_garde' && !body.onDutyUntil) throw Errors.validation([{ path: '/onDutyUntil', message: 'Heure de fin de garde obligatoire.' }]);
    const p = await db.establishment.update({
      where: { id: pharmacyId(user) },
      data: { counterStatus: body.status, onDutyUntil: body.status === 'en_garde' ? new Date(body.onDutyUntil) : null },
      select: { counterStatus: true, onDutyUntil: true },
    });
    await audit(db, { actor: user, action: 'counter.status', subjectType: 'establishment', subjectId: pharmacyId(user), after: body });
    return { status: p.counterStatus, onDutyUntil: p.onDutyUntil?.toISOString() ?? null };
  }

  /** Insurer reliability, computed from this pharmacy's claims with each insurer. */
  async function insurerScores(user) {
    const claims = await db.claim.findMany({
      where: { establishmentId: pharmacyId(user) },
      select: { insurerId: true, status: true, submittedAt: true, paidAt: true, insurer: { select: { name: true } } },
    });
    const byInsurer = new Map();
    for (const c of claims) {
      const entry = byInsurer.get(c.insurerId) ?? { name: c.insurer.name, claims: [] };
      entry.claims.push(c);
      byInsurer.set(c.insurerId, entry);
    }
    return [...byInsurer.entries()].map(([insurerId, e]) => ({ insurerId, name: e.name, ...insurerScore(e.claims) }));
  }

  return {
    listQueue,
    getOrder: view,
    recordPrescriptionView,
    prescriptionImage,
    saveQuoteLines,
    sendQuote,
    confirmDirectOrder,
    rejectOrder,
    requestAttestation,
    markPrepared,
    handOverToCourier,
    handOverRetrait,
    listInvoices,
    listCatalogue,
    setStock,
    setQuantity,
    listProposals,
    proposeMedicine,
    setPrice,
    getCounterStatus,
    setCounterStatus,
    insurerScores,
  };
}
