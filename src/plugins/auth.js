import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import { env } from '../config/env.js';
import { Errors } from '../lib/errors.js';
import { isIdleExpired } from '../domain/session-policy.js';

/**
 * Identity of the caller, always taken from the token (§2.2), never from the body.
 *
 * @typedef {object} AuthUser
 * @property {string} accountId
 * @property {string} sessionId
 * @property {string} app
 * @property {string} role
 * @property {string | null} establishmentId
 * @property {string | null} insurerId
 * @property {string | null} patientId
 * @property {string | null} courierId
 */

/**
 * JWT payload: sub (account), sid (session), app, role, and when relevant
 * est (establishment), ins (insurer), pat (patient), cou (courier).
 *
 * @typedef {object} AccessTokenClaims
 * @property {string} sub
 * @property {string} sid
 * @property {string} app
 * @property {string} role
 * @property {string} [est]
 * @property {string} [ins]
 * @property {string} [pat]
 * @property {string} [cou]
 */

const LAST_SEEN_WRITE_INTERVAL_MS = 30_000;

export default fp(
  async (app) => {
    await app.register(jwt, {
      secret: env.JWT_ACCESS_SECRET,
      sign: { algorithm: 'HS256', expiresIn: env.ACCESS_TOKEN_TTL_SEC, iss: 'doctoli-api', aud: 'doctoli-apps' },
      verify: { algorithms: ['HS256'], allowedIss: 'doctoli-api', allowedAud: 'doctoli-apps' },
      formatUser: (p) => ({
        accountId: p.sub,
        sessionId: p.sid,
        app: p.app,
        role: p.role,
        establishmentId: p.est ?? null,
        insurerId: p.ins ?? null,
        patientId: p.pat ?? null,
        courierId: p.cou ?? null,
      }),
    });

    async function authenticate(req, _reply) {
      try {
        await req.jwtVerify();
      } catch (err) {
        const code = err.code;
        throw code === 'FST_JWT_AUTHORIZATION_TOKEN_EXPIRED' ? Errors.sessionExpired() : Errors.unauthenticated();
      }
      // Server-side session: revocation, idle timeout, disabled accounts.
      const session = await app.db.session.findUnique({
        where: { id: req.user.sessionId },
        select: { accountId: true, revokedAt: true, lastSeenAt: true, expiresAt: true, account: { select: { active: true } } },
      });
      const now = new Date();
      if (!session || session.accountId !== req.user.accountId || session.revokedAt) throw Errors.unauthenticated();
      if (!session.account.active) throw Errors.accountDisabled();
      if (session.expiresAt < now || isIdleExpired(req.user.app, session.lastSeenAt, now)) {
        await app.db.session.update({ where: { id: req.user.sessionId }, data: { revokedAt: now, revokedReason: 'idle_timeout' } });
        throw Errors.sessionExpired();
      }
      if (now.getTime() - session.lastSeenAt.getTime() > LAST_SEEN_WRITE_INTERVAL_MS) {
        await app.db.session.update({ where: { id: req.user.sessionId }, data: { lastSeenAt: now } });
      }
    }

    app.decorate('authenticate', authenticate);
    app.decorate('requireApp', (appName, roles) => {
      return async function guard(req, reply) {
        await authenticate(req, reply);
        if (req.user.app !== appName) throw Errors.forbidden();
        if (roles && !roles.includes(req.user.role)) throw Errors.forbidden();
      };
    });
  },
  { name: 'auth', dependencies: ['prisma'] },
);
