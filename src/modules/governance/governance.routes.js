import { zIdParam } from '../../lib/http.js';
import { createGovernanceService } from './governance.service.js';
import { createGovernanceController } from './governance.controller.js';
import {
  accountsQuery,
  auditQuery,
  commissionBody,
  createAccountBody,
  createEstablishmentBody,
  documentBody,
  documentDecisionBody,
  documentParams,
  establishmentsQuery,
  proposalDecisionBody,
  proposalsQuery,
  runSettlementBody,
  settlementsQuery,
  statusBody,
  updateAccountBody } from './governance.schemas.js';

const tags = ['Gouvernance'];

const governanceRoutes = async (app) => {
  const c = createGovernanceController(createGovernanceService(app));
  app.addHook('onRequest', app.requireApp('governance', ['owner', 'administrator', 'reader']));

  app.get('/dashboard', { schema: { tags, summary: 'Indicateurs agrégés (jamais une commande ni un patient)', querystring: settlementsQuery }, handler: (r) => c.dashboard(r) });

  app.get('/establishments', { schema: { tags, summary: 'Registre des établissements', querystring: establishmentsQuery }, handler: (r) => c.listEstablishments(r) });
  app.post('/establishments', { schema: { tags, summary: 'Inscrire un établissement', body: createEstablishmentBody }, handler: async (r, reply) => reply.code(201).send(await c.createEstablishment(r)) });
  app.get('/establishments/:id', { schema: { tags, summary: 'Fiche établissement et documents', params: zIdParam }, handler: (r) => c.getEstablishment(r) });
  app.post('/establishments/:id/documents', { schema: { tags, summary: 'Déposer un document', params: zIdParam, body: documentBody }, bodyLimit: 8 * 1024 * 1024, handler: (r) => c.addDocument(r) });
  app.post('/establishments/:id/documents/:docId/decision', { schema: { tags, summary: 'Vérifier / rejeter un document', params: documentParams, body: documentDecisionBody }, handler: (r) => c.decideDocument(r) });
  app.post('/establishments/:id/status', { schema: { tags, summary: 'Activer, suspendre, refuser, résilier', params: zIdParam, body: statusBody }, handler: (r) => c.setStatus(r) });
  app.put('/establishments/:id/commission', { schema: { tags, summary: 'Commission en bps (propriétaire, ≤ 2 500)', params: zIdParam, body: commissionBody }, handler: (r) => c.setCommission(r) });

  app.get('/medicine-proposals', { schema: { tags, summary: 'Médicaments proposés par les pharmacies', querystring: proposalsQuery }, handler: (r) => c.listProposals(r) });
  app.post('/medicine-proposals/:id/decision', { schema: { tags, summary: 'Approuver (en corrigeant) ou refuser un médicament', params: zIdParam, body: proposalDecisionBody }, handler: (r) => c.decideProposal(r) });

  app.get('/accounts', { schema: { tags, summary: 'Comptes du personnel', querystring: accountsQuery }, handler: (r) => c.listAccounts(r) });
  app.post('/accounts', { schema: { tags, summary: 'Créer un compte nominatif', body: createAccountBody }, handler: async (r, reply) => reply.code(201).send(await c.createAccount(r)) });
  app.patch('/accounts/:id', { schema: { tags, summary: 'Changer de rôle, activer / désactiver', params: zIdParam, body: updateAccountBody }, handler: (r) => c.updateAccount(r) });

  app.get('/settlements', { schema: { tags, summary: 'Règlements et commissions', querystring: settlementsQuery }, handler: (r) => c.listSettlements(r) });
  app.post('/settlements/run', { schema: { tags, summary: 'Calculer les règlements d’un mois clos', body: runSettlementBody }, handler: (r) => c.runSettlements(r) });
  app.post('/settlements/:id/paid', { schema: { tags, summary: 'Marquer un règlement payé', params: zIdParam }, handler: (r) => c.markSettlementPaid(r) });

  app.get('/audit', { schema: { tags, summary: 'Journal d’audit', querystring: auditQuery }, handler: (r) => c.listAudit(r) });
};

export default governanceRoutes;
