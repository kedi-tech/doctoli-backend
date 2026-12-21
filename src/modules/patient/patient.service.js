import { randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { newId, newOrderId } from '../../lib/ids.js';
import { tx, withIdRetry } from '../../lib/prisma.js';
import { storeEncryptedFile } from '../../lib/files.js';
import { randomToken } from '../../lib/crypto.js';
import { lineAmount } from '../../domain/money.js';
import { hasActiveRights, rightsAt } from '../../domain/coverage.js';
import { checkPrescription, hasBlockingIssue, prescriptionFingerprint } from '../../domain/prescription-checks.js';
import { formatMemberQr, signMemberQr, MEMBER_QR_REISSUE_MS } from '../../domain/member-qr.js';
import { RECEPTION_TOKEN_TTL_MS, isTokenValidAt, receptionPayload } from '../../domain/checkpoint.js';
import { distanceMetres } from '../../domain/geo.js';
import { memberInclude, orderInclude } from '../../views/includes.js';
import { toPatientMemberView } from '../../views/member.views.js';
import { toPatientOrderView } from '../../views/order.views.js';
import { establishmentPublicView } from '../../views/establishment.views.js';
import {
  issueReceptionToken,
  lockMember,
  lockOrder,
  loadOrder,
  newRetraitCode,
  recomputeQuote,
  reserveCeiling,
  transitionOrder } from '../../services/order-core.js';
import { deletePatientAccount } from '../../services/account-deletion.js';
import { paymentView, startPayment } from '../../services/payments.js';
import { isInNetwork } from '../../services/member-qr.js';

const normalizeName = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
export function createPatientService(app) {
  const db = app.db;

  function patientId(user) {
    if (!user.patientId) throw Errors.forbidden();
    return user.patientId;
  }

  async function memberOf(user) {
    return db.insuredMember.findUnique({ where: { patientId: patientId(user) }, include: memberInclude });
  }

  // ── Onboarding ───────────────────────────────────────────────

  async function hasConsented(pid) {
    return (await db.consent.count({ where: { patientId: pid } })) > 0;
  }

  async function recordConsent(user, textVersion, ip) {
    const consent = await db.consent.create({ data: { patientId: patientId(user), textVersion, ip } });
    return { consentedAt: consent.consentedAt.toISOString(), textVersion: consent.textVersion };
  }

  async function completeProfile(user, body) {
    const p = await db.patient.update({
      where: { id: patientId(user) },
      data: { firstName: body.firstName, lastName: body.lastName, birthDate: body.birthDate ? new Date(body.birthDate) : null, commune: body.commune ?? null },
    });
    return { id: p.id, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate?.toISOString().slice(0, 10) ?? null, commune: p.commune };
  }

  async function deleteAccount(user) {
    patientId(user);
    return deletePatientAccount(db, user);
  }

  async function skipInsurance(user) {
    await db.patient.update({ where: { id: patientId(user) }, data: { insuranceSkipped: true } });
    return { insurance: 'ignoree' };
  }

  /** attachInsurance / submitEnrolment: the insurer verifies in its portal. */
  async function submitEnrolment(user, body) {
    const pid = patientId(user);
    const insurer = await db.insurer.findUnique({ where: { id: body.insurerId } });
    if (!insurer) throw Errors.notFound('Assureur');
    const current = await db.insuredMember.findUnique({ where: { patientId: pid } });
    if (current && current.status !== 'refuse') throw Errors.conflict('already_enrolled', 'Une carte d’assurance est déjà rattachée à votre compte.');

    return tx(db, async (t) => {
      const cardFrontFileId = body.cardFront ? await storeEncryptedFile(t, body.cardFront, 'card_front', user.accountId) : null;
      const cardBackFileId = body.cardBack ? await storeEncryptedFile(t, body.cardBack, 'card_back', user.accountId) : null;

      // The insurer's roster may already hold the member (imported); otherwise create a pending one.
      let member = await t.insuredMember.findUnique({ where: { insurerId_memberNumber: { insurerId: insurer.id, memberNumber: body.memberNumber } } });
      if (member?.patientId && member.patientId !== pid) {
        throw Errors.conflict('member_taken', 'Ce numéro d’adhérent est déjà rattaché à un autre compte. Contactez votre assureur.');
      }
      if (current && current.id !== member?.id) await t.insuredMember.update({ where: { id: current.id }, data: { patientId: null } });

      if (!member) {
        const validUntil = body.validUntil ? new Date(`${body.validUntil}T23:59:59Z`) : new Date(Date.now() + 365 * 86_400_000);
        const company = body.companyName ? await t.company.findFirst({ where: { insurerId: insurer.id, name: body.companyName } }) : null;
        member = await t.insuredMember.create({
          data: {
            id: newId('mem'),
            insurerId: insurer.id,
            companyId: company?.id ?? null,
            policyNumber: body.policyNumber,
            memberNumber: body.memberNumber,
            holderName: body.holderName,
            validUntil,
            status: 'en_attente',
            annualCeiling: insurer.defaultAnnualCeiling,
            qrKey: randomToken(32),
            patientId: pid,
            beneficiaries: {
              create: [
                { id: newId('ben'), fullName: body.holderName, relation: 'titulaire', coverageRateBps: insurer.defaultCoverageRateBps },
                ...body.beneficiaries.map((b) => ({ id: newId('ben'), fullName: b.fullName, relation: b.relation, coverageRateBps: insurer.defaultCoverageRateBps })),
              ],
            },
          },
        });
      } else {
        member = await t.insuredMember.update({ where: { id: member.id }, data: { patientId: pid, status: member.status === 'refuse' ? 'en_attente' : member.status } });
      }

      await t.enrolment.create({
        data: {
          memberId: member.id,
          source: body.source,
          cardFrontFileId,
          cardBackFileId,
          extractedFields: { policyNumber: body.policyNumber, memberNumber: body.memberNumber, holderName: body.holderName, validUntil: body.validUntil ?? null, companyName: body.companyName ?? null },
          confidence: body.confidence ?? {},
        },
      });
      await t.patient.update({ where: { id: pid }, data: { insuranceSkipped: false } });
      const full = await t.insuredMember.findUniqueOrThrow({ where: { id: member.id }, include: memberInclude });
      return toPatientMemberView(full);
    });
  }

  async function getMember(user) {
    const member = await memberOf(user);
    if (!member) throw Errors.notFound('Carte d’assurance');
    return toPatientMemberView(member);
  }

  /** Per-member HMAC key for signing the rotating QR on the device (§5.3 hardening). */
  async function getQrKey(user) {
    const member = await memberOf(user);
    if (!member) throw Errors.notFound('Carte d’assurance');
    return { memberId: member.id, qrKey: member.qrKey, reissueEveryMs: MEMBER_QR_REISSUE_MS, signatureRequired: env.QR_SIGNATURE_REQUIRED };
  }

  /** Server-issued signed QR, for clients that do not sign locally. */
  async function issueQr(user, beneficiaryId) {
    const member = await memberOf(user);
    if (!member) throw Errors.notFound('Carte d’assurance');
    if (!member.beneficiaries.some((b) => b.id === beneficiaryId)) throw Errors.unknownBeneficiary();
    const issuedAt = Date.now();
    const payload = formatMemberQr(member.id, beneficiaryId, issuedAt, randomBytes(9).toString('base64url'));
    return { payload: signMemberQr(payload, member.qrKey), issuedAt: new Date(issuedAt).toISOString(), refreshInMs: MEMBER_QR_REISSUE_MS };
  }

  async function checkEligibility(user) {
    const member = await memberOf(user);
    if (!member) return { insured: false, rights: null, reason: 'Aucune carte d’assurance rattachée.' };
    const view = toPatientMemberView(member);
    const rights = rightsAt(member, new Date());
    return {
      insured: rights === 'verifie',
      rights,
      reason: rights === 'verifie' ? null : rights === 'en_attente' ? 'Vérification par votre assureur en cours.' : 'Droits non vérifiés : prise en charge impossible.',
      insurer: view.insurer,
      remainingCeiling: view.remainingCeiling,
      validUntil: view.validUntil,
      beneficiaries: view.beneficiaries,
    };
  }

  // ── Network & catalogue ─────────────────────────────────────

  /** Pharmacies by distance, with network flag and stock for the requested items. */
  async function listNearbyPharmacies(user, q) {
    const member = await memberOf(user);
    const pharmacies = await db.establishment.findMany({
      where: { kind: 'pharmacie', status: 'actif' },
      include: {
        network: member ? { where: { insurerId: member.insurerId }, select: { insurerId: true } } : { where: { insurerId: '__none__' }, select: { insurerId: true } },
        stock: q.items.length ? { where: { catalogueItemId: { in: q.items } } } : false,
      },
    });
    const origin = { lat: q.lat, lng: q.lng };
    return pharmacies
      .map((p) => {
        const distance = Math.round(distanceMetres(origin, p));
        const stock = Array.isArray(p.stock) ? p.stock : [];
        const available = stock.filter((s) => s.inStock).map((s) => s.catalogueItemId);
        return establishmentPublicView(p, {
          distanceMetres: distance,
          inNetwork: member ? p.network.length > 0 : null,
          stock: q.items.length
            ? {
                allInStock: q.items.every((i) => available.includes(i)),
                missing: q.items.filter((i) => !available.includes(i)),
                prices: Object.fromEntries(stock.map((s) => [s.catalogueItemId, s.unitPrice])),
              }
            : null,
        });
      })
      .filter((p) => p.distanceMetres <= q.radiusKm * 1000)
      .sort((a, b) => a.distanceMetres - b.distanceMetres);
  }

  async function listClinics(user) {
    const member = await memberOf(user);
    const rows = await db.establishment.findMany({
      where: { kind: { in: ['clinique', 'hopital'] }, status: 'actif' },
      include: { network: member ? { where: { insurerId: member.insurerId }, select: { insurerId: true } } : { where: { insurerId: '__none__' }, select: { insurerId: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((e) => establishmentPublicView(e, { inNetwork: member ? e.network.length > 0 : null }));
  }

  async function pharmacyStock(pharmacyId) {
    const rows = await db.pharmacyStock.findMany({ where: { pharmacyId }, include: { item: true }, orderBy: { item: { name: 'asc' } } });
    return rows.map((s) => ({ catalogueItemId: s.catalogueItemId, name: s.item.name, form: s.item.form, dispensingClass: s.item.dispensingClass, unitPrice: s.unitPrice, inStock: s.inStock }));
  }

  async function getFormulary(user) {
    const member = await memberOf(user);
    if (!member) return [];
    const rows = await db.formularyEntry.findMany({ where: { insurerId: member.insurerId }, include: { item: { select: { name: true } } } });
    return rows.map((r) => ({ catalogueItemId: r.catalogueItemId, name: r.item.name, covered: r.covered, rateBps: r.rateBps, requiresPriorAuthorisation: r.requiresPriorAuthorisation }));
  }

  // ── Prescriptions ───────────────────────────────────────────

  async function resolvePrescription(t, pid, input) {
    if ('prescriptionId' in input) {
      const p = await t.prescription.findUnique({ where: { id: input.prescriptionId }, include: { order: { select: { id: true } } } });
      if (!p || p.patientId !== pid) throw Errors.notFound('Ordonnance');
      if (p.order) throw Errors.conflict('prescription_used', 'Cette ordonnance a déjà été envoyée à une pharmacie.');
      return {
        existingId: p.id,
        source: p.source,
        prescriberEstablishmentId: p.prescriberEstablishmentId,
        prescriberName: p.prescriberName,
        issuedAt: p.issuedAt,
        lines: p.lines,
        voucherId: p.voucherId,
      };
    }
    return {
      existingId: null,
      source: 'photo',
      prescriberEstablishmentId: input.prescriberEstablishmentId ?? null,
      prescriberName: input.prescriberName,
      issuedAt: new Date(input.issuedAt),
      lines: input.lines.map((l) => ({ catalogueItemId: l.catalogueItemId ?? null, name: l.name, quantity: l.quantity, dosage: l.dosage })),
      image: input.image,
      voucherId: null,
    };
  }

  function fingerprintOf(p) {
    return prescriptionFingerprint({
      prescriberId: p.prescriberEstablishmentId ?? `nom:${normalizeName(p.prescriberName)}`,
      issuedAt: p.issuedAt,
      lineIds: p.lines.map((l) => l.catalogueItemId ?? `nom:${normalizeName(l.name)}`),
    });
  }

  async function runChecks(t, p, insurerId) {
    let partner = false;
    if (p.prescriberEstablishmentId) {
      const est = await t.establishment.findUnique({ where: { id: p.prescriberEstablishmentId }, select: { status: true } });
      partner = est?.status === 'actif' && (insurerId ? await isInNetwork(t, insurerId, p.prescriberEstablishmentId) : true);
    }
    const seen = (await t.prescriptionFingerprint.count({ where: { fingerprint: fingerprintOf(p) } })) > 0;
    return checkPrescription({
      prescription: { prescriberId: p.prescriberEstablishmentId ?? p.prescriberName, issuedAt: p.issuedAt, lineIds: p.lines.map((l) => l.catalogueItemId ?? l.name) },
      now: new Date(),
      prescriberIsPartner: partner,
      fingerprintSeen: seen,
    });
  }

  async function checkPrescriptionPreview(user, input) {
    const pid = patientId(user);
    const member = await memberOf(user);
    return tx(db, async (t) => {
      const p = await resolvePrescription(t, pid, input);
      const issues = await runChecks(t, p, member?.insurerId ?? null);
      return { blocking: hasBlockingIssue(issues), issues };
    });
  }

  async function listPrescriptions(user) {
    const rows = await db.prescription.findMany({
      where: { patientId: patientId(user), source: 'electronic' },
      include: { order: { select: { id: true, status: true } } },
      orderBy: { issuedAt: 'desc' },
    });
    return rows.map((p) => ({
      id: p.id,
      prescriberName: p.prescriberName,
      prescriberEstablishmentId: p.prescriberEstablishmentId,
      issuedAt: p.issuedAt.toISOString(),
      beneficiaryId: p.beneficiaryId,
      lines: p.lines,
      voucherId: p.voucherId,
      order: p.order,
    }));
  }

  // ── Orders ──────────────────────────────────────────────────

  async function activePharmacy(t, pharmacyId) {
    const pharmacy = await t.establishment.findUnique({ where: { id: pharmacyId } });
    if (!pharmacy || pharmacy.kind !== 'pharmacie' || pharmacy.status !== 'actif') throw Errors.notFound('Pharmacie');
    if (pharmacy.counterStatus === 'fermee') throw Errors.business('pharmacy_closed', 'Cette pharmacie est fermée pour le moment.');
    return pharmacy;
  }

  function checkAddress(fulfilment, address) {
    if (fulfilment === 'livraison' && !address) throw Errors.deliveryAddressRequired();
    return fulfilment === 'livraison' ? (address) : undefined;
  }

  async function submitOrder(user, body) {
    const pid = patientId(user);
    const member = await memberOf(user);
    const now = new Date();
    let beneficiaryId = null;
    let memberId = null;

    if (body.beneficiaryId) {
      if (!member || !member.beneficiaries.some((b) => b.id === body.beneficiaryId)) throw Errors.unknownBeneficiary();
      if (!hasActiveRights(member, now)) throw Errors.rightsNotVerified();
      beneficiaryId = body.beneficiaryId;
      memberId = member.id;
    }

    const orderId = await withIdRetry(() =>
      tx(db, async (t) => {
        const pharmacy = await activePharmacy(t, body.pharmacyId);
        if (memberId && member && !(await isInNetwork(t, member.insurerId, pharmacy.id))) throw Errors.outOfNetwork(member.insurer.name);

        const p = await resolvePrescription(t, pid, body.prescription);
        const issues = await runChecks(t, p, memberId ? member.insurerId : null);
        if (hasBlockingIssue(issues)) throw Errors.business('prescription_expired', issues.find((i) => i.blocking).message, { issues });

        let prescriptionId = p.existingId;
        const fingerprint = fingerprintOf(p);
        if (!prescriptionId) {
          const imageFileId = p.image ? await storeEncryptedFile(t, p.image, 'prescription', user.accountId) : null;
          const created = await t.prescription.create({
            data: {
              id: newId('rx'),
              source: 'photo',
              prescriberEstablishmentId: p.prescriberEstablishmentId,
              prescriberName: p.prescriberName,
              issuedAt: p.issuedAt,
              lines: p.lines,
              fingerprint,
              patientId: pid,
              beneficiaryId,
              imageFileId,
            },
          });
          prescriptionId = created.id;
        }

        const id = newOrderId();
        await t.order.create({
          data: {
            id,
            kind: 'ORDONNANCE',
            fulfilment: body.fulfilment,
            patientId: pid,
            memberId,
            beneficiaryId,
            pharmacyId: pharmacy.id,
            prescriptionId,
            paymentMethod: body.paymentMethod,
            deliveryAddress: checkAddress(body.fulfilment, body.deliveryAddress),
            deliveryFee: body.fulfilment === 'livraison' ? env.DELIVERY_FEE_GNF : 0,
            checks: issues,
            retraitCode: body.fulfilment === 'retrait' ? newRetraitCode() : null,
          },
        });
        await t.orderEvent.create({ data: { orderId: id, toState: 'EN_ATTENTE', actorId: user.accountId, actorRole: user.role } });
        // Fingerprints are stored when the order is submitted (§5.2).
        await t.prescriptionFingerprint.create({ data: { fingerprint, orderId: id, pharmacyId: pharmacy.id } });
        return id;
      }),
    );
    return getOrder(user, orderId);
  }

  /** Direct basket: non-prescription items only, priced from the pharmacy's stock, never invoiced. */
  async function submitDirectOrder(user, body) {
    const pid = patientId(user);
    const orderId = await withIdRetry(() =>
      tx(db, async (t) => {
        const pharmacy = await activePharmacy(t, body.pharmacyId);
        const ids = body.items.map((i) => i.catalogueItemId);
        if (new Set(ids).size !== ids.length) throw Errors.validation([{ path: '/items', message: 'Article en double.' }]);
        const stock = await t.pharmacyStock.findMany({ where: { pharmacyId: pharmacy.id, catalogueItemId: { in: ids } }, include: { item: true } });
        for (const item of body.items) {
          const s = stock.find((x) => x.catalogueItemId === item.catalogueItemId);
          if (!s || !s.inStock) throw Errors.business('out_of_stock', 'Un ou plusieurs articles ne sont pas disponibles dans cette pharmacie.', { catalogueItemId: item.catalogueItemId });
          if (s.quantity !== null && s.quantity < item.quantity) throw Errors.business('out_of_stock', `« ${s.item.name} » : il n’en reste que ${s.quantity} dans cette pharmacie.`, { catalogueItemId: item.catalogueItemId });
          if (s.item.dispensingClass !== 'libre') throw Errors.business('prescription_required', `« ${s.item.name} » nécessite une ordonnance.`);
        }
        const id = newOrderId();
        const deliveryFee = body.fulfilment === 'livraison' ? env.DELIVERY_FEE_GNF : 0;
        const lines = body.items.map((item, position) => {
          const s = stock.find((x) => x.catalogueItemId === item.catalogueItemId);
          const amount = lineAmount(s.unitPrice, item.quantity);
          return { position, catalogueItemId: s.catalogueItemId, name: s.item.name, quantity: item.quantity, unitPrice: s.unitPrice, amount, patientShare: amount };
        });
        const linesTotal = lines.reduce((sum, l) => sum + l.amount, 0);
        await t.order.create({
          data: {
            id,
            kind: 'DIRECT',
            fulfilment: body.fulfilment,
            patientId: pid,
            pharmacyId: pharmacy.id,
            requestedItems: body.items,
            paymentMethod: body.paymentMethod,
            deliveryAddress: checkAddress(body.fulfilment, body.deliveryAddress),
            deliveryFee,
            quoteStatus: 'brouillon',
            totalAmount: linesTotal + deliveryFee,
            patientShare: linesTotal + deliveryFee,
            retraitCode: body.fulfilment === 'retrait' ? newRetraitCode() : null,
            lines: { create: lines },
          },
        });
        await t.orderEvent.create({ data: { orderId: id, toState: 'EN_ATTENTE', actorId: user.accountId, actorRole: user.role } });
        return id;
      }),
    );
    return getOrder(user, orderId);
  }

  async function ownOrder(user, orderId) {
    const order = await db.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!order || order.patientId !== patientId(user)) throw Errors.notFound('Commande');
    return order;
  }

  async function listOrders(user, status) {
    const rows = await db.order.findMany({
      where: { patientId: patientId(user), ...(status ? { status: status } : {}) },
      include: orderInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map(toPatientOrderView);
  }

  async function getOrder(user, orderId) {
    return toPatientOrderView(await ownOrder(user, orderId));
  }

  async function lockOwn(t, user, orderId) {
    const order = await lockOrder(t, orderId);
    if (order.patientId !== patientId(user)) throw Errors.notFound('Commande');
    return order;
  }

  async function refuseLine(user, orderId, lineId) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.quoteStatus !== 'envoye' || (order.status !== 'EN_ATTENTE' && order.status !== 'EN_ATTENTE_ACCORD')) throw Errors.invalidTransition();
      const line = order.lines.find((l) => l.id === lineId);
      if (!line) throw Errors.notFound('Ligne');
      await t.quoteLine.update({ where: { id: lineId }, data: { refused: true } });
      const result = await recomputeQuote(t, (await loadOrder(t, orderId)));
      if (order.status === 'EN_ATTENTE_ACCORD' && !result.awaitingAuthorisation) {
        await transitionOrder(t, order, 'EN_ATTENTE', user, 'Ligne refusée par le patient');
      }
    });
    return getOrder(user, orderId);
  }

  async function approveQuote(user, orderId) {
    const phone = (await db.account.findUniqueOrThrow({ where: { id: user.accountId }, select: { phone: true } })).phone;
    const payment = await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.kind !== 'ORDONNANCE') throw Errors.invalidTransition();
      if (order.status === 'EN_ATTENTE_ACCORD') throw Errors.business('awaiting_authorisation', 'Votre assureur doit encore se prononcer sur certains médicaments.');
      if (order.status !== 'EN_ATTENTE' || order.quoteStatus !== 'envoye') throw Errors.invalidTransition();
      if (order.quoteExpiresAt && order.quoteExpiresAt < new Date()) throw Errors.business('quote_expired', 'Ce devis a expiré. Demandez un nouveau devis à la pharmacie.');
      if (!order.lines.some((l) => !l.refused)) throw Errors.business('empty_quote', 'Aucun médicament à délivrer : annulez la commande.');

      if (order.memberId) await lockMember(t, order.memberId); // ceiling is consumed atomically
      const result = await recomputeQuote(t, (await loadOrder(t, orderId)));
      if (result.awaitingAuthorisation) throw Errors.business('awaiting_authorisation', 'Votre assureur doit encore se prononcer sur certains médicaments.');
      await reserveCeiling(t, orderId);
      await t.order.update({ where: { id: orderId }, data: { quoteStatus: 'accepte', quoteApprovedAt: new Date() } });
      return startPayment(t, orderId, phone);
    });
    return { order: await getOrder(user, orderId), payment: payment ? paymentView(payment) : null };
  }

  async function getPaymentStatus(user, orderId) {
    const order = await ownOrder(user, orderId);
    const payment = await db.payment.findFirst({ where: { orderId: order.id }, orderBy: { createdAt: 'desc' } });
    return { orderId: order.id, paymentMethod: order.paymentMethod, paymentStatus: order.paymentStatus, amount: order.patientShare, payment: payment ? paymentView(payment) : null };
  }

  async function cancelOrder(user, orderId) {
    await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.paymentStatus === 'confirme') throw Errors.business('paid_order', 'Commande déjà payée : contactez le support DÔCTÔLI pour l’annuler.');
      await transitionOrder(t, order, 'ANNULEE_PATIENT', user, 'Annulée par le patient');
    });
    return getOrder(user, orderId);
  }

  /** Current reception QR (30 s TTL, judged on server time). A fresh one is issued when the last expired. */
  async function getReceptionToken(user, orderId, forceRotate) {
    const token = await tx(db, async (t) => {
      const order = await lockOwn(t, user, orderId);
      if (order.fulfilment !== 'livraison' || order.status !== 'EN_COURS_DE_LIVRAISON') {
        throw Errors.business('no_reception_token', 'Le code de réception est disponible quand le coursier est en route.');
      }
      const now = new Date();
      const latest = await t.receptionToken.findFirst({ where: { orderId, rotatedAt: null }, orderBy: { issuedAt: 'desc' } });
      if (!forceRotate && latest && isTokenValidAt(latest, now)) return latest;
      return issueReceptionToken(t, orderId, now);
    });
    return {
      orderId,
      code: token.code,
      qr: receptionPayload(orderId, token.code),
      issuedAt: token.issuedAt.toISOString(),
      expiresAt: new Date(token.issuedAt.getTime() + RECEPTION_TOKEN_TTL_MS).toISOString(),
      ttlMs: RECEPTION_TOKEN_TTL_MS,
    };
  }

  async function getRetraitCode(user, orderId) {
    const order = await ownOrder(user, orderId);
    if (order.fulfilment !== 'retrait' || !order.retraitCode) throw Errors.business('not_retrait', 'Cette commande est livrée à domicile : pas de code de retrait.');
    return { orderId, code: order.retraitCode };
  }

  // ── Vouchers ────────────────────────────────────────────────

  async function listVouchers(user) {
    const member = await memberOf(user);
    if (!member) return [];
    const rows = await db.careVoucher.findMany({
      where: { memberId: member.id },
      include: { establishment: { select: { id: true, name: true, kind: true } }, beneficiary: { select: { id: true, fullName: true } } },
      orderBy: { issuedAt: 'desc' },
      take: 100,
    });
    return rows.map(voucherView);
  }

  async function getVoucher(user, id) {
    const member = await memberOf(user);
    const v = await db.careVoucher.findUnique({
      where: { id },
      include: { establishment: { select: { id: true, name: true, kind: true } }, beneficiary: { select: { id: true, fullName: true } } },
    });
    if (!v || !member || v.memberId !== member.id) throw Errors.notFound('Bon de soins');
    return voucherView(v);
  }

  // ── Teleconsultation ────────────────────────────────────────

  async function requestConsultation(user, body) {
    const pid = patientId(user);
    if (body.beneficiaryId) {
      const member = await memberOf(user);
      if (!member?.beneficiaries.some((b) => b.id === body.beneficiaryId)) throw Errors.unknownBeneficiary();
    }
    if (body.clinicId) {
      const clinic = await db.establishment.findUnique({ where: { id: body.clinicId } });
      if (!clinic || clinic.kind === 'pharmacie' || clinic.status !== 'actif') throw Errors.notFound('Établissement');
    }
    const c = await db.consultation.create({
      data: { id: newId('tc'), patientId: pid, beneficiaryId: body.beneficiaryId ?? null, clinicId: body.clinicId ?? null, motive: body.motive, symptoms: body.symptoms },
    });
    return consultationView(c);
  }

  async function listConsultations(user) {
    const rows = await db.consultation.findMany({ where: { patientId: patientId(user) }, orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map(consultationView);
  }

  async function getConsultation(user, id) {
    const c = await db.consultation.findUnique({ where: { id } });
    if (!c || c.patientId !== patientId(user)) throw Errors.notFound('Téléconsultation');
    return consultationView(c);
  }

  return {
    hasConsented,
    recordConsent,
    completeProfile,
    deleteAccount,
    skipInsurance,
    submitEnrolment,
    getMember,
    getQrKey,
    issueQr,
    checkEligibility,
    listNearbyPharmacies,
    listClinics,
    pharmacyStock,
    getFormulary,
    checkPrescriptionPreview,
    listPrescriptions,
    submitOrder,
    submitDirectOrder,
    listOrders,
    getOrder,
    refuseLine,
    approveQuote,
    getPaymentStatus,
    cancelOrder,
    getReceptionToken,
    getRetraitCode,
    listVouchers,
    getVoucher,
    requestConsultation,
    listConsultations,
    getConsultation,
  };
}
export function voucherView(v
) {
  return {
    id: v.id,
    act: v.act,
    actLabel: v.actLabel,
    tariff: v.tariff,
    insurerShare: v.insurerShare,
    patientShare: v.patientShare,
    status: v.status,
    issuedAt: v.issuedAt.toISOString(),
    usedAt: v.usedAt?.toISOString() ?? null,
    establishment: v.establishment,
    beneficiary: v.beneficiary,
  };
}

export function consultationView(c
) {
  return {
    id: c.id,
    beneficiaryId: c.beneficiaryId,
    clinicId: c.clinicId,
    motive: c.motive,
    symptoms: c.symptoms,
    status: c.status,
    priority: c.priority,
    reply: c.reply,
    prescriptionId: c.prescriptionId,
    createdAt: c.createdAt.toISOString(),
    repliedAt: c.repliedAt?.toISOString() ?? null,
  };
}

