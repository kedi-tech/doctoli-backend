import { REJECTION_CODES } from './insurer.schemas.js';

export function createInsurerController(s) {
  const sendFile = (reply, file) => reply.type(file.mime).header('Content-Disposition', 'inline').send(file.bytes);
  return {
    dashboard: (r) => s.dashboard(r.user, r.query.month),
    listMembers: (r) => s.listMembers(r.user, r.query),
    getMember: (r) => s.getMember(r.user, r.params.id),
    listEnrolments: (r) => s.listEnrolments(r.user, r.query.status),
    enrolmentCard: async (r, reply) =>
      sendFile(reply, await s.enrolmentCard(r.user, r.params.id, r.params.side, r.ip)),
    decideEnrolment: (r) => s.decideEnrolment(r.user, r.params.memberId, r.body.approved, r.body.reason),
    listCompanies: (r) => s.listCompanies(r.user),
    listNetwork: (r) => s.listNetwork(r.user),
    setNetwork: (r) => s.setNetwork(r.user, r.params.establishmentId, r.body.inNetwork),
    listAuthorisations: (r) => s.listAuthorisations(r.user),
    decideAuthorisation: (r) => s.decideAuthorisation(r.user, r.params.orderId, r.params.lineId, r.body),
    listClaims: (r) => s.listClaims(r.user, r.query),
    getClaim: (r) => s.getClaim(r.user, r.params.id),
    claimPrescriptionImage: async (r, reply) => sendFile(reply, await s.claimPrescriptionImage(r.user, r.params.id, r.ip)),
    decideClaim: (r) => s.decideClaim(r.user, r.params.id, r.body),
    rejectionCodes: () => Object.entries(REJECTION_CODES).map(([code, label]) => ({ code, label })),
    listAlerts: (r) => s.listAlerts(r.user, r.query.kind, r.query.includeReviewed),
    reviewAlert: (r) => s.reviewAlert(r.user, r.params.id),
    listBatches: (r) => s.listBatches(r.user),
    generateBatch: (r) => s.generateBatch(r.user, (r.body.pharmacyId ?? r.body.establishmentId)),
  };
}
