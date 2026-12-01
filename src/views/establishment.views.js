/** Public card of an establishment (patient map, lists). No governance data. */
export function establishmentPublicView(e, extra = {}) {
  return {
    id: e.id,
    kind: e.kind,
    name: e.name,
    commune: e.commune,
    address: e.address,
    location: { lat: e.lat, lng: e.lng },
    phone: e.phone,
    specialties: e.specialties,
    weeklyHours: e.weeklyHours,
    onDutyUntil: e.onDutyUntil?.toISOString() ?? null,
    counterStatus: e.kind === 'pharmacie' ? e.counterStatus : null,
    ...extra,
  };
}
