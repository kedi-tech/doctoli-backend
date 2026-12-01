import fp from 'fastify-plugin';
import { Errors } from '../lib/errors.js';
import { sha256 } from '../lib/crypto.js';
import { isUniqueViolation } from '../lib/prisma.js';

const KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;
const ABANDONED_AFTER_MS = 60_000;

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

/**
 * Idempotency keys (§6 conventions): submitOrder, approveQuote, payments,
 * requestPayout, scans, handovers, decideClaim, generateReimbursementBatch.
 * Keys are scoped per account. Only 2xx responses are stored; a failed attempt
 * frees the key so the client can retry.
 */
export default fp(
  async (app) => {
    app.addHook('preHandler', async (req, reply) => {
      if (!req.routeOptions.config?.idempotent) return;
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw Errors.idempotencyKeyRequired();
      if (!req.user) throw Errors.unauthenticated();

      const route = `${req.method} ${req.routeOptions.url ?? req.url}`.slice(0, 191);
      const requestHash = sha256(`${route}|${stableStringify(req.params)}|${stableStringify(req.body ?? null)}`);
      const accountId = req.user.accountId;

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const row = await app.db.idempotencyKey.create({ data: { accountId, key, route, requestHash }, select: { id: true } });
          req.idempotencyRecordId = row.id;
          return;
        } catch (err) {
          if (!isUniqueViolation(err)) throw err;
          const existing = await app.db.idempotencyKey.findUnique({ where: { accountId_key: { accountId, key } } });
          if (!existing) continue;
          if (existing.requestHash !== requestHash) throw Errors.idempotencyMismatch();
          if (existing.completedAt && existing.statusCode) {
            reply.header('Idempotent-Replayed', 'true');
            return reply.code(existing.statusCode).send(existing.response);
          }
          if (Date.now() - existing.createdAt.getTime() > ABANDONED_AFTER_MS) {
            await app.db.idempotencyKey.deleteMany({ where: { id: existing.id, completedAt: null } });
            continue;
          }
          throw Errors.idempotencyInProgress();
        }
      }
      throw Errors.idempotencyInProgress();
    });

    app.addHook('onSend', async (req, reply, payload) => {
      const id = req.idempotencyRecordId;
      if (!id) return payload;
      req.idempotencyRecordId = undefined;
      if (reply.statusCode >= 200 && reply.statusCode < 300) {
        let response;
        try {
          response = typeof payload === 'string' && payload.length > 0 ? (JSON.parse(payload)) : undefined;
        } catch {
          response = undefined;
        }
        await app.db.idempotencyKey.update({ where: { id }, data: { statusCode: reply.statusCode, response, completedAt: new Date() } });
      } else {
        await app.db.idempotencyKey.delete({ where: { id } }).catch(() => undefined);
      }
      return payload;
    });
  },
  { name: 'idempotency', dependencies: ['prisma', 'auth'] },
);
