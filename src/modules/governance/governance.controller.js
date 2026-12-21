export function createGovernanceController(s) {
  return {
    dashboard: (r) => s.dashboard(r.query.period),
    listEstablishments: (r) => s.listEstablishments(r.query),
    getEstablishment: (r) => s.getEstablishment(r.params.id),
    createEstablishment: (r) => s.createEstablishment(r.user, r.body),
    addDocument: (r) => s.addDocument(r.user, r.params.id, r.body.type, r.body.file),
    decideDocument: (r) => s.decideDocument(r.user, r.params.id, r.params.docId, r.body.approved),
    setStatus: (r) => s.setStatus(r.user, r.params.id, r.body.status, r.body.reason),
    setCommission: (r) => s.setCommission(r.user, r.params.id, r.body.commissionBps),
    listProposals: (r) => s.listProposals(r.query.status),
    decideProposal: (r) => s.decideProposal(r.user, r.params.id, r.body),
    listAccounts: (r) => s.listAccounts(r.query),
    createAccount: (r) => s.createAccount(r.user, r.body),
    updateAccount: (r) => s.updateAccount(r.user, r.params.id, r.body),
    listSettlements: (r) => s.listSettlements(r.query.period),
    runSettlements: (r) => s.runSettlements(r.user, r.body.period),
    markSettlementPaid: (r) => s.markSettlementPaid(r.user, r.params.id),
    listAudit: (r) => s.listAudit(r.query),
  };
}
