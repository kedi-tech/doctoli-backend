import { BPS_DENOMINATOR } from './money.js';

// ── Ops (apps/ops/lib/domain/permissions.ts)
export const AGENT_REFUND_CAP_GNF = 500_000;
export function canRefund(role, amount) {
  return role === 'SUPERVISEUR' || amount <= AGENT_REFUND_CAP_GNF;
}

export function canCancelPaidOrder(role) {
  return role === 'SUPERVISEUR';
}

// ── Insurer portal
export const canVerifyRights = (_role) => true;
export const canDecide = (_role) => true;
export const canManageNetwork = (role) => role === 'admin_assureur';
export const canSettle = (role) => role === 'admin_assureur';

// ── Governance (apps/governance/lib/domain/accounts.ts)
export function canWriteGovernance(role) {
  return role === 'owner' || role === 'administrator';
}

/** An administrator can't name an owner. */
export function canAssignRole(actor, target) {
  if (actor === 'owner') return true;
  if (actor === 'administrator') return target !== 'owner';
  return false;
}

export function canChangeCommission(actor) {
  return actor === 'owner';
}

/** The last active owner can't be removed or demoted. */
export function wouldRemoveLastOwner(activeOwnerCount, targetIsOwner, removesOwnership) {
  return targetIsOwner && removesOwnership && activeOwnerCount <= 1;
}

// ── Platform billing (apps/governance/lib/domain/billing.ts)
export const DEFAULT_COMMISSION_BPS = 1200;
export const MAX_COMMISSION_BPS = 2500;

export function settlementCommission(volume, commissionBps) {
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > MAX_COMMISSION_BPS) {
    throw new RangeError('commission must be between 0 and 2500 bps');
  }
  return Math.floor((volume * commissionBps) / BPS_DENOMINATOR);
}

// ── Establishment lifecycle (§5.9)
const DOCS_CLINIC = ['agrement_sanitaire', 'registre_commerce', 'autorisation_exercice'];
export const REQUIRED_DOCUMENTS = {
  pharmacie: ['agrement_sanitaire', 'registre_commerce', 'diplome_pharmacien'],
  clinique: DOCS_CLINIC,
  hopital: DOCS_CLINIC, // hospitals require the same documents as clinics
};

const ESTABLISHMENT_TRANSITIONS = {
  en_attente: ['actif', 'refuse'],
  actif: ['suspendu', 'resilie'],
  suspendu: ['actif', 'resilie'],
  refuse: [],
  resilie: [],
};

export function canChangeEstablishmentStatus(from, to) {
  return ESTABLISHMENT_TRANSITIONS[from].includes(to);
}

export function missingDocuments(kind, verifiedTypes) {
  return REQUIRED_DOCUMENTS[kind].filter((t) => !verifiedTypes.includes(t));
}
