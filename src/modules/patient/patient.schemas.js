import { z } from 'zod';
import { zDataUrl, zId, zIsoDate, zText } from '../../lib/http.js';

export const consentBody = z.object({ textVersion: z.string().min(1).max(32).meta({ examples: ['v1.0'] }) });

export const profileBody = z.object({
  firstName: zText(80),
  lastName: zText(80),
  birthDate: z.iso.date().optional(),
  commune: z.string().trim().max(80).optional(),
});

const confidence = z.enum(['haute', 'basse']);

export const enrolmentBody = z.object({
  source: z.enum(['photo', 'manual']),
  insurerId: zId,
  policyNumber: zText(64),
  memberNumber: zText(64),
  holderName: zText(120),
  validUntil: z.iso.date().optional(),
  companyName: z.string().max(120).optional(),
  cardFront: zDataUrl.optional(),
  cardBack: zDataUrl.optional(),
  /** Per-field confidence returned by the card reader (photo source). */
  confidence: z.record(z.string().max(64), confidence).optional(),
  beneficiaries: z
    .array(z.object({ fullName: zText(120), relation: z.enum(['conjoint', 'enfant']) }))
    .max(12)
    .default([]),
});

export const qrBody = z.object({ beneficiaryId: zId });

export const deliveryAddress = z.object({
  label: zText(255),
  commune: zText(80),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  instructions: z.string().max(255).optional(),
  recipientFirstName: z.string().max(80).optional(),
});

export const prescriptionLine = z.object({
  catalogueItemId: zId.optional(),
  name: zText(160),
  quantity: z.number().int().min(1).max(100),
  dosage: z.string().max(160).optional(),
});

export const photoPrescription = z.object({
  source: z.literal('photo'),
  prescriberEstablishmentId: zId.optional(),
  prescriberName: zText(120),
  issuedAt: zIsoDate,
  lines: z.array(prescriptionLine).min(1).max(30),
  image: zDataUrl.optional(),
});

export const prescriptionInput = z.union([z.object({ prescriptionId: zId }), photoPrescription]);

export const submitOrderBody = z.object({
  pharmacyId: zId,
  fulfilment: z.enum(['retrait', 'livraison']),
  paymentMethod: z.enum(['mobile_money', 'especes']),
  beneficiaryId: zId.optional(),
  deliveryAddress: deliveryAddress.optional(),
  prescription: prescriptionInput,
});

export const submitDirectOrderBody = z.object({
  pharmacyId: zId,
  fulfilment: z.enum(['retrait', 'livraison']),
  paymentMethod: z.enum(['mobile_money', 'especes']),
  deliveryAddress: deliveryAddress.optional(),
  items: z.array(z.object({ catalogueItemId: zId, quantity: z.number().int().min(1).max(100) })).min(1).max(30),
});

export const checkPrescriptionBody = z.object({ beneficiaryId: zId.optional(), prescription: prescriptionInput });

export const nearbyQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(0.5).max(50).default(10),
  items: z
    .string()
    .max(1000)
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 30) : [])),
});

export const consultationBody = z.object({
  beneficiaryId: zId.optional(),
  clinicId: zId.optional(),
  motive: zText(255),
  symptoms: zText(4000),
});

export const lineParams = z.object({ id: z.string().regex(/^DOC-\d{4,10}$/), lineId: zId });
