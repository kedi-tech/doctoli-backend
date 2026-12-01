export function createAuthController(service) {
  const meta = (req) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });
  return {
    requestOtp: (req) => service.requestOtp(req.body.phone, req.body.app, meta(req)),
    verifyOtp: (req) => service.verifyOtp(req.body.phone, req.body.app, req.body.code, meta(req)),
    refresh: (req) => service.refresh(req.body.refreshToken),
    logout: (req) => service.logout(req.user.sessionId),
    me: (req) => service.me(req.user.accountId, req.user.sessionId),
  };
}
