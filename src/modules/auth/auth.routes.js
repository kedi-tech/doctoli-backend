import { env } from '../../config/env.js';
import { createSmsSender } from '../../integrations/sms.js';
import { createAuthService } from './auth.service.js';
import { createAuthController } from './auth.controller.js';
import { refreshBody, requestOtpBody, signInRegisterBody, signInRequestBody, signInSelectBody, signInVerifyBody, verifyOtpBody } from './auth.schemas.js';

const tags = ['Auth'];

const authRoutes = async (app) => {
  const controller = createAuthController(createAuthService(app, createSmsSender(app.log)));

  app.post('/otp/request', {
    schema: { tags, summary: 'Demander un code SMS (requestOtp)', security: [], body: requestOtpBody },
    config: { rateLimit: { max: env.OTP_DEMO_ENABLED ? 100 : 5, timeWindow: '1 minute' } },
    handler: (req) => controller.requestOtp(req),
  });

  app.post('/otp/verify', {
    schema: { tags, summary: 'Vérifier le code et ouvrir une session (verifyOtp)', security: [], body: verifyOtpBody },
    config: { rateLimit: { max: env.OTP_DEMO_ENABLED ? 100 : 10, timeWindow: '1 minute' } },
    handler: (req) => controller.verifyOtp(req),
  });

  // Unified clients (staff web PWA, patient/courier mobile app): no `app`, the account found decides.
  app.post('/sign-in/request', {
    schema: { tags, summary: 'Connexion unifiée — envoyer le code (surface web ou mobile)', security: [], body: signInRequestBody },
    config: { rateLimit: { max: env.OTP_DEMO_ENABLED ? 100 : 5, timeWindow: '1 minute' } },
    handler: (req) => controller.startSignIn(req),
  });

  app.post('/sign-in/verify', {
    schema: { tags, summary: 'Connexion unifiée — vérifier le code ; session, choix du compte ou choix du rôle', security: [], body: signInVerifyBody },
    config: { rateLimit: { max: env.OTP_DEMO_ENABLED ? 100 : 10, timeWindow: '1 minute' } },
    handler: (req) => controller.finishSignIn(req),
  });

  app.post('/sign-in/select', {
    schema: { tags, summary: 'Connexion unifiée — ouvrir la session du compte choisi', security: [], body: signInSelectBody },
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    handler: (req) => controller.selectAccount(req),
  });

  app.post('/sign-in/register', {
    schema: { tags, summary: 'Inscription mobile — patient, ou coursier en attente de validation', security: [], body: signInRegisterBody },
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    handler: (req) => controller.register(req),
  });

  app.post('/refresh', {
    schema: { tags, summary: 'Restaurer la session sans OTP (restoreSession), rotation du refresh token', security: [], body: refreshBody },
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    handler: (req) => controller.refresh(req),
  });

  app.post('/logout', {
    schema: { tags, summary: 'Se déconnecter (signOut)' },
    onRequest: app.authenticate,
    handler: (req) => controller.logout(req),
  });

  app.get('/me', {
    schema: { tags, summary: 'Session courante' },
    onRequest: app.authenticate,
    handler: (req) => controller.me(req),
  });
};

export default authRoutes;
