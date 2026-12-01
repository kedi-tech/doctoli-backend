import { z } from 'zod';
import { zId } from '../../lib/http.js';
import { distanceMetres } from '../../domain/geo.js';
import { establishmentPublicView } from '../../views/establishment.views.js';

const tags = ['Réseau'];

const networkRoutes = async (app) => {
  app.get('/insurers', {
    schema: { tags, summary: "Assureurs partenaires (pour l'enrôlement)", security: [] },
    handler: async () => app.db.insurer.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  });

  app.get('/network/establishments', {
    schema: {
      tags,
      summary: 'Établissements actifs du réseau (carte partenaires)',
      querystring: z.object({
        kind: z.enum(['hopital', 'clinique', 'pharmacie']).optional(),
        commune: z.string().max(80).optional(),
        insurerId: zId.optional(),
        query: z.string().max(80).optional(),
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
      }),
    },
    onRequest: app.authenticate,
    handler: async (req) => {
      const q = req.query;
      // A patient sees the network of their own insurer; staff may pass insurerId.
      let insurerId = q.insurerId ?? req.user.insurerId ?? null;
      if (req.user.patientId) {
        const member = await app.db.insuredMember.findUnique({ where: { patientId: req.user.patientId }, select: { insurerId: true } });
        insurerId = member?.insurerId ?? null;
      }
      const where = { status: 'actif' };
      if (q.kind) where.kind = q.kind;
      if (q.commune) where.commune = q.commune;
      if (q.query) where.name = { contains: q.query };
      const rows = await app.db.establishment.findMany({
        where,
        include: insurerId ? { network: { where: { insurerId }, select: { insurerId: true } } } : undefined,
        orderBy: { name: 'asc' },
        take: 500,
      });
      const origin = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null;
      const list = rows.map((e) =>
        establishmentPublicView(e, {
          inNetwork: insurerId ? ('network' in e && Array.isArray(e.network) && e.network.length > 0) : null,
          distanceMetres: origin ? Math.round(distanceMetres(origin, e)) : null,
        }),
      );
      if (origin) list.sort((a, b) => (a.distanceMetres ?? 0) - (b.distanceMetres ?? 0));
      return list;
    },
  });

  app.get('/catalogue', {
    schema: {
      tags,
      summary: 'Catalogue des médicaments',
      querystring: z.object({ query: z.string().max(80).optional(), dispensingClass: z.enum(['libre', 'sur_ordonnance']).optional() }),
    },
    onRequest: app.authenticate,
    handler: async (req) =>
      app.db.catalogueItem.findMany({
        where: {
          ...(req.query.query ? { name: { contains: req.query.query } } : {}),
          ...(req.query.dispensingClass ? { dispensingClass: req.query.dispensingClass } : {}),
        },
        orderBy: { name: 'asc' },
        take: 200,
      }),
  });
};

export default networkRoutes;
