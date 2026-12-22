/**
 * User-facing errors (§7): a stable machine `code` and a French `message`
 * shown verbatim by the apps.
 */
export class AppError extends Error {
  /**
   * @param {number} statusCode HTTP status
   * @param {string} code stable machine code
   * @param {string} message French message shown to the user
   * @param {unknown} [details]
   */
  constructor(statusCode, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const Errors = {
  // 400
  validation: (details) => new AppError(400, 'validation_error', 'Requête invalide. Vérifiez les champs saisis.', details),
  invalidPhone: () => new AppError(400, 'invalid_phone', 'Numéro invalide : 9 chiffres commençant par 6.'),
  idempotencyKeyRequired: () => new AppError(400, 'idempotency_key_required', "En-tête Idempotency-Key obligatoire pour cette opération."),
  rejectionCodeRequired: () => new AppError(400, 'rejection_code_required', 'Un motif de rejet est obligatoire.'),
  reasonRequired: () => new AppError(400, 'reason_required', 'Un motif est obligatoire.'),
  authorisationNumberRequired: () => new AppError(400, 'authorisation_number_required', "Un numéro d'accord est obligatoire."),
  amountExceedsClaim: () => new AppError(400, 'amount_exceeds_claim', 'Le montant validé ne peut pas dépasser le montant réclamé.'),
  deliveryAddressRequired: () => new AppError(400, 'delivery_address_required', 'Une adresse de livraison est obligatoire.'),
  // 401
  unauthenticated: () => new AppError(401, 'unauthenticated', 'Session absente ou invalide. Reconnectez-vous.'),
  sessionExpired: () => new AppError(401, 'session_expired', 'Session expirée. Reconnectez-vous.'),
  wrongOtp: () => new AppError(401, 'wrong_otp', 'Code incorrect.'),
  otpExpired: () => new AppError(401, 'otp_expired', 'Code expiré. Demandez un nouveau code.'),
  otpLocked: () => new AppError(429, 'otp_locked', 'Trop de tentatives. Demandez un nouveau code.'),
  // 403
  forbidden: (message = "Vous n'avez pas accès à cette ressource.") => new AppError(403, 'forbidden', message),
  consentRequired: () => new AppError(403, 'consent_required', 'Votre consentement est requis avant de continuer.'),
  adminOnly: () => new AppError(403, 'admin_only', "Réservé à l'administrateur assureur."),
  supervisorOnly: (message = 'Réservé au superviseur.') => new AppError(403, 'supervisor_only', message),
  rightsNotVerified: () => new AppError(403, 'rights_not_verified', 'Droits non vérifiés : prise en charge impossible.'),
  outOfNetwork: (insurer) => new AppError(403, 'out_of_network', `Cet établissement n'est pas dans le réseau de ${insurer}.`),
  accountDisabled: () => new AppError(403, 'account_disabled', 'Ce compte est désactivé.'),
  courierPending: () => new AppError(403, 'courier_pending', 'Votre compte coursier attend la validation de l’équipe DÔCTÔLI.'),
  courierRefused: () => new AppError(403, 'courier_refused', 'Votre inscription comme coursier a été refusée.'),
  // 404
  notFound: (what = 'Ressource') => new AppError(404, 'not_found', `${what} introuvable.`),
  unknownAccount: (message) => new AppError(404, 'unknown_account', message),
  unknownBeneficiary: () => new AppError(404, 'unknown_beneficiary', 'Bénéficiaire inconnu pour cet assuré.'),
  // 409
  invalidTransition: () => new AppError(409, 'invalid_transition', "Cette action n'est pas possible dans l'état actuel de la commande."),
  conflict: (code, message) => new AppError(409, code, message),
  idempotencyInProgress: () => new AppError(409, 'idempotency_in_progress', 'Cette opération est déjà en cours de traitement.'),
  idempotencyMismatch: () => new AppError(422, 'idempotency_key_reused', 'Cette clé Idempotency-Key a déjà servi pour une autre requête.'),
  nothingToSettle: () => new AppError(409, 'nothing_to_settle', 'Aucune réclamation validée à régler.'),
  nothingToWithdraw: () => new AppError(409, 'nothing_to_withdraw', 'Aucun gain à retirer.'),
  wrongOrderCode: (forCourier = false) =>
    new AppError(400, 'wrong_order_code', forCourier ? 'Ce code ne correspond pas à cette course.' : 'Ce code ne correspond pas à cette commande.'),
  // 422
  business: (code, message, details) => new AppError(422, code, message, details),
  // 429
  tooManyRequests: (message = 'Trop de requêtes. Réessayez dans un instant.') => new AppError(429, 'too_many_requests', message),
};
