import { env } from '../../config/env.js';
import { AppError, Errors } from '../../lib/errors.js';
import { hmac, randomDigits, randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { newId } from '../../lib/ids.js';
import { DEMO_OTP_CODE, IDLE_TIMEOUT_MS, isIdleExpired, maskPhone, normalizeGuineanPhone } from '../../domain/session-policy.js';
import { UNKNOWN_NUMBER_MESSAGES } from '../../domain/roles.js';

// Demo mode (refused in production) sends no real SMS: testers may sign in repeatedly.
const RESEND_COOLDOWN_MS = env.OTP_DEMO_ENABLED ? 1_000 : 60_000;
const MAX_OTP_PER_HOUR = env.OTP_DEMO_ENABLED ? 200 : 5;
const DAY_MS = 86_400_000;

/** Which accounts each unified client may open. Order decides the OTP challenge's app, and the picker's order. */
export const SURFACE_APPS = {
  web: ['pharmacy', 'clinic', 'insurer', 'ops', 'governance'],
  mobile: ['patient', 'courier'],
};
const SELECT_AUDIENCE = 'doctoli-select';
const SELECTION_TTL_SEC = 600;
const UNKNOWN_WEB_MESSAGE = "Ce numéro n'est lié à aucun compte professionnel DÔCTÔLI.";
export function createAuthService(app, sms) {
  const db = app.db;

  const otpHash = (phone, appName, code) => hmac(env.OTP_PEPPER, `${phone}:${appName}:${code}`);
  const refreshHash = (token) => sha256(token);

  function normalize(phone) {
    const p = normalizeGuineanPhone(phone);
    if (!p) throw Errors.invalidPhone();
    return p;
  }

  async function findStaffAccount(phone, appName) {
    const account = await db.account.findUnique({ where: { phone_app: { phone, app: appName } } });
    if (!account) throw Errors.unknownAccount(UNKNOWN_NUMBER_MESSAGES[appName]);
    if (!account.active) throw Errors.accountDisabled();
    return account;
  }

  async function requestOtp(phoneInput, appName, meta) {
    const phone = normalize(phoneInput);
    if (appName !== 'patient') await findStaffAccount(phone, appName);
    return sendCode(phone, appName, meta);
  }

  async function sendCode(phone, appName, meta) {
    const now = Date.now();
    const recent = await db.otpChallenge.findMany({
      where: { phone, app: appName, createdAt: { gte: new Date(now - 3_600_000) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const last = recent[0];
    if (last && now - last.createdAt.getTime() < RESEND_COOLDOWN_MS) {
      const wait = Math.ceil((RESEND_COOLDOWN_MS - (now - last.createdAt.getTime())) / 1000);
      throw Errors.tooManyRequests(`Patientez ${wait} s avant de demander un nouveau code.`);
    }
    if (recent.length >= MAX_OTP_PER_HOUR) throw Errors.tooManyRequests('Trop de codes demandés. Réessayez dans une heure.');

    const code = randomDigits(6);
    const challenge = await db.otpChallenge.create({
      data: { phone, app: appName, codeHash: otpHash(phone, appName, code), expiresAt: new Date(now + env.OTP_TTL_SEC * 1000), ip: meta.ip },
      select: { id: true },
    });
    try {
      // GSM-7 only (no Ô): one SMS part instead of a costlier UCS-2 message.
      await sms.send(phone, `DOCTOLI: votre code de connexion est ${code}. Valable ${Math.round(env.OTP_TTL_SEC / 60)} min. Ne le communiquez a personne.`);
    } catch (err) {
      // Free the cooldown so the user can retry at once.
      await db.otpChallenge.delete({ where: { id: challenge.id } }).catch(() => undefined);
      app.log.error({ err: err.message }, 'otp sms delivery failed');
      throw new AppError(503, 'sms_unavailable', "Envoi du SMS impossible pour le moment. Réessayez dans un instant.");
    }
    return { sent: true, to: maskPhone(phone), expiresInSec: env.OTP_TTL_SEC, retryAfterSec: RESEND_COOLDOWN_MS / 1000 };
  }

  async function verifyCode(phone, appName, code) {
    const challenge = await db.otpChallenge.findFirst({
      where: { phone, app: appName, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge || challenge.expiresAt < new Date()) throw Errors.otpExpired();
    if (challenge.attempts >= env.OTP_MAX_ATTEMPTS) throw Errors.otpLocked();

    const ok = (env.OTP_DEMO_ENABLED && code === DEMO_OTP_CODE) || safeEqual(challenge.codeHash, otpHash(phone, appName, code));
    if (!ok) {
      await db.otpChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
      throw challenge.attempts + 1 >= env.OTP_MAX_ATTEMPTS ? Errors.otpLocked() : Errors.wrongOtp();
    }
    // Single use, even under concurrent verifications.
    const consumed = await db.otpChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (consumed.count !== 1) throw Errors.otpExpired();
  }

  async function ensurePatientAccount(phone) {
    const existing = await db.account.findUnique({ where: { phone_app: { phone, app: 'patient' } } });
    if (existing) {
      if (!existing.active) throw Errors.accountDisabled();
      return existing;
    }
    return db.$transaction(async (t) => {
      const account = await t.account.create({ data: { phone, app: 'patient', role: 'patient' } });
      await t.patient.create({ data: { id: newId('pat'), accountId: account.id } });
      return account;
    });
  }

  async function claimsFor(account, sessionId) {
    const claims = { sub: account.id, sid: sessionId, app: account.app, role: account.role };
    if (account.establishmentId) claims.est = account.establishmentId;
    if (account.insurerId) claims.ins = account.insurerId;
    if (account.app === 'patient') {
      const patient = await db.patient.findUnique({ where: { accountId: account.id }, select: { id: true } });
      if (patient) claims.pat = patient.id;
    }
    if (account.app === 'courier') {
      const courier = await db.courier.findUnique({ where: { accountId: account.id }, select: { id: true } });
      if (!courier) throw Errors.unknownAccount(UNKNOWN_NUMBER_MESSAGES.courier);
      claims.cou = courier.id;
    }
    return claims;
  }

  async function sessionProfile(account, claims) {
    const idle = IDLE_TIMEOUT_MS[account.app];
    const base = {
      accountId: account.id,
      app: account.app,
      role: account.role,
      phone: maskPhone(account.phone),
      fullName: account.fullName,
      establishmentId: account.establishmentId,
      insurerId: account.insurerId,
      patientId: claims.pat ?? null,
      courierId: claims.cou ?? null,
      idleTimeoutSec: idle === null ? null : idle / 1000,
    };
    if (account.app === 'courier' && claims.cou) {
      const courier = await db.courier.findUnique({ where: { id: claims.cou }, select: { status: true } });
      return { ...base, courierStatus: courier?.status ?? null };
    }
    if (account.app !== 'patient' || !claims.pat) return base;
    const patient = await db.patient.findUnique({
      where: { id: claims.pat },
      select: { firstName: true, lastName: true, insuranceSkipped: true, member: { select: { status: true } }, _count: { select: { consents: true } } },
    });
    return {
      ...base,
      fullName: patient?.firstName ? `${patient.firstName} ${patient.lastName ?? ''}`.trim() : null,
      needsConsent: (patient?._count.consents ?? 0) === 0,
      needsProfile: !patient?.firstName,
      insurance: patient?.member ? patient.member.status : patient?.insuranceSkipped ? 'ignoree' : 'aucune',
    };
  }

  async function issueTokens(account, sessionId, refreshToken) {
    const claims = await claimsFor(account, sessionId);
    const accessToken = app.jwt.sign(claims);
    return {
      tokenType: 'Bearer',
      accessToken,
      expiresIn: env.ACCESS_TOKEN_TTL_SEC,
      refreshToken,
      session: await sessionProfile(account, claims),
    };
  }

  async function verifyOtp(phoneInput, appName, code, meta) {
    const phone = normalize(phoneInput);
    const account = appName === 'patient' ? null : await findStaffAccount(phone, appName);
    await verifyCode(phone, appName, code);
    const resolved = account ?? (await ensurePatientAccount(phone));
    return openSession(resolved, meta);
  }

  async function openSession(account, meta) {
    const refreshToken = randomToken(48);
    const session = await db.session.create({
      data: {
        accountId: account.id,
        app: account.app,
        refreshTokenHash: refreshHash(refreshToken),
        expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS),
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 255),
      },
    });
    return issueTokens(account, session.id, refreshToken);
  }

  // ───────────── Unified sign-in: one login per surface, the account decides the dashboard ─────────────

  async function surfaceAccounts(phone, surface) {
    const apps = SURFACE_APPS[surface];
    const rows = await db.account.findMany({
      where: { phone, app: { in: apps } },
      include: { establishment: { select: { name: true } }, insurer: { select: { name: true } }, courier: { select: { status: true } } },
    });
    const active = rows.filter((a) => a.active);
    if (rows.length > 0 && active.length === 0) throw Errors.accountDisabled();
    // A courier account whose Courier row is missing cannot sign in (claimsFor refuses it).
    return active
      .filter((a) => a.app !== 'courier' || a.courier)
      .sort((a, b) => apps.indexOf(a.app) - apps.indexOf(b.app));
  }

  /** The OTP challenge row needs one app; it is derived the same way at request and at verify. */
  function challengeApp(surface, accounts) {
    return surface === 'mobile' ? 'patient' : accounts[0].app;
  }

  function describe(a) {
    return {
      accountId: a.id,
      app: a.app,
      role: a.role,
      fullName: a.fullName,
      organisation: a.establishment?.name ?? a.insurer?.name ?? null,
      courierStatus: a.courier?.status ?? null,
    };
  }

  const selectionToken = (phone, surface) =>
    app.jwt.sign({ kind: 'select', phone, surface }, { aud: SELECT_AUDIENCE, expiresIn: SELECTION_TTL_SEC });

  function readSelectionToken(token, surface) {
    let payload;
    try {
      payload = app.jwt.verify(token, { allowedAud: SELECT_AUDIENCE });
    } catch {
      throw Errors.otpExpired();
    }
    if (payload.kind !== 'select' || payload.surface !== surface) throw Errors.unauthenticated();
    return payload.phone;
  }

  async function startSignIn(phoneInput, surface, meta) {
    const phone = normalize(phoneInput);
    const accounts = await surfaceAccounts(phone, surface);
    if (surface === 'web' && accounts.length === 0) throw Errors.unknownAccount(UNKNOWN_WEB_MESSAGE);
    return sendCode(phone, challengeApp(surface, accounts), meta);
  }

  /**
   * One account: signed in. Several: the client shows a picker and calls `selectAccount`.
   * None (mobile only): the client asks "patient or courier?" and calls `register`.
   */
  async function finishSignIn(phoneInput, surface, code, meta) {
    const phone = normalize(phoneInput);
    const accounts = await surfaceAccounts(phone, surface);
    if (surface === 'web' && accounts.length === 0) throw Errors.unknownAccount(UNKNOWN_WEB_MESSAGE);
    await verifyCode(phone, challengeApp(surface, accounts), code);
    if (accounts.length === 1) return { status: 'signed_in', ...(await openSession(accounts[0], meta)) };
    return {
      status: accounts.length === 0 ? 'choose_role' : 'choose_account',
      selectionToken: selectionToken(phone, surface),
      accounts: accounts.map(describe),
    };
  }

  async function selectAccount(token, surface, accountId, meta) {
    const phone = readSelectionToken(token, surface);
    const account = (await surfaceAccounts(phone, surface)).find((a) => a.id === accountId);
    if (!account) throw Errors.forbidden();
    return { status: 'signed_in', ...(await openSession(account, meta)) };
  }

  /** Mobile signup: the person says who they are. A courier waits for ops approval before going online. */
  async function register(token, as, fullName, meta) {
    const phone = readSelectionToken(token, 'mobile');
    if (as === 'patient') return { status: 'signed_in', ...(await openSession(await ensurePatientAccount(phone), meta)) };

    const name = fullName?.trim();
    if (!name) throw Errors.validation([{ path: ['fullName'], message: 'Nom complet obligatoire.' }]);
    const existing = await db.account.findUnique({ where: { phone_app: { phone, app: 'courier' } }, include: { courier: true } });
    if (existing) {
      if (!existing.active) throw Errors.accountDisabled();
      if (existing.courier) return { status: 'signed_in', ...(await openSession(existing, meta)) };
    }
    const account = await db.$transaction(async (t) => {
      const a = existing ?? (await t.account.create({ data: { phone, app: 'courier', role: 'coursier', fullName: name } }));
      await t.courier.create({ data: { id: newId('cou'), accountId: a.id, fullName: name, badgeCode: `C${randomDigits(7)}`, status: 'en_attente' } });
      return a;
    });
    return { status: 'signed_in', ...(await openSession(account, meta)) };
  }

  /** restoreSession: a stored refresh token gives a new pair, with no OTP. Tokens rotate on every use. */
  async function refresh(token) {
    const hash = refreshHash(token);
    const now = new Date();
    const session = await db.session.findUnique({ where: { refreshTokenHash: hash }, include: { account: true } });
    if (!session) {
      // A rotated-out token presented again means it was stolen: kill that session.
      const reused = await db.session.findFirst({ where: { previousTokenHash: hash, revokedAt: null } });
      if (reused) await db.session.update({ where: { id: reused.id }, data: { revokedAt: now, revokedReason: 'refresh_reuse' } });
      throw Errors.unauthenticated();
    }
    if (session.revokedAt) throw Errors.unauthenticated();
    if (!session.account.active) throw Errors.accountDisabled();
    if (session.expiresAt < now || isIdleExpired(session.app, session.lastSeenAt, now)) {
      await db.session.update({ where: { id: session.id }, data: { revokedAt: now, revokedReason: 'expired' } });
      throw Errors.sessionExpired();
    }
    const next = randomToken(48);
    const rotated = await db.session.updateMany({
      where: { id: session.id, refreshTokenHash: hash, revokedAt: null },
      data: { refreshTokenHash: refreshHash(next), previousTokenHash: hash, lastSeenAt: now },
    });
    if (rotated.count !== 1) throw Errors.unauthenticated();
    return issueTokens(session.account, session.id, next);
  }

  async function logout(sessionId) {
    await db.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'logout' } });
    return { signedOut: true };
  }

  async function me(accountId, sessionId) {
    const account = await db.account.findUniqueOrThrow({ where: { id: accountId } });
    return sessionProfile(account, await claimsFor(account, sessionId));
  }

  return { requestOtp, verifyOtp, refresh, logout, me, startSignIn, finishSignIn, selectAccount, register };
}
