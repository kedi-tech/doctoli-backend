import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { gnf, isUniqueViolation, tx } from '../../lib/prisma.js';
import { audit } from '../../lib/audit.js';
import { newId } from '../../lib/ids.js';
import { simulatorProvider } from '../../integrations/mobile-money.js';
import {
  courierBadgePayload,
  deliveryVariance,
  isCapturedOffline,
  isWithinPickupGeofence,
  judgeCaptureTime,
  judgeReceptionCode,
  parsePickupLabel,
  parseReceptionPayload,
  rejectionMessage } from '../../domain/checkpoint.js';
import { orderInclude } from '../../views/includes.js';
import { toCourierMissionView, toCourierOfferView } from '../../views/order.views.js';
import { issueReceptionToken, lockOrder, transitionOrder } from '../../services/order-core.js';
import { onDelivered } from '../../services/delivery.js';
import { recomputeFraudSignals } from '../../services/claims.js';

function verdictOf(s) {
  const reason = (s.rejection) ?? null;
  return {
    scanId: s.id,
    orderId: s.orderId,
    checkpoint: s.checkpoint,
    accepted: s.accepted,
    reason,
    message: reason ? rejectionMessage(reason) : null,
    capturedOffline: s.capturedOffline,
    varianceFlagged: s.flagged,
  };
}

