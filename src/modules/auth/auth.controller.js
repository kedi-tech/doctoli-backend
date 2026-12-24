export function createAuthController(service) {
  const meta = (req) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });
  return {
    requestOtp: (req) => service.requestOtp(req.body.phone, req.body.app, meta(req)),
    verifyOtp: (req) => service.verifyOtp(req.body.phone, req.body.app, req.body.code, meta(req)),
    refresh: (req) => service.refresh(req.body.refreshToken),
    logout: (req) => service.logout(req.user.sessionId),
    me: (req) => service.me(req.user.accountId, req.user.sessionId),
    startSignIn: (req) => service.startSignIn(req.body.phone, req.body.surface, meta(req)),
    finishSignIn: (req) => service.finishSignIn(req.body.phone, req.body.surface, req.body.code, meta(req)),
    selectAccount: (req) => service.selectAccount(req.body.selectionToken, req.body.surface, req.body.accountId, meta(req)),
    register: (req) => service.register(req.body.selectionToken, req.body.as, req.body.fullName, meta(req)),
  };
}
