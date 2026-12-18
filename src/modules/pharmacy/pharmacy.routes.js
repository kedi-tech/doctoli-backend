import { zOrderIdParam } from '../../lib/http.js';
import { createPharmacyService } from './pharmacy.service.js';
import { createPharmacyController } from './pharmacy.controller.js';
import {
  attestationBody,
  counterStatusBody,
  courierHandoverBody,
  itemParams,
  priceBody,
  proposalBody,
  quantityBody,
  queueQuery,
  quoteLinesBody,
  rejectBody,
  retraitHandoverBody,
  stockBody } from './pharmacy.schemas.js';

const tags = ['Pharmacie'];

const pharmacyRoutes = async (app) => {
  const c = createPharmacyController(createPharmacyService(app));
  app.addHook('onRequest', app.requireApp('pharmacy', ['pharmacien']));

  app.get('/queue', { schema: { tags, summary: 'File des commandes (listQueue)', querystring: queueQuery }, handler: (r) => c.listQueue(r) });
  app.get('/orders/:id', { schema: { tags, summary: 'Commande — vue pharmacien, sans adresse (getOrder)', params: zOrderIdParam }, handler: (r) => c.getOrder(r) });
  app.post('/orders/:id/prescription-view', { schema: { tags, summary: 'Tracer la consultation de l’ordonnance (recordPrescriptionView)', params: zOrderIdParam }, handler: (r) => c.recordPrescriptionView(r) });
  app.get('/orders/:id/prescription-image', { schema: { tags, summary: 'Image de l’ordonnance (déchiffrée, tracée)', params: zOrderIdParam }, handler: (r, reply) => c.prescriptionImage(r, reply) });
  app.put('/orders/:id/quote', { schema: { tags, summary: 'Enregistrer les lignes du devis (saveQuoteLines)', params: zOrderIdParam, body: quoteLinesBody }, handler: (r) => c.saveQuoteLines(r) });
  app.post('/orders/:id/quote/send', { schema: { tags, summary: 'Envoyer le devis au patient (sendQuote)', params: zOrderIdParam }, handler: (r) => c.sendQuote(r) });
  app.post('/orders/:id/confirm', { schema: { tags, summary: 'Confirmer un panier direct (confirmDirectOrder)', params: zOrderIdParam }, handler: (r) => c.confirmDirectOrder(r) });
  app.post('/orders/:id/reject', { schema: { tags, summary: 'Refuser la commande (rejectOrder)', params: zOrderIdParam, body: rejectBody }, handler: (r) => c.rejectOrder(r) });
  app.post('/orders/:id/attestation', { schema: { tags, summary: 'Demander une attestation à une clinique (requestAttestation)', params: zOrderIdParam, body: attestationBody }, handler: (r) => c.requestAttestation(r) });
  app.post('/orders/:id/prepared', { schema: { tags, summary: 'Marquer préparée (markPrepared)', params: zOrderIdParam }, handler: (r) => c.markPrepared(r) });
  app.post('/orders/:id/handover/courier', {
    schema: { tags, summary: 'Remise au coursier : badge scanné ou saisi (handOverToCourier)', params: zOrderIdParam, body: courierHandoverBody },
    config: { idempotent: true },
    handler: (r) => c.handOverToCourier(r),
  });
  app.post('/orders/:id/handover/retrait', {
    schema: { tags, summary: 'Remise au comptoir : QR assuré ou code (handOverRetrait)', params: zOrderIdParam, body: retraitHandoverBody },
    config: { idempotent: true, rateLimit: { max: 10, timeWindow: '1 minute' } },
    handler: (r) => c.handOverRetrait(r),
  });
  app.get('/invoices', { schema: { tags, summary: 'Factures automatiques (listInvoices)' }, handler: (r) => c.listInvoices(r) });
  app.get('/catalogue', { schema: { tags, summary: 'Catalogue avec mes prix et stocks (listCatalogue)' }, handler: (r) => c.listCatalogue(r) });
  app.put('/catalogue/:itemId/stock', { schema: { tags, summary: 'Disponibilité (setStock)', params: itemParams, body: stockBody }, handler: (r) => c.setStock(r) });
  app.put('/catalogue/:itemId/quantity', { schema: { tags, summary: 'Quantité en rayon (setQuantity)', params: itemParams, body: quantityBody }, handler: (r) => c.setQuantity(r) });
  app.get('/medicine-proposals', { schema: { tags, summary: 'Mes propositions de médicaments (listProposals)' }, handler: (r) => c.listProposals(r) });
  app.post('/medicine-proposals', { schema: { tags, summary: 'Proposer un médicament absent du catalogue (proposeMedicine)', body: proposalBody }, handler: async (r, reply) => reply.code(201).send(await c.proposeMedicine(r)) });
  app.put('/catalogue/:itemId/price', { schema: { tags, summary: 'Prix unitaire GNF (setPrice)', params: itemParams, body: priceBody }, handler: (r) => c.setPrice(r) });
  app.get('/counter-status', { schema: { tags, summary: 'Statut du comptoir (getCounterStatus)' }, handler: (r) => c.getCounterStatus(r) });
  app.put('/counter-status', { schema: { tags, summary: 'Ouverte / de garde / fermée (setCounterStatus)', body: counterStatusBody }, handler: (r) => c.setCounterStatus(r) });
  app.get('/insurers/scores', { schema: { tags, summary: 'Fiabilité des assureurs (délai de paiement, taux de rejet)' }, handler: (r) => c.insurerScores(r) });
};

export default pharmacyRoutes;
