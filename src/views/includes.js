/** Shared Prisma includes, so every projection receives the same shape. */
export const orderInclude = {
  lines: { orderBy: { position: 'asc' } },
  events: { orderBy: { at: 'asc' } },
  pharmacy: { select: { id: true, name: true, commune: true, address: true, phone: true, lat: true, lng: true } },
  courier: { select: { id: true, fullName: true, badgeCode: true } },
  beneficiary: { select: { id: true, fullName: true, relation: true, coverageRateBps: true } },
  member: { select: { id: true, insurerId: true, memberNumber: true, policyNumber: true, holderName: true, insurer: { select: { id: true, name: true } } } },
  prescription: true,
  patient: { select: { id: true, firstName: true, lastName: true } },
  attestations: { orderBy: { createdAt: 'desc' } },
};
export const claimInclude = {
  establishment: { select: { id: true, name: true, kind: true, commune: true } },
  member: { select: { id: true, holderName: true, memberNumber: true, policyNumber: true, companyId: true } },
  beneficiary: { select: { id: true, fullName: true, relation: true } },
};
export const memberInclude = {
  beneficiaries: true,
  insurer: { select: { id: true, name: true } },
  company: { select: { id: true, name: true } },
};
