// Exercise the distributed validator outside the checkout: no node_modules,
// schema files or player libraries are available beside the generated script.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeWorkout } from '../demo/share.js';

export async function checkCli() {
  const root = new URL('../', import.meta.url);
  const dir = mkdtempSync(join(tmpdir(), 'pwf-validator-'));
  const script = join(dir, 'pwf.mjs');
  let count = 0;
  copyFileSync(new URL('skills/portable-workout-format/scripts/pwf.mjs', root), script);
  const run = (command, input, valid) => {
    const result = spawnSync(process.execPath, [script, command, '-'], { input, encoding: 'utf8', cwd: dir });
    assert.ifError(result.error);
    assert.equal(result.status, valid ? 0 : 1, result.stderr);
    if (!valid) {
      assert.equal(result.stdout, '', 'A failed check must never print a success or play link');
      assert.ok(result.stderr.trim(), 'A failed check must explain the problem');
    }
    count++;
    return result;
  };
  try {
    const manifest = JSON.parse(readFileSync(new URL('conformance/manifest.json', root), 'utf8'));
    for (const c of manifest.cases) {
      const json = readFileSync(new URL(`conformance/cases/${c.id}.pwf.json`, root), 'utf8');
      assert.equal(run('check', json, true).stdout, 'valid\n');
      const result = run('link', json, true);
      assert.ok(result.stdout.startsWith('https://portableworkout.org/play/#w='));
      assert.deepEqual(await decodeWorkout(result.stdout.trim().split('#w=')[1]), JSON.parse(json));
    }
    for (const c of manifest.invalid) {
      const json = readFileSync(new URL(`conformance/invalid/${c.id}.pwf.json`, root), 'utf8');
      for (const command of ['check', 'link']) {
        const result = run(command, json, false);
        assert.ok(result.stderr.includes(c.path), `${c.id}: no error at ${c.path}`);
      }
    }
    const minimal = { pwf: '0.1', name: 'Minimal', plan: { type: 'work' } };
    // Empty or missing optional fields and nested required fields differ.
    run('check', JSON.stringify(minimal), true);
    for (const plan of [{ type: 'task' }, { type: 'block', children: [{ type: 'work' }] }]) {
      run('check', JSON.stringify({ ...minimal, plan }), true);
    }
    const broken = [
      '{', 'null', '[]', ' '.repeat(1024 * 1024 + 1),
      JSON.stringify({ ...minimal, plan: { type: 'block' } }),
      JSON.stringify({ ...minimal, plan: { type: 'exercise' } }),
      JSON.stringify({ ...minimal, created: '2026-02-30T12:00:00Z' }),
      JSON.stringify({ ...minimal, authors: [{ name: 'Coach', url: 'not a URI' }] }),
    ];
    for (const json of broken) {
      run('check', json, false);
      run('link', json, false);
    }
    for (const args of [[], ['check'], ['link', 'missing.json']]) {
      const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', cwd: dir });
      assert.ifError(result.error);
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, '');
      count++;
    }
    return count;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
