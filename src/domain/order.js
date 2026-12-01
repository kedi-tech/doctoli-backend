/**
 * Order state machine (§5.1). Every status change in the server goes through
 * `assertTransitionFor`; nothing writes a status directly.
 */
export const ORDER_STATUSES = [
  'EN_ATTENTE',
  'EN_ATTENTE_ACCORD',
  'PREPARE',
  'EN_COURS_DE_LIVRAISON',
  'LIVRE',
  'LIVRAISON_ECHOUEE',
  'REJETEE_PHARMACIE',
  'ANNULEE_PATIENT',
  'EXPIREE',
  'ECHEC_PAIEMENT',
  'RETOURNEE',
];
const GENERIC = {
  EN_ATTENTE: ['EN_ATTENTE_ACCORD', 'PREPARE', 'REJETEE_PHARMACIE', 'ANNULEE_PATIENT', 'EXPIREE', 'ECHEC_PAIEMENT'],
  EN_ATTENTE_ACCORD: ['EN_ATTENTE', 'REJETEE_PHARMACIE', 'ANNULEE_PATIENT', 'EXPIREE'],
  PREPARE: ['EN_COURS_DE_LIVRAISON', 'ANNULEE_PATIENT'],
  EN_COURS_DE_LIVRAISON: ['LIVRE', 'LIVRAISON_ECHOUEE'],
  LIVRAISON_ECHOUEE: ['EN_COURS_DE_LIVRAISON', 'RETOURNEE'],
  LIVRE: [],
  REJETEE_PHARMACIE: [],
  ANNULEE_PATIENT: [],
  EXPIREE: [],
  ECHEC_PAIEMENT: [],
  RETOURNEE: [],
};

export const TERMINAL_STATUSES = ORDER_STATUSES.filter((s) => GENERIC[s].length === 0);

export function isTerminal(status) {
  return GENERIC[status].length === 0;
}

/** Generic table only. `PREPARE → LIVRE` is never here. */
export function canTransition(from, to) {
  return GENERIC[from].includes(to);
}

/** Fulfilment-aware rule: retrait goes PREPARE → LIVRE, livraison must go through the courier. */
export function canTransitionFor(fulfilment, from, to) {
  if (from === 'PREPARE') {
    if (fulfilment === 'retrait') {
      if (to === 'LIVRE') return true;
      if (to === 'EN_COURS_DE_LIVRAISON') return false;
    } else if (to === 'LIVRE') {
      return false;
    }
  }
  if (fulfilment === 'retrait' && (to === 'EN_COURS_DE_LIVRAISON' || to === 'LIVRAISON_ECHOUEE' || to === 'RETOURNEE')) {
    return false;
  }
  return canTransition(from, to);
}

export class InvalidTransitionError extends Error {
  constructor(from, to, fulfilment) {
    super(`Invalid transition ${from} -> ${to} (${fulfilment})`);
    this.name = 'InvalidTransitionError';
    this.from = from;
    this.to = to;
    this.fulfilment = fulfilment;
  }
}

export function assertTransitionFor(fulfilment, from, to) {
  if (!canTransitionFor(fulfilment, from, to)) throw new InvalidTransitionError(from, to, fulfilment);
}

/** French message shown to users; the English error text is never exposed (§7). */
export const INVALID_TRANSITION_MESSAGE = "Cette action n'est pas possible dans l'état actuel de la commande.";