export function createCourierService(app) {
  const db = app.db;

  function courierId(user) {
    if (!user.courierId) throw Errors.forbidden();
    return user.courierId;
  }

  async function feeOf(orderId) {
    const offer = await db.courierOffer.findFirst({ where: { orderId, status: 'acceptee' }, orderBy: { acceptedAt: 'desc' }, select: { fee: true } });
    return offer?.fee ?? env.COURIER_FEE_GNF;
  }

  async function missionView(order) {
    return toCourierMissionView(order, await feeOf(order.id), env.PROXY_PHONE_NUMBER);
  }

  async function assigned(user, orderId) {
    const order = await db.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!order || order.courierId !== courierId(user)) throw Errors.notFound('Course');
    return order;
  }

  async function setOnline(user, online, location) {
    const c = await db.courier.update({
      where: { id: courierId(user) },
      data: { online, ...(location ? { lastLat: location.lat, lastLng: location.lng } : {}) },
      select: { online: true },
    });
    return { online: c.online };
  }

  /** An offline courier receives no offers. Offers show zone, distance and fee only. */
  async function listOffers(user) {
    const me = await db.courier.findUniqueOrThrow({ where: { id: courierId(user) }, select: { online: true } });
    if (!me.online) return [];
    const offers = await db.courierOffer.findMany({
      where: { status: 'ouverte', expiresAt: { gt: new Date() }, declines: { none: { courierId: courierId(user) } }, order: { courierId: null, status: 'PREPARE' } },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    return offers.map(toCourierOfferView);
  }

  /** Exclusive acceptance: a second accept is refused. */
  async function acceptOffer(user, offerId) {
    const cid = courierId(user);
    const me = await db.courier.findUniqueOrThrow({ where: { id: cid }, select: { online: true } });
    if (!me.online) throw Errors.business('courier_offline', 'Passez en ligne pour accepter une course.');
    const orderId = await tx(db, async (t) => {
      const now = new Date();
      const taken = await t.courierOffer.updateMany({
        where: { id: offerId, status: 'ouverte', expiresAt: { gt: now } },
        data: { status: 'acceptee', acceptedById: cid, acceptedAt: now },
      });
      if (taken.count !== 1) throw Errors.conflict('offer_unavailable', 'Cette course n’est plus disponible.');
      const offer = await t.courierOffer.findUniqueOrThrow({ where: { id: offerId } });
      const order = await lockOrder(t, offer.orderId);
      if (order.courierId || order.status !== 'PREPARE' || order.fulfilment !== 'livraison') {
        throw Errors.conflict('offer_unavailable', 'Cette course n’est plus disponible.');
      }
      await t.order.update({ where: { id: order.id }, data: { courierId: cid } });
      await t.courierOffer.updateMany({ where: { orderId: order.id, status: 'ouverte' }, data: { status: 'annulee' } });
      return order.id;
    });
    return missionView(await assigned(user, orderId));
  }

  async function declineOffer(user, offerId) {
    const offer = await db.courierOffer.findUnique({ where: { id: offerId } });
    if (!offer) throw Errors.notFound('Offre');
    await db.offerDecline.upsert({
      where: { offerId_courierId: { offerId, courierId: courierId(user) } },
      create: { offerId, courierId: courierId(user) },
      update: {},
    });
    return { declined: true };
  }

  async function listMissions(user) {
    const rows = await db.order.findMany({
      where: { courierId: courierId(user), status: { in: ['PREPARE', 'EN_COURS_DE_LIVRAISON', 'LIVRAISON_ECHOUEE'] } },
      include: orderInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return Promise.all(rows.map(missionView));
  }

  async function getMission(user, orderId) {
    return missionView(await assigned(user, orderId));
  }

  async function listCompletedToday(user) {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0); // Africa/Conakry is UTC+0
    const rows = await db.order.findMany({
      where: { courierId: courierId(user), status: 'LIVRE', deliveredAt: { gte: start } },
      select: { id: true, deliveredAt: true },
      orderBy: { deliveredAt: 'desc' },
    });
    const gains = await db.walletEntry.findMany({ where: { courierId: courierId(user), orderId: { in: rows.map((r) => r.id) } }, select: { orderId: true, amount: true } });
    return rows.map((r) => ({ orderId: r.id, deliveredAt: r.deliveredAt?.toISOString() ?? null, fee: gains.find((g) => g.orderId === r.id)?.amount ?? 0 }));
  }

  // ── Checkpoint scans ───────────────────────────────────────

  async function judgeAndApply(t, user, scan, receivedAt) {
    const cid = courierId(user);
    const order = await lockOrder(t, scan.orderId);
    const scannedAt = new Date(scan.scannedAt);
    const capturedOffline = isCapturedOffline(scannedAt, receivedAt, scan.offline);
    const base = {
      id: scan.scanId,
      orderId: order.id,
      checkpoint: scan.checkpoint,
      scannedAt,
      receivedAt,
      courierId: cid,
      lat: scan.location?.lat ?? null,
      lng: scan.location?.lng ?? null,
      capturedOffline,
    };

    const reject = async (reason) => {
      const s = await t.checkpointScan.create({ data: { ...base, accepted: false, rejection: reason } });
      return { verdict: verdictOf(s), insurerId: null };
    };

    if (order.courierId !== cid) return reject('mauvais_coursier');
    if (judgeCaptureTime(scannedAt, receivedAt, order.preparedAt) !== 'ok') return reject('horodatage_invalide');

    if (scan.checkpoint === 'pickup') {
      const label = parsePickupLabel(scan.payload);
      if (!label) return reject('format_invalide');
      if (label.orderId !== order.id) return reject('mauvaise_commande');
      if (order.status !== 'PREPARE') return reject('etat_invalide');
      if (!scan.location) return reject('position_requise');
      if (!isWithinPickupGeofence(scan.location, order.pharmacy)) return reject('hors_zone');
      const s = await t.checkpointScan.create({ data: { ...base, accepted: true } });
      await transitionOrder(t, order, 'EN_COURS_DE_LIVRAISON', user, 'Scan de retrait du coursier', { pickedUpAt: scannedAt });
      await issueReceptionToken(t, order.id, receivedAt);
      return { verdict: verdictOf(s), insurerId: null };
    }

    const reception = parseReceptionPayload(scan.payload);
    if (!reception) return reject('format_invalide');
    if (reception.orderId !== order.id) return reject('mauvaise_commande');
    if (order.status !== 'EN_COURS_DE_LIVRAISON') return reject('etat_invalide');
    const tokens = await t.receptionToken.findMany({ where: { orderId: order.id } });
    const judged = judgeReceptionCode(tokens, reception.code, scannedAt);
    if (judged !== 'ok') return reject(judged);

    const address = order.deliveryAddress;
    const variance = deliveryVariance(scan.location ?? null, address);
    const s = await t.checkpointScan.create({ data: { ...base, accepted: true, varianceMetres: variance.metres, flagged: variance.flagged } });
    const proof = {
      kind: 'scan',
      at: scannedAt.toISOString(),
      receivedAt: receivedAt.toISOString(),
      courierId: cid,
      location: scan.location ?? null,
      capturedOffline,
      varianceMetres: variance.metres,
      varianceFlagged: variance.flagged,
    };
    await transitionOrder(t, order, 'LIVRE', user, capturedOffline ? 'Livrée (scan capturé hors ligne)' : 'Livrée', {
      deliveredAt: scannedAt,
      deliveryProof: proof,
    });
    const result = await onDelivered(t, order, proof, variance.metres);
    return { verdict: verdictOf(s), insurerId: result.insurerId };
  }

  /** Idempotent on re-sent scans; a scan belongs to the courier who captured it. */
  async function submitScan(user, scan) {
    const cid = courierId(user);
    const existing = await db.checkpointScan.findUnique({ where: { id: scan.scanId } });
    if (existing) {
      if (existing.courierId !== cid) throw Errors.forbidden('Ce scan appartient à un autre coursier.');
      return verdictOf(existing);
    }
    const order = await db.order.findUnique({ where: { id: scan.orderId }, select: { id: true } });
    if (!order) {
      return { scanId: scan.scanId, orderId: scan.orderId, checkpoint: scan.checkpoint, accepted: false, reason: 'mauvaise_commande', message: rejectionMessage('mauvaise_commande'), capturedOffline: scan.offline, varianceFlagged: false };
    }
    try {
      const { verdict, insurerId } = await tx(db, (t) => judgeAndApply(t, user, scan, new Date()));
      if (insurerId) await recomputeFraudSignals(db, insurerId).catch((err) => app.log.error({ err }, 'fraud recompute failed'));
      return verdict;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const raced = await db.checkpointScan.findUnique({ where: { id: scan.scanId } });
      if (!raced || raced.courierId !== cid) throw err;
      return verdictOf(raced);
    }
  }

  /** Offline queue: scans are replayed in capture order and each is judged at its capture time. */
  async function syncQueuedScans(user, scans) {
    const ordered = [...scans].sort((a, b) => Date.parse(a.scannedAt) - Date.parse(b.scannedAt));
    const results = [];
    for (const scan of ordered) results.push(await submitScan(user, scan));
    return { results };
  }

  async function reportArrival(user, orderId, location) {
    const order = await assigned(user, orderId);
    if (order.status !== 'EN_COURS_DE_LIVRAISON') throw Errors.invalidTransition();
    const variance = deliveryVariance(location, order.deliveryAddress);
    await audit(db, { actor: user, action: 'courier.arrival', subjectType: 'order', subjectId: orderId, after: { location, varianceMetres: variance.metres } });
    return { orderId, arrivedAt: new Date().toISOString(), varianceMetres: variance.metres, varianceFlagged: variance.flagged, proxyPhone: env.PROXY_PHONE_NUMBER };
  }

  /** Failed delivery: only from EN_COURS_DE_LIVRAISON; ops is alerted through an incident. */
  async function reportFailedDelivery(user, orderId, body) {
    await tx(db, async (t) => {
      const order = await lockOrder(t, orderId);
      if (order.courierId !== courierId(user)) throw Errors.notFound('Course');
      await transitionOrder(t, order, 'LIVRAISON_ECHOUEE', user, `Échec de livraison : ${body.reason}`);
      await t.incident.create({
        data: { orderId, kind: 'livraison_echouee', description: `Motif : ${body.reason}${body.note ? ` — ${body.note}` : ''}`, createdById: user.accountId },
      });
      await audit(t, { actor: user, action: 'delivery.failed', subjectType: 'order', subjectId: orderId, after: body });
    });
    return missionView(await assigned(user, orderId));
  }

  // ── Wallet ─────────────────────────────────────────────────

  async function getWallet(user) {
    const cid = courierId(user);
    const c = await db.courier.findUniqueOrThrow({ where: { id: cid }, select: { walletBalance: true } });
    const entries = await db.walletEntry.findMany({ where: { courierId: cid }, orderBy: { createdAt: 'desc' }, take: 50 });
    return {
      balance: gnf(c.walletBalance),
      entries: entries.map((e) => ({ id: e.id, kind: e.kind, amount: e.amount, orderId: e.orderId, payoutId: e.payoutId, at: e.createdAt.toISOString() })),
    };
  }

  /** Withdraws the whole balance. Idempotent (Idempotency-Key) and serialized on the courier row. */
  async function requestPayout(user) {
    const cid = courierId(user);
    const phone = (await db.account.findUniqueOrThrow({ where: { id: user.accountId }, select: { phone: true } })).phone;
    return tx(db, async (t) => {
      await t.$queryRaw`SELECT id FROM Courier WHERE id = ${cid} FOR UPDATE`;
      const c = await t.courier.findUniqueOrThrow({ where: { id: cid }, select: { walletBalance: true } });
      const amount = gnf(c.walletBalance);
      if (amount <= 0) throw Errors.nothingToWithdraw();
      const id = newId('pay');
      const result = await simulatorProvider.requestPayout({ reference: id, amount, phone });
      await t.payout.create({ data: { id, courierId: cid, amount, status: result.status } });
      await t.walletEntry.create({ data: { courierId: cid, amount: -amount, kind: 'retrait', payoutId: id } });
      await t.courier.update({ where: { id: cid }, data: { walletBalance: 0n } });
      await audit(t, { actor: user, action: 'courier.payout', subjectType: 'courier', subjectId: cid, after: { amount, payoutId: id } });
      return { payoutId: id, amount, status: result.status, balance: 0 };
    });
  }

  async function getBadge(user) {
    const c = await db.courier.findUniqueOrThrow({ where: { id: courierId(user) }, select: { id: true, fullName: true, badgeCode: true } });
    return { courierId: c.id, fullName: c.fullName, badgeCode: c.badgeCode, qr: courierBadgePayload(c.id) };
  }

  return {
    setOnline,
    listOffers,
    acceptOffer,
    declineOffer,
    listMissions,
    getMission,
    listCompletedToday,
    submitScan,
    syncQueuedScans,
    reportArrival,
    reportFailedDelivery,
    getWallet,
    requestPayout,
    getBadge,
  };
}
