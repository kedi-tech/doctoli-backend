import fp from 'fastify-plugin';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { env } from '../config/env.js';
import { Errors } from '../lib/errors.js';

/**
 * HTTP hardening: security headers, strict CORS allow-list, global rate limit
 * (stricter limits are set per route on the auth endpoints).
 */
export default fp(
  async (app) => {
    await app.register(helmet, {
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      hsts: env.isProd ? { maxAge: 31_536_000, includeSubDomains: true, preload: true } : false,
      referrerPolicy: { policy: 'no-referrer' },
    });

    await app.register(cors, {
      // Mobile apps and server-to-server calls send no Origin header.
      origin: (origin, cb) => {
        if (!origin || env.CORS_ORIGINS.includes(origin)) return cb(null, true);
        cb(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
      exposedHeaders: ['Idempotent-Replayed', 'Retry-After', 'X-Request-Id'],
      credentials: false, // bearer tokens only, no cookies: no CSRF surface
      maxAge: 600,
    });

    await app.register(rateLimit, {
      global: true,
      max: env.RATE_LIMIT_MAX,
      timeWindow: '1 minute',
      allowList: (req) => req.url === '/health',
      errorResponseBuilder: (_req, ctx) => {
        const err = Errors.tooManyRequests(`Trop de requêtes. Réessayez dans ${Math.ceil(ctx.ttl / 1000)} s.`);
        return err;
      },
    });

    // API responses are never cached by intermediaries.
    app.addHook('onSend', async (req, reply, payload) => {
      if (!req.url.startsWith('/docs')) reply.header('Cache-Control', 'no-store');
      return payload;
    });
  },
  { name: 'security' },
);
