export function createPharmacyController(s) {
  return {
    listQueue: (r) => s.listQueue(r.user, r.query.status),
    getOrder: (r) => s.getOrder(r.user, r.params.id),
    recordPrescriptionView: (r) => s.recordPrescriptionView(r.user, r.params.id, r.ip),
    prescriptionImage: async (r, reply) => {
      const file = await s.prescriptionImage(r.user, r.params.id, r.ip);
      return reply.type(file.mime).header('Content-Disposition', 'inline').send(file.bytes);
    },
    saveQuoteLines: (r) => s.saveQuoteLines(r.user, r.params.id, r.body),
    sendQuote: (r) => s.sendQuote(r.user, r.params.id),
    confirmDirectOrder: (r) => s.confirmDirectOrder(r.user, r.params.id),
    rejectOrder: (r) => s.rejectOrder(r.user, r.params.id, r.body.reason),
    requestAttestation: (r) => s.requestAttestation(r.user, r.params.id, r.body.clinicId),
    markPrepared: (r) => s.markPrepared(r.user, r.params.id),
    handOverToCourier: (r) => s.handOverToCourier(r.user, r.params.id, r.body.badge),
    handOverRetrait: (r) => s.handOverRetrait(r.user, r.params.id, r.body),
    listInvoices: (r) => s.listInvoices(r.user),
    listCatalogue: (r) => s.listCatalogue(r.user),
    setStock: (r) => s.setStock(r.user, r.params.itemId, r.body.inStock),
    setQuantity: (r) => s.setQuantity(r.user, r.params.itemId, r.body.quantity),
    listProposals: (r) => s.listProposals(r.user),
    proposeMedicine: (r) => s.proposeMedicine(r.user, r.body),
    setPrice: (r) => s.setPrice(r.user, r.params.itemId, r.body.unitPrice),
    getCounterStatus: (r) => s.getCounterStatus(r.user),
    setCounterStatus: (r) => s.setCounterStatus(r.user, r.body),
    insurerScores: (r) => s.insurerScores(r.user),
  };
}
