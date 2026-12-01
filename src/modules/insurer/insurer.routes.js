import { zIdParam } from '../../lib/http.js';
import { createInsurerService } from './insurer.service.js';
import { createInsurerController } from './insurer.controller.js';
import {
  alertsQuery,
  authorisationBody,
  authorisationParams,
  batchBody,
  cardParams,
  claimDecisionBody,
  claimsQuery,
  dashboardQuery,
  enrolmentDecisionBody,
  enrolmentDecisionParams,
  enrolmentsQuery,
  membersQuery,
  networkBody,
  networkParams } from './insurer.schemas.js';

const tags = ['Assureur'];

const insurerRoutes = async (app) => {
  const c = createInsurerController(createInsurerService(app));
  app.addHook('onRequest', app.requireApp('insurer', ['agent_sinistres', 'admin_assureur']));

  app.get('/dashboard', { schema: { tags, summary: 'Tableau de bord du mois', querystring: dashboardQuery }, handler: (r) => c.dashboard(r) });

  app.get('/members', { schema: { tags, summary: 'Rechercher des assurés', querystring: membersQuery }, handler: (r) => c.listMembers(r) });
  app.get('/members/:id', { schema: { tags, summary: 'Fiche assuré : bénéficiaires, bons, réclamations', params: zIdParam }, handler: (r) => c.getMember(r) });
  app.get('/enrolments', { schema: { tags, summary: 'File des enrôlements (confiance par champ)', querystring: enrolmentsQuery }, handler: (r) => c.listEnrolments(r) });
  app.get('/enrolments/:id/card/:side', { schema: { tags, summary: 'Image de carte (recto/verso), déchiffrée et tracée', params: cardParams }, handler: (r, reply) => c.enrolmentCard(r, reply) });
  app.post('/enrolments/:memberId/decision', {
    schema: { tags, summary: 'Vérifier ou refuser les droits (verifyEnrolment)', params: enrolmentDecisionParams, body: enrolmentDecisionBody },
    handler: (r) => c.decideEnrolment(r),
  });
  app.get('/companies', { schema: { tags, summary: 'Entreprises souscriptrices' }, handler: (r) => c.listCompanies(r) });

  app.get('/network', { schema: { tags, summary: 'Réseau de soins (volume de réclamations)' }, handler: (r) => c.listNetwork(r) });
  app.put('/network/:establishmentId', { schema: { tags, summary: 'Ajouter / retirer du réseau (admin)', params: networkParams, body: networkBody }, handler: (r) => c.setNetwork(r) });

  app.get('/authorisations', { schema: { tags, summary: 'Demandes d’accord préalable' }, handler: (r) => c.listAuthorisations(r) });
  app.post('/authorisations/:orderId/:lineId', { schema: { tags, summary: 'Accorder / refuser un accord préalable', params: authorisationParams, body: authorisationBody }, handler: (r) => c.decideAuthorisation(r) });

  app.get('/claims', { schema: { tags, summary: 'Réclamations (InsurerClaimView, badges fraude)', querystring: claimsQuery }, handler: (r) => c.listClaims(r) });
  app.get('/claims/rejection-codes', { schema: { tags, summary: 'Motifs de rejet autorisés' }, handler: () => c.rejectionCodes() });
  app.get('/claims/:id', { schema: { tags, summary: 'Détail d’une réclamation avec preuve', params: zIdParam }, handler: (r) => c.getClaim(r) });
  app.get('/claims/:id/prescription-image', { schema: { tags, summary: 'Image d’ordonnance de la réclamation', params: zIdParam }, handler: (r, reply) => c.claimPrescriptionImage(r, reply) });
  app.post('/claims/:id/decision', {
    schema: { tags, summary: 'Valider (montant ≤ réclamé) ou rejeter (motif) (decideClaim)', params: zIdParam, body: claimDecisionBody },
    config: { idempotent: true },
    handler: (r) => c.decideClaim(r),
  });

  app.get('/alerts', { schema: { tags, summary: 'Alertes fraude groupées par type', querystring: alertsQuery }, handler: (r) => c.listAlerts(r) });
  app.post('/alerts/:id/review', { schema: { tags, summary: 'Marquer comme examinée', params: zIdParam }, handler: (r) => c.reviewAlert(r) });

  app.get('/batches', { schema: { tags, summary: 'Bordereaux de règlement (admin)' }, handler: (r) => c.listBatches(r) });
  app.post('/batches', {
    schema: { tags, summary: 'Générer un bordereau (generateReimbursementBatch, admin)', body: batchBody },
    config: { idempotent: true },
    handler: async (r, reply) => reply.code(201).send(await c.generateBatch(r)),
  });
};

export default insurerRoutes;
