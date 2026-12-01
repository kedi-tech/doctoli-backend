export function createClinicController(s) {
  return {
    verifyMemberQr: (r) => s.verifyMemberQr(r.user, r.body.qr),
    listActs: (r) => s.listActs(r.user),
    upsertAct: (r) => s.upsertAct(r.user, r.body),
    issueCareVoucher: (r) => s.issueCareVoucher(r.user, r.body.qr, r.body.act),
    listVouchers: (r) => s.listVouchers(r.user, r.query),
    useVoucher: (r) => s.useVoucher(r.user, r.params.id),
    cancelVoucher: (r) => s.cancelVoucher(r.user, r.params.id),
    listConsultations: (r) => s.listConsultations(r.user, r.query.status),
    getConsultation: (r) => s.getConsultation(r.user, r.params.id),
    triage: (r) => s.triage(r.user, r.params.id, r.body),
    reply: (r) => s.reply(r.user, r.params.id, r.body),
    createPrescription: (r) => s.createPrescription(r.user, r.body),
    listAttestations: (r) => s.listAttestations(r.user),
    decideAttestation: (r) => s.decideAttestation(r.user, r.params.id, r.body.approved),
  };
}
