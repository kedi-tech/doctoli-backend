export function createOpsController(s) {
  return {
    listOrders: (r) => s.listOrders(r.query),
    getOrder: (r) => s.getOrder(r.params.id),
    relaunchPharmacy: (r) => s.relaunchPharmacy(r.user, r.params.id),
    reassignPharmacy: (r) => s.reassignPharmacy(r.user, r.params.id, r.body.pharmacyId),
    assignCourier: (r) => s.assignCourier(r.user, r.params.id, r.body.courierId),
    relaunchDelivery: (r) => s.relaunchDelivery(r.user, r.params.id),
    returnOrder: (r) => s.returnOrder(r.user, r.params.id, r.body.reason),
    refund: (r) => s.refund(r.user, r.params.id, r.body.amount, r.body.reason),
    cancel: (r) => s.cancel(r.user, r.params.id, r.body.reason),
    listDeliveries: () => s.listDeliveries(),
    listCouriers: () => s.listCouriers(),
    approveCourier: (r) => s.reviewCourier(r.user, r.params.id, 'approve'),
    refuseCourier: (r) => s.reviewCourier(r.user, r.params.id, 'refuse'),
    listIncidents: (r) => s.listIncidents(r.query.status),
    createIncident: (r) => s.createIncident(r.user, r.body),
    resolveIncident: (r) => s.resolveIncident(r.user, r.params.id, r.body.resolution),
    listRefunds: () => s.listRefunds(),
  };
}
