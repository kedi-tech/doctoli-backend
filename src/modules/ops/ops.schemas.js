import { z } from 'zod';
import { zGnf, zId, zText } from '../../lib/http.js';

export const ordersQuery = z.object({
  status: z.string().max(32).optional(),
  query: z.string().max(40).optional(),
  pharmacyId: zId.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export const reassignBody = z.object({ pharmacyId: zId });
export const assignCourierBody = z.object({ courierId: zId });
export const refundBody = z.object({ amount: zGnf.refine((v) => v > 0, 'Montant positif requis.'), reason: zText(255) });
export const reasonBody = z.object({ reason: zText(255) });
export const incidentsQuery = z.object({ status: z.enum(['ouvert', 'resolu']).optional() });
export const incidentBody = z.object({ orderId: z.string().regex(/^DOC-\d{4,10}$/).optional(), kind: z.string().regex(/^[a-z_]{3,48}$/), description: zText(1000) });
export const resolveBody = z.object({ resolution: zText(1000) });
