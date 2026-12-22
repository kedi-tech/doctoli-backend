import { zIdParam, zOrderIdParam } from '../../lib/http.js';
import { createOpsService } from './ops.service.js';
import { createOpsController } from './ops.controller.js';
import { assignCourierBody, incidentBody, incidentsQuery, ordersQuery, reasonBody, reassignBody, refundBody, resolveBody } from './ops.schemas.js';

const tags = ['Exploitation'];

const opsRoutes = async (app) => {
  const c = createOpsController(createOpsService(app));
  app.addHook('onRequest', app.requireApp('ops', ['AGENT', 'SUPERVISEUR']));

  app.get('/orders', { schema: { tags, summary: 'Recherche de commandes (logistique et argent)', querystring: ordersQuery }, handler: (r) => c.listOrders(r) });
  app.get('/orders/:id', { schema: { tags, summary: 'Commande — vue exploitation', params: zOrderIdParam }, handler: (r) => c.getOrder(r) });
  app.post('/orders/:id/relaunch-pharmacy', { schema: { tags, summary: 'Relancer la pharmacie', params: zOrderIdParam }, handler: (r) => c.relaunchPharmacy(r) });
  app.post('/orders/:id/reassign-pharmacy', { schema: { tags, summary: 'Réattribuer à une autre pharmacie', params: zOrderIdParam, body: reassignBody }, handler: (r) => c.reassignPharmacy(r) });
  app.post('/orders/:id/assign-courier', { schema: { tags, summary: 'Attribuer un coursier', params: zOrderIdParam, body: assignCourierBody }, handler: (r) => c.assignCourier(r) });
  app.post('/orders/:id/relaunch-delivery', { schema: { tags, summary: 'Nouvelle tentative après échec', params: zOrderIdParam }, handler: (r) => c.relaunchDelivery(r) });
  app.post('/orders/:id/return', { schema: { tags, summary: 'Retour en pharmacie après échec', params: zOrderIdParam, body: reasonBody }, handler: (r) => c.returnOrder(r) });
  app.post('/orders/:id/refund', {
    schema: { tags, summary: 'Rembourser (agent ≤ 500 000 GNF)', params: zOrderIdParam, body: refundBody },
    config: { idempotent: true },
    handler: (r) => c.refund(r),
  });
  app.post('/orders/:id/cancel', { schema: { tags, summary: 'Annuler (commande payée : superviseur)', params: zOrderIdParam, body: reasonBody }, handler: (r) => c.cancel(r) });
  app.get('/deliveries', { schema: { tags, summary: 'Livraisons en cours' }, handler: () => c.listDeliveries() });
  app.get('/couriers', { schema: { tags, summary: 'Coursiers et disponibilité' }, handler: () => c.listCouriers() });
  app.post('/couriers/:id/approve', { schema: { tags, summary: 'Valider un coursier inscrit (superviseur)', params: zIdParam }, handler: (r) => c.approveCourier(r) });
  app.post('/couriers/:id/refuse', { schema: { tags, summary: 'Refuser un coursier inscrit (superviseur)', params: zIdParam }, handler: (r) => c.refuseCourier(r) });
  app.get('/incidents', { schema: { tags, summary: 'Incidents', querystring: incidentsQuery }, handler: (r) => c.listIncidents(r) });
  app.post('/incidents', { schema: { tags, summary: 'Déclarer un incident', body: incidentBody }, handler: async (r, reply) => reply.code(201).send(await c.createIncident(r)) });
  app.post('/incidents/:id/resolve', { schema: { tags, summary: 'Résoudre un incident', params: zIdParam, body: resolveBody }, handler: (r) => c.resolveIncident(r) });
  app.get('/refunds', { schema: { tags, summary: 'Remboursements' }, handler: () => c.listRefunds() });
};

export default opsRoutes;
