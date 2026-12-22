/**
 * Validate a snapshot JSON (stdin) with the frontend's real runtime validator.
 * Usage: node --experimental-strip-types scripts/validate_frontend.mjs < snapshot.json
 * Reads frontend/src/services/liveContract.ts directly. Does not modify frontend files.
 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const validatorPath = path.resolve(here, '..', '..', 'frontend', 'src', 'services', 'liveContract.ts');
const mod = await import(pathToFileURL(validatorPath).href);

let body = '';
for await (const chunk of process.stdin) body += chunk;
if (!body.trim()) {
  console.error('No snapshot JSON provided on stdin.');
  process.exit(2);
}
let parsed;
try {
  parsed = JSON.parse(body);
} catch (error) {
  console.error(`Invalid JSON: ${error.message}`);
  process.exit(2);
}
const result = mod.validateSnapshot(parsed);
if (!result.ok) {
  console.error(`Frontend validateSnapshot rejected the snapshot: ${result.error}`);
  process.exit(1);
}
console.log('Frontend validateSnapshot: OK');
