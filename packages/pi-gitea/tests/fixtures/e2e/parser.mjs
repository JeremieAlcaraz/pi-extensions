// Défaut volontaire et borné de fixture ; jamais code de production.
export function parseRecord(text) {
  return JSON.parse(text);
}
export function parseBoundedRecord(text, maxBytes = 16) {
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new RangeError('INPUT_TOO_LARGE');
  return JSON.parse(text);
}
