import { z } from 'zod';

/**
 * What a controller needs from a request: identity from the token plus validated input.
 *
 * @typedef {object} HttpRequest
 * @property {import('../plugins/auth.js').AuthUser} user
 * @property {any} body
 * @property {any} params
 * @property {any} query
 * @property {string} ip
 * @property {import('node:http').IncomingHttpHeaders} headers
 * @property {import('fastify').FastifyBaseLogger} log
 */

// ── Shared validation schemas
export const zId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
export const zOrderId = z.string().regex(/^DOC-\d{4,10}$/).meta({ examples: ['DOC-482913'] });
export const zPhone = z.string().min(9).max(20).meta({ examples: ['620000001'] });
export const zGnf = z.number().int().min(0).max(2_000_000_000);
export const zBps = z.number().int().min(0).max(10_000);
export const zIsoDate = z.iso.datetime({ offset: true });
export const zLatLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export const zDataUrl = z.string().max(7_200_000).startsWith('data:');
export const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const zText = (max) => z.string().trim().min(1).max(max);
export const zIdParam = z.object({ id: zId });
export const zOrderIdParam = z.object({ id: zOrderId });
export const zPagination = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const idempotencyHeader = z.object({ 'idempotency-key': z.string().min(8).max(128) });
