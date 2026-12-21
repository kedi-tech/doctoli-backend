/** A pharmacy's proposal, as its author and the governance reviewer see it. */
export function toMedicineProposalView(p) {
  return {
    id: p.id,
    name: p.name,
    form: p.form,
    dispensingClass: p.dispensingClass,
    unitPrice: p.unitPrice,
    quantity: p.quantity,
    status: p.status,
    reason: p.reason,
    createdAt: p.createdAt.toISOString(),
    decidedAt: p.decidedAt?.toISOString() ?? null,
  };
}
