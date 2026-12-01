import { z } from 'zod';
import { zGnf, zId, zMonth } from '../../lib/http.js';
import { FRAUD_KINDS } from '../../domain/fraud.js';

export const REJECTION_CODES = {
  hors_formulaire: 'Médicament ou acte hors formulaire',
  droits_inactifs: 'Droits inactifs à la date des soins',
  doublon: 'Réclamation en double',
  plafond_atteint: 'Plafond annuel atteint',
  preuve_manquante: 'Preuve de délivrance absente ou invalide',
  ordonnance_invalide: 'Ordonnance invalide ou expirée',
  tarif_non_conforme: 'Tarif non conforme à la convention',
  fraude_averee: 'Fraude avérée après examen',
  autre: 'Autre motif',
};
export const dashboardQuery = z.object({ month: zMonth.optional() });
export const membersQuery = z.object({
  query: z.string().max(80).optional(),
  status: z.enum(['en_attente', 'verifie', 'refuse', 'expire']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export const enrolmentsQuery = z.object({ status: z.enum(['en_attente', 'verifie', 'refuse']).default('en_attente') });
export const enrolmentDecisionParams = z.object({ memberId: zId });
export const enrolmentDecisionBody = z.object({ approved: z.boolean(), reason: z.string().trim().max(255).optional() });
export const cardParams = z.object({ id: zId, side: z.enum(['front', 'back']) });
export const networkParams = z.object({ establishmentId: zId });
export const networkBody = z.object({ inNetwork: z.boolean() });
export const authorisationParams = z.object({ orderId: z.string().regex(/^DOC-\d{4,10}$/), lineId: zId });
export const authorisationBody = z.object({
  approved: z.boolean(),
  authorisationNumber: z.string().trim().min(1).max(64).optional(),
  reason: z.string().trim().max(255).optional(),
});
export const claimsQuery = z.object({
  status: z.enum(['a_soumettre', 'soumise', 'validee', 'rejetee', 'payee']).optional(),
  source: z.enum(['pharmacie', 'etablissement']).optional(),
  establishmentId: zId.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export const claimDecisionBody = z.object({
  approved: z.boolean(),
  amount: zGnf.optional(),
  rejectionCode: z.enum(Object.keys(REJECTION_CODES)).optional(),
});
export const alertsQuery = z.object({ kind: z.enum(FRAUD_KINDS).optional(), includeReviewed: z.coerce.boolean().default(false) });
export const batchBody = z
  .object({ pharmacyId: zId.optional(), establishmentId: zId.optional() })
  .refine((b) => Boolean(b.pharmacyId) !== Boolean(b.establishmentId), { message: 'Fournir pharmacyId ou establishmentId.' });
