export function createCourierController(s) {
  return {
    goOnline: (r) => s.setOnline(r.user, true, r.body?.location),
    goOffline: (r) => s.setOnline(r.user, false),
    listOffers: (r) => s.listOffers(r.user),
    acceptOffer: (r) => s.acceptOffer(r.user, r.params.id),
    declineOffer: (r) => s.declineOffer(r.user, r.params.id),
    listMissions: (r) => s.listMissions(r.user),
    getMission: (r) => s.getMission(r.user, r.params.id),
    listCompletedToday: (r) => s.listCompletedToday(r.user),
    submitScan: (r) => s.submitScan(r.user, r.body),
    syncQueuedScans: (r) => s.syncQueuedScans(r.user, r.body.scans),
    reportArrival: (r) => s.reportArrival(r.user, r.params.id, r.body.location),
    reportFailedDelivery: (r) => s.reportFailedDelivery(r.user, r.params.id, r.body),
    getWallet: (r) => s.getWallet(r.user),
    requestPayout: (r) => s.requestPayout(r.user),
    getBadge: (r) => s.getBadge(r.user),
  };
}
