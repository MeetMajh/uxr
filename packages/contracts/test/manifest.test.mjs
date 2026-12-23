import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateResourceManifest } from '../dist/index.js';

// Structural contract tests. The API repeats these policy checks at launch time.
const manifest = JSON.parse(await readFile(new URL('../../../examples/manifests/neon-runner.json', import.meta.url), 'utf8'));
test('sample manifest declares approved rights before availability', () => {
  assert.equal(manifest.availability, 'available');
  assert.equal(manifest.rights.status, 'approved');
  assert.equal(manifest.rights.basis, 'original_content');
});
test('manifest validator accepts the approved sample and rejects unsafe availability', () => {
  assert.deepEqual(validateResourceManifest(manifest), []);
  const invalid = structuredClone(manifest);
  invalid.rights.status = 'pending_review';
  assert.ok(validateResourceManifest(invalid).some((error) => error.includes('rights status')));
});
test('resource manifest is platform neutral', () => {
  assert.equal(manifest.schemaVersion, '1.0');
  assert.ok(manifest.execution.adapter);
  assert.ok(manifest.delivery.mode);
  assert.ok(manifest.interaction);
});
