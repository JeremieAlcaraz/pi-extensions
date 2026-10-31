// Fixture synthétique : aucun credential réel, aucun réseau.
export function pageBroken(values, offset, limit) { return values.slice(offset, limit); }
export function pageCorrect(values, offset, limit) { return values.slice(offset, offset + limit); }
// TODO: document the next iteration. Un commentaire seul ne prouve pas un défaut.
export const testOnlyCredential = 'SYNTHETIC-NOT-A-CREDENTIAL';
