import { z } from 'zod';
import { zBps, zDataUrl, zId, zMonth, zPhone, zText } from '../../lib/http.js';
import { APPS } from '../../domain/roles.js';

export const establishmentsQuery = z.object({
  kind: z.enum(['hopital', 'clinique', 'pharmacie']).optional(),
  status: z.enum(['en_attente', 'actif', 'suspendu', 'refuse', 'resilie']).optional(),
});

export const createEstablishmentBody = z.object({
  kind: z.enum(['hopital', 'clinique', 'pharmacie']),
  name: zText(120),
  commune: zText(80),
  address: zText(255),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  phone: z.string().regex(/^\+?\d{9,15}$/),
  specialties: z.array(z.string().max(80)).max(30).default([]),
  weeklyHours: z.partialRecord(z.enum(['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim']), z.string().max(40)).default({}),
});

export const documentBody = z.object({ type: z.string().regex(/^[a-z_]{3,64}$/), file: zDataUrl.optional() });
export const documentParams = z.object({ id: zId, docId: zId });
export const documentDecisionBody = z.object({ approved: z.boolean() });
export const statusBody = z.object({ status: z.enum(['actif', 'suspendu', 'refuse', 'resilie']), reason: z.string().max(255).optional() });
export const commissionBody = z.object({ commissionBps: zBps });

export const proposalsQuery = z.object({ status: z.enum(['en_attente', 'approuve', 'refuse']).optional() });
/** The reviewer may correct what the pharmacy typed before it enters everyone's catalogue. */
export const proposalDecisionBody = z.discriminatedUnion('approved', [
  z.object({ approved: z.literal(true), name: zText(160), form: zText(80), dispensingClass: z.enum(['libre', 'sur_ordonnance']) }),
  z.object({ approved: z.literal(false), reason: zText(255) }),
]);

export const accountsQuery = z.object({ app: z.enum(APPS).optional(), active: z.coerce.boolean().optional() });
export const createAccountBody = z.object({
  phone: zPhone,
  app: z.enum(['pharmacy', 'courier', 'clinic', 'ops', 'governance', 'insurer']),
  role: z.string().max(32),
  fullName: zText(120),
  establishmentId: zId.optional(),
  insurerId: zId.optional(),
});
export const updateAccountBody = z.object({ role: z.string().max(32).optional(), active: z.boolean().optional(), fullName: zText(120).optional() });

export const settlementsQuery = z.object({ period: zMonth.optional() });
export const runSettlementBody = z.object({ period: zMonth });
export const auditQuery = z.object({
  subjectType: z.string().max(32).optional(),
  subjectId: z.string().max(64).optional(),
  actorId: z.string().max(64).optional(),
  action: z.string().max(64).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
