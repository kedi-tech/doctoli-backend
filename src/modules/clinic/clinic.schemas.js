import { z } from 'zod';
import { zGnf, zId, zText } from '../../lib/http.js';

export const qrBody = z.object({ qr: z.string().min(10).max(400) });
export const voucherBody = z.object({ qr: z.string().min(10).max(400), act: z.string().min(1).max(64) });
export const actBody = z.object({ act: z.string().regex(/^[a-z0-9_]{2,64}$/), label: zText(120), tariff: zGnf });
export const vouchersQuery = z.object({ date: z.iso.date().optional(), status: z.enum(['emis', 'utilise', 'annule']).optional() });

export const consultationsQuery = z.object({ status: z.enum(['en_attente', 'en_cours', 'repondue', 'cloturee']).optional() });
export const triageBody = z.object({
  flags: z.array(z.enum(['urgence', 'fievre', 'enfant', 'grossesse', 'chronique', 'douleur_thoracique', 'detresse_respiratoire'])).max(10),
  priority: z.enum(['basse', 'normale', 'haute', 'urgente']),
});

export const rxLine = z.object({
  catalogueItemId: zId.optional(),
  name: zText(160),
  quantity: z.number().int().min(1).max(100),
  dosage: z.string().max(160).optional(),
});

export const replyBody = z.object({
  message: zText(4000),
  prescription: z.object({ lines: z.array(rxLine).min(1).max(30) }).optional(),
  close: z.boolean().default(false),
});

export const prescriptionBody = z
  .object({
    /** Identify the patient by their member QR, or by an existing teleconsultation. */
    qr: z.string().min(10).max(400).optional(),
    consultationId: zId.optional(),
    lines: z.array(rxLine).min(1).max(30),
    voucherId: zId.optional(),
  })
  .refine((b) => Boolean(b.qr) !== Boolean(b.consultationId), { message: 'Fournir soit qr, soit consultationId.' });

export const attestationDecisionBody = z.object({ approved: z.boolean() });
