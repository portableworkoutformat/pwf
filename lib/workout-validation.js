// Browser API. tools/build.mjs bundles this with the schema and the player's
// semantic/timeline checks into one importable module, with no dependencies.
import { validateDocument, describeProblems } from './validate.js';

const MAX_BYTES = 1024 * 1024;

/** Accept JSON text or a JSON-compatible object; return { valid, problems }. */
export function validateWorkout(input) {
  try {
    const text = typeof input === 'string' ? input : JSON.stringify(input);
    if (typeof text !== 'string') throw new Error('Expected workout JSON text or an object.');
    if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
      throw new Error('The workout is larger than PWF allows (1 MiB).');
    }
    // Use the JSON representation for object inputs too, so the result applies
    // to the document that will actually be shared in a file or link.
    const doc = JSON.parse(text);
    return validateDocument(doc);
  } catch (error) {
    return { valid: false, problems: [{ path: '', message: error.message }] };
  }
}

export { describeProblems };
