// Run the public module with browser-standard globals only. No Node APIs,
// package loader or access to the checkout are available to the validator.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

export function checkBrowser() {
  const root = new URL('../', import.meta.url);
  const source = readFileSync(new URL('lib/pwf-validator.generated.mjs', root), 'utf8');
  assert.ok(!/^import /m.test(source), 'The browser validator must not need external imports');
  const script = source.replace(/^export function /gm, 'function ').replace(/^export \{[^}]+\};$/gm, '');
  const { validateWorkout, describeProblems } = runInNewContext(
    `${script}\n({ validateWorkout, describeProblems });`, { TextEncoder }, { timeout: 10000 });
  const manifest = JSON.parse(readFileSync(new URL('conformance/manifest.json', root), 'utf8'));
  let count = 0;
  for (const c of manifest.cases) {
    const json = readFileSync(new URL(`conformance/cases/${c.id}.pwf.json`, root), 'utf8');
    for (const input of [json, JSON.parse(json)]) {
      const result = validateWorkout(input);
      assert.equal(result.valid, true, `${c.id}: ${describeProblems(result.problems)}`);
      assert.equal(result.problems.length, 0);
      count++;
    }
  }
  for (const c of manifest.invalid) {
    const json = readFileSync(new URL(`conformance/invalid/${c.id}.pwf.json`, root), 'utf8');
    const result = validateWorkout(json);
    assert.equal(result.valid, false, c.id);
    assert.ok(result.problems.some((p) => p.path === c.path), `${c.id}: no error at ${c.path}`);
    count++;
  }
  const minimal = { pwf: '0.1', name: 'Browser check', plan: { type: 'work' } };
  const cyclic = {}; cyclic.self = cyclic;
  for (const input of ['{', undefined, null, cyclic, ' '.repeat(1024 * 1024 + 1),
    { ...minimal, created: '2026-02-30T12:00:00Z' },
    { ...minimal, authors: [{ name: 'Coach', url: 'not a URI' }] }]) {
    const result = validateWorkout(input);
    assert.equal(result.valid, false);
    assert.ok(describeProblems(result.problems).length);
    count++;
  }
  return count;
}
