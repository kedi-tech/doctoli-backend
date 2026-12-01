export const APPS = ['patient', 'pharmacy', 'courier', 'clinic', 'ops', 'governance', 'insurer'];
export const ROLES_BY_APP = {
  patient: ['patient'],
  pharmacy: ['pharmacien'],
  courier: ['coursier'],
  clinic: ['medecin', 'accueil'],
  ops: ['AGENT', 'SUPERVISEUR'],
  governance: ['owner', 'administrator', 'reader'],
  insurer: ['agent_sinistres', 'admin_assureur'],
};
export function isRoleOfApp(app, role) {
  return (ROLES_BY_APP[app]).includes(role);
}

/** Refusal shown when a number has no account in a staff app (§3 "Unknown number"). */
export const UNKNOWN_NUMBER_MESSAGES = {
  pharmacy: "Ce numéro n'est pas enregistré comme pharmacien.",
  courier: "Ce numéro n'est pas enregistré comme coursier.",
  clinic: "Ce numéro n'est pas enregistré dans un établissement de santé.",
  ops: "Ce numéro n'est pas enregistré dans l'équipe d'exploitation.",
  governance: "Ce numéro n'est pas enregistré dans l'équipe de direction.",
  insurer: "Ce numéro n'est pas enregistré chez un assureur.",
};
