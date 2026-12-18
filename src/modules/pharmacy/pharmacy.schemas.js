import { z } from 'zod';
import { zGnf, zId, zText } from '../../lib/http.js';

export const queueQuery = z.object({
  status: z
    .enum(['EN_ATTENTE', 'EN_ATTENTE_ACCORD', 'PREPARE', 'EN_COURS_DE_LIVRAISON', 'LIVRE', 'LIVRAISON_ECHOUEE', 'REJETEE_PHARMACIE', 'ANNULEE_PATIENT', 'EXPIREE', 'ECHEC_PAIEMENT', 'RETOURNEE'])
    .optional(),
});

export const quoteLinesBody = z.object({
  lines: z
    .array(
      z.object({
        catalogueItemId: zId.optional(),
        name: zText(160),
        quantity: z.number().int().min(1).max(100),
        unitPrice: zGnf,
      }),
    )
    .min(1)
    .max(30),
});

export const rejectBody = z.object({ reason: zText(255) });
export const attestationBody = z.object({ clinicId: zId });
export const courierHandoverBody = z.object({
  /** `doctoli:courier:<courierId>` scanned, or the badge code typed. */
  badge: z.string().min(4).max(100),
});
export const retraitHandoverBody = z.discriminatedUnion('method', [
  z.object({ method: z.literal('qr'), qr: z.string().min(10).max(400) }),
  z.object({ method: z.literal('otp'), code: z.string().regex(/^\d{6}$/) }),
]);
export const stockBody = z.object({ inStock: z.boolean() });
export const quantityBody = z.object({ quantity: z.number().int().min(0).max(100_000) });
export const proposalBody = z.object({
  name: zText(160),
  form: zText(80),
  dispensingClass: z.enum(['libre', 'sur_ordonnance']),
  unitPrice: zGnf.min(1),
  quantity: z.number().int().min(0).max(100_000),
});
export const priceBody = z.object({ unitPrice: zGnf });
export const counterStatusBody = z.object({
  status: z.enum(['ouverte', 'en_garde', 'fermee']),
  onDutyUntil: z.iso.datetime({ offset: true }).optional(),
});
export const itemParams = z.object({ itemId: zId });
