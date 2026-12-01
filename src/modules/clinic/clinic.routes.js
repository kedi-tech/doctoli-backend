import { zIdParam } from '../../lib/http.js';
import { createClinicService } from './clinic.service.js';
import { createClinicController } from './clinic.controller.js';
import {
  actBody,
  attestationDecisionBody,
  consultationsQuery,
  prescriptionBody,
  qrBody,
  replyBody,
  triageBody,
  voucherBody,
  vouchersQuery } from './clinic.schemas.js';

const tags = ['Clinique'];

const clinicRoutes = async (app) => {
  const c = createClinicController(createClinicService(app));
  const anyStaff = app.requireApp('clinic', ['medecin', 'accueil']);
  // Front desk (`accueil`) never reaches consultations, diagnoses or prescriptions.
  const doctor = app.requireApp('clinic', ['medecin']);

  // Front desk
  app.post('/front-desk/verify-qr', { schema: { tags, summary: 'Vérifier le QR assuré : droits, réseau', body: qrBody }, onRequest: anyStaff, handler: (r) => c.verifyMemberQr(r) });
  app.get('/acts', { schema: { tags, summary: 'Tarifs des actes de l’établissement' }, onRequest: anyStaff, handler: (r) => c.listActs(r) });
  app.put('/acts', { schema: { tags, summary: 'Créer ou modifier un tarif (médecin)', body: actBody }, onRequest: doctor, handler: (r) => c.upsertAct(r) });
  app.post('/vouchers', {
    schema: { tags, summary: 'Émettre un bon de soins (issueCareVoucher)', body: voucherBody },
    onRequest: anyStaff,
    config: { idempotent: true },
    handler: async (r, reply) => reply.code(201).send(await c.issueCareVoucher(r)),
  });
  app.get('/vouchers', { schema: { tags, summary: 'Bons émis', querystring: vouchersQuery }, onRequest: anyStaff, handler: (r) => c.listVouchers(r) });
  app.post('/vouchers/:id/use', { schema: { tags, summary: 'Soins réalisés → réclamation assureur', params: zIdParam }, onRequest: anyStaff, handler: (r) => c.useVoucher(r) });
  app.post('/vouchers/:id/cancel', { schema: { tags, summary: 'Annuler un bon (libère le plafond)', params: zIdParam }, onRequest: anyStaff, handler: (r) => c.cancelVoucher(r) });

  // Doctors
  app.get('/consultations', { schema: { tags, summary: 'Téléconsultations à trier', querystring: consultationsQuery }, onRequest: doctor, handler: (r) => c.listConsultations(r) });
  app.get('/consultations/:id', { schema: { tags, summary: 'Détail d’une téléconsultation', params: zIdParam }, onRequest: doctor, handler: (r) => c.getConsultation(r) });
  app.post('/consultations/:id/triage', { schema: { tags, summary: 'Trier (drapeaux, priorité)', params: zIdParam, body: triageBody }, onRequest: doctor, handler: (r) => c.triage(r) });
  app.post('/consultations/:id/reply', { schema: { tags, summary: 'Répondre, avec e-ordonnance optionnelle', params: zIdParam, body: replyBody }, onRequest: doctor, handler: (r) => c.reply(r) });
  app.post('/prescriptions', {
    schema: { tags, summary: 'E-ordonnance (QR assuré ou téléconsultation, bon optionnel)', body: prescriptionBody },
    onRequest: doctor,
    handler: async (r, reply) => reply.code(201).send(await c.createPrescription(r)),
  });
  app.get('/attestations', { schema: { tags, summary: 'Attestations demandées par les pharmacies' }, onRequest: doctor, handler: (r) => c.listAttestations(r) });
  app.post('/attestations/:id/decision', { schema: { tags, summary: 'Accorder ou refuser une attestation', params: zIdParam, body: attestationDecisionBody }, onRequest: doctor, handler: (r) => c.decideAttestation(r) });
};

export default clinicRoutes;
