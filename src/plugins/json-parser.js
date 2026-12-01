import fp from 'fastify-plugin';
import sjson from 'secure-json-parse';
import { AppError } from '../lib/errors.js';

/**
 * JSON body parser: rejects prototype poisoning (`__proto__`, `constructor`),
 * and accepts an empty body on action routes (POST without payload) instead of
 * failing on clients that always send `Content-Type: application/json`.
 */
export function parseJsonBody(raw) {
  if (raw.trim() === '') return undefined;
  try {
    return sjson.parse(raw, undefined, { protoAction: 'error', constructorAction: 'error' });
  } catch {
    throw new AppError(400, 'invalid_json', 'Corps JSON invalide.');
  }
}

export default fp(
  async (app) => {
    // JSON only: other media types get 415 instead of reaching validation as text.
    app.removeContentTypeParser(['application/json', 'text/plain']);
    app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
      try {
        done(null, parseJsonBody(body));
      } catch (err) {
        done(err, undefined);
      }
    });
  },
  { name: 'json-parser' },
);
