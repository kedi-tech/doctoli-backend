import { zOrderIdParam } from '../../lib/http.js';
import { Errors } from '../../lib/errors.js';
import { createCourierService } from './courier.service.js';
import { createCourierController } from './courier.controller.js';
import { arrivalBody, failedBody, offerParams, onlineBody, scanBody, syncBody } from './courier.schemas.js';

const tags = ['Coursier'];

const courierRoutes = async (app) => {
  const c = createCourierController(createCourierService(app));
  app.addHook('onRequest', app.requireApp('courier', ['coursier']));
  // A self-registered courier may see their badge, nothing else, until ops approves them.
  app.addHook('onRequest', async (req) => {
    if (req.routeOptions.url?.endsWith('/badge')) return;
    const me = await app.db.courier.findUnique({ where: { id: req.user.courierId }, select: { status: true } });
    if (me?.status === 'en_attente') throw Errors.courierPending();
    if (me?.status === 'refuse') throw Errors.courierRefused();
  });

  app.post('/online', { schema: { tags, summary: 'Passer en ligne (goOnline)', body: onlineBody }, handler: (r) => c.goOnline(r) });
  app.post('/offline', { schema: { tags, summary: 'Passer hors ligne (goOffline)' }, handler: (r) => c.goOffline(r) });
  app.get('/offers', { schema: { tags, summary: 'Offres : zone, distance, gain (listOffers)' }, handler: (r) => c.listOffers(r) });
  app.post('/offers/:id/accept', { schema: { tags, summary: 'Accepter une offre — exclusif (acceptOffer)', params: offerParams }, handler: (r) => c.acceptOffer(r) });
  app.post('/offers/:id/decline', { schema: { tags, summary: 'Décliner une offre (declineOffer)', params: offerParams }, handler: (r) => c.declineOffer(r) });
  app.get('/missions', { schema: { tags, summary: 'Mes courses en cours (listMissions)' }, handler: (r) => c.listMissions(r) });
  app.get('/missions/completed-today', { schema: { tags, summary: 'Courses livrées aujourd’hui (listCompletedToday)' }, handler: (r) => c.listCompletedToday(r) });
  app.get('/missions/:id', { schema: { tags, summary: 'Détail — adresse débloquée après le scan de retrait (getMission)', params: zOrderIdParam }, handler: (r) => c.getMission(r) });
  app.post('/missions/:id/arrival', { schema: { tags, summary: 'Signaler l’arrivée (reportArrival)', params: zOrderIdParam, body: arrivalBody }, handler: (r) => c.reportArrival(r) });
  app.post('/missions/:id/failed', { schema: { tags, summary: 'Échec de livraison (reportFailedDelivery)', params: zOrderIdParam, body: failedBody }, handler: (r) => c.reportFailedDelivery(r) });
  app.post('/scans', {
    schema: { tags, summary: 'Scan de retrait ou de réception (submitScan) — idempotent par scanId', body: scanBody },
    config: { idempotent: true },
    handler: (r) => c.submitScan(r),
  });
  app.post('/scans/sync', {
    schema: { tags, summary: 'Synchroniser la file hors ligne (syncQueuedScans)', body: syncBody },
    config: { idempotent: true },
    handler: (r) => c.syncQueuedScans(r),
  });
  app.get('/wallet', { schema: { tags, summary: 'Solde et mouvements (getWalletBalance)' }, handler: (r) => c.getWallet(r) });
  app.post('/payouts', { schema: { tags, summary: 'Retirer ses gains (requestPayout)' }, config: { idempotent: true }, handler: (r) => c.requestPayout(r) });
  app.get('/badge', { schema: { tags, summary: 'Badge coursier (QR et code)' }, handler: (r) => c.getBadge(r) });
};

export default courierRoutes;
