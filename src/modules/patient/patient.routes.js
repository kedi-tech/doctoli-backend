import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { zIdParam, zOrderIdParam } from '../../lib/http.js';
import { createPatientService } from './patient.service.js';
import { createPatientController } from './patient.controller.js';
import {
  checkPrescriptionBody,
  consentBody,
  consultationBody,
  enrolmentBody,
  lineParams,
  nearbyQuery,
  profileBody,
  qrBody,
  submitDirectOrderBody,
  submitOrderBody } from './patient.schemas.js';

const tags = ['Patient'];
const UPLOAD_LIMIT = 16 * 1024 * 1024;

const patientRoutes = async (app) => {
  const service = createPatientService(app);
  const c = createPatientController(service);

  app.addHook('onRequest', app.requireApp('patient', ['patient']));
  // Health data: no processing without explicit consent (§8).
  app.addHook('preHandler', async (req) => {
    if (req.routeOptions.config?.skipConsent) return;
    if (!req.user.patientId || !(await service.hasConsented(req.user.patientId))) throw Errors.consentRequired();
  });

  // Onboarding
  app.post('/consent', { schema: { tags, summary: 'Enregistrer le consentement (recordConsent)', body: consentBody }, config: { skipConsent: true }, handler: (r) => c.recordConsent(r) });
  app.put('/profile', { schema: { tags, summary: 'Compléter le profil (completeProfile)', body: profileBody }, handler: (r) => c.completeProfile(r) });
  app.post('/insurance/skip', { schema: { tags, summary: 'Continuer sans assurance (skipInsurance)' }, handler: (r) => c.skipInsurance(r) });
  app.post('/enrolment', {
    schema: { tags, summary: 'Rattacher sa carte d’assurance (attachInsurance / submitEnrolment)', body: enrolmentBody },
    bodyLimit: UPLOAD_LIMIT,
    handler: (r) => c.submitEnrolment(r),
  });

  // Allowed without consent: refusing the processing must not trap the data.
  app.delete('/account', { schema: { tags, summary: 'Supprimer définitivement mon compte (deleteAccount)' }, config: { skipConsent: true }, handler: (r) => c.deleteAccount(r) });

  // Member card
  app.get('/member', { schema: { tags, summary: 'Ma carte d’assuré et mes droits (getMember)' }, handler: (r) => c.getMember(r) });
  app.get('/member/qr-key', { schema: { tags, summary: 'Clé de signature du QR rotatif (60 s)' }, handler: (r) => c.getQrKey(r) });
  app.post('/member/qr', { schema: { tags, summary: 'QR signé émis par le serveur', body: qrBody }, handler: (r) => c.issueQr(r) });
  app.get('/eligibility', { schema: { tags, summary: 'Éligibilité à la prise en charge (checkEligibility)' }, handler: (r) => c.checkEligibility(r) });
  app.get('/formulary', { schema: { tags, summary: 'Formulaire de mon assureur' }, handler: (r) => c.getFormulary(r) });

  // Network
  app.get('/pharmacies/nearby', { schema: { tags, summary: 'Pharmacies proches avec stock (listNearbyPharmacies)', querystring: nearbyQuery }, handler: (r) => c.listNearbyPharmacies(r) });
  app.get('/pharmacies/:id/stock', { schema: { tags, summary: 'Stock et prix d’une pharmacie', params: zIdParam }, handler: (r) => c.pharmacyStock(r) });
  app.get('/clinics', { schema: { tags, summary: 'Cliniques et hôpitaux (listClinics)' }, handler: (r) => c.listClinics(r) });

  // Prescriptions
  app.post('/prescriptions/check', { schema: { tags, summary: 'Contrôles d’ordonnance (expirée, prescripteur, doublon)', body: checkPrescriptionBody }, bodyLimit: UPLOAD_LIMIT, handler: (r) => c.checkPrescription(r) });
  app.get('/prescriptions', { schema: { tags, summary: 'Mes ordonnances électroniques' }, handler: (r) => c.listPrescriptions(r) });

  // Orders
  app.post('/orders', {
    schema: { tags, summary: 'Envoyer une ordonnance à une pharmacie (submitOrder)', body: submitOrderBody },
    config: { idempotent: true },
    bodyLimit: UPLOAD_LIMIT,
    handler: async (r, reply) => reply.code(201).send(await c.submitOrder(r)),
  });
  app.post('/orders/direct', {
    schema: { tags, summary: 'Panier direct sans ordonnance (submitDirectOrder)', body: submitDirectOrderBody },
    config: { idempotent: true },
    handler: async (r, reply) => reply.code(201).send(await c.submitDirectOrder(r)),
  });
  app.get('/orders', {
    schema: { tags, summary: 'Mes commandes (listOrders)', querystring: z.object({ status: z.string().max(32).optional() }) },
    handler: (r) => c.listOrders(r),
  });
  app.get('/orders/:id', { schema: { tags, summary: 'Détail d’une commande (getOrder)', params: zOrderIdParam }, handler: (r) => c.getOrder(r) });
  app.post('/orders/:id/lines/:lineId/refuse', { schema: { tags, summary: 'Refuser une ligne du devis (refuseLine)', params: lineParams }, handler: (r) => c.refuseLine(r) });
  app.post('/orders/:id/approve-quote', {
    schema: { tags, summary: 'Accepter le devis et lancer le paiement (approveQuote)', params: zOrderIdParam },
    config: { idempotent: true },
    handler: (r) => c.approveQuote(r),
  });
  app.get('/orders/:id/payment', { schema: { tags, summary: 'Statut du paiement (getPaymentStatus)', params: zOrderIdParam }, handler: (r) => c.getPaymentStatus(r) });
  app.post('/orders/:id/cancel', { schema: { tags, summary: 'Annuler la commande (cancelOrder)', params: zOrderIdParam }, handler: (r) => c.cancelOrder(r) });
  app.get('/orders/:id/reception-token', { schema: { tags, summary: 'QR de réception (30 s, heure serveur)', params: zOrderIdParam }, handler: (r) => c.getReceptionToken(r) });
  app.post('/orders/:id/reception-token/rotate', { schema: { tags, summary: 'Régénérer le QR de réception', params: zOrderIdParam }, handler: (r) => c.rotateReceptionToken(r) });
  app.get('/orders/:id/retrait-code', { schema: { tags, summary: 'Code comptoir pour le retrait', params: zOrderIdParam }, handler: (r) => c.getRetraitCode(r) });

  // Vouchers
  app.get('/vouchers', { schema: { tags, summary: 'Mes bons de soins (listVouchers)' }, handler: (r) => c.listVouchers(r) });
  app.get('/vouchers/:id', { schema: { tags, summary: 'Détail d’un bon (getVoucher)', params: zIdParam }, handler: (r) => c.getVoucher(r) });

  // Teleconsultation
  app.post('/consultations', {
    schema: { tags, summary: 'Demander une téléconsultation (requestConsultation)', body: consultationBody },
    handler: async (r, reply) => reply.code(201).send(await c.requestConsultation(r)),
  });
  app.get('/consultations', { schema: { tags, summary: 'Mes téléconsultations' }, handler: (r) => c.listConsultations(r) });
  app.get('/consultations/:id', { schema: { tags, summary: 'Détail d’une téléconsultation', params: zIdParam }, handler: (r) => c.getConsultation(r) });
};

export default patientRoutes;
