#!/usr/bin/env node
// Checks the conformance suite:
// - every case validates against the schema, and its timeline matches the
//   expected file and the hand-calculated total in the manifest;
// - every invalid case fails validation at the path the manifest names.
// It also checks the demo's examples: each validates and survives a round
// trip through the builder's model unchanged. The website's example workouts
// in examples/ each validate and play. And it checks the AI material:
// every workout in the skill's guide validates and plays, the guide's play
// links open valid workouts, the skill's schema matches, its link script
// produces links the player opens, and the browser validator
// (lib/validate.js) agrees with the schema on every case.
//
// `--write` regenerates the expected timelines from the draft expander.
// Review every changed file by hand before committing it.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { documentFromState, stateFromDocument } from '../demo/model.js';
import { decodeWorkout } from '../demo/share.js';
import { expandTimeline, followLane } from '../lib/timeline.js';
import { validateDocument } from '../lib/validate.js';
import { checkCli } from './check-cli.mjs';
import { checkBrowser } from './check-browser.mjs';

const root = new URL('../', import.meta.url);
const load = (rel) => JSON.parse(readFileSync(new URL(rel, root), 'utf8'));
const write = process.argv.includes('--write');

// strictRequired would reject `required` inside oneOf branches, which the
// schema uses to say "exactly one of these fields".
const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
addFormats(ajv);
const validate = ajv.compile(load('schema/pwf-0.1.schema.json'));
const manifest = load('conformance/manifest.json');

const failures = [];
const fail = (id, message, detail) => failures.push({ id, message, detail });

for (const c of manifest.cases) {
  const doc = load(`conformance/cases/${c.id}.pwf.json`);
  if (!validate(doc)) {
    fail(c.id, 'does not validate', validate.errors);
    continue;
  }
  if (!validateDocument(doc).valid) fail(c.id, 'lib/validate.js rejects it', validateDocument(doc).problems);
  const timeline = expandTimeline(doc);
  if (timeline.totalSeconds !== c.totalSeconds) {
    fail(c.id, `total is ${timeline.totalSeconds}, manifest says ${c.totalSeconds}`);
  }
  const file = `conformance/cases/${c.id}.timeline.json`;
  if (write) {
    writeFileSync(new URL(file, root), `${JSON.stringify(timeline, null, 2)}\n`);
  } else if (!isDeepStrictEqual(timeline, load(file))) {
    fail(c.id, `timeline differs from ${file}`);
  }
}

// Most invalid cases break the schema. Those marked "by": "validator" break a
// rule only a validator can check, such as a limit, so the schema accepts them.
for (const c of manifest.invalid) {
  const doc = load(`conformance/invalid/${c.id}.pwf.json`);
  if (c.by === 'validator') {
    if (!validate(doc)) fail(c.id, 'fails the schema, but should break only a validator rule', validate.errors);
  } else if (validate(doc)) {
    fail(c.id, 'validates, but should not');
  } else if (!validate.errors.some((e) => e.instancePath === c.path)) {
    fail(c.id, `no error at ${JSON.stringify(c.path)}`, validate.errors);
  }
  if (!validateDocument(doc).problems.some((p) => p.path === c.path)) {
    fail(c.id, `lib/validate.js reports no problem at ${JSON.stringify(c.path)}`);
  }
}

const examples = readdirSync(new URL('demo/examples/', root)).filter((f) => f.endsWith('.pwf.json'));
for (const file of examples) {
  const id = `demo/examples/${file}`;
  const doc = load(id);
  if (!validate(doc)) {
    fail(id, 'does not validate', validate.errors);
  } else if (!isDeepStrictEqual(documentFromState(stateFromDocument(doc)), doc)) {
    fail(id, 'changes when the builder opens and saves it');
  }
}

const skill = 'skills/portable-workout-format';
const guide = readFileSync(new URL(`${skill}/references/guide.md`, root), 'utf8');
const guideDocs = [...guide.matchAll(/```json\n([\s\S]*?)\n```/g)]
  .map((m, i) => [`guide.md workout ${i + 1}`, JSON.parse(m[1])])
  .filter(([, doc]) => doc.pwf);
if (guideDocs.length < 10) fail('guide.md', `has ${guideDocs.length} complete workouts; expected at least 10`);
for (const [id, doc] of guideDocs) {
  if (!validate(doc)) {
    fail(id, `"${doc.name}" does not validate`, validate.errors);
  } else if (!validateDocument(doc).valid) {
    fail(id, `"${doc.name}" fails lib/validate.js`, validateDocument(doc).problems);
  } else {
    expandTimeline(doc);
  }
}

// The guide's play links hold the plain JSON, the way AIs write them. Each must
// open a valid workout. So must a link as a browser hands it to the player,
// with quotes and spaces escaped and the bare % in "80% effort" left alone.
const guideLinks = [...guide.matchAll(/\]\((https:\/\/portableworkout\.org\/play\/#w=\{.*\})\)$/gm)].map((m) => m[1]);
if (!guideLinks.length) fail('guide.md', 'has no play link');
const escapedLink = '%7B%22pwf%22:%220.1%22,%22name%22:%2280%%20effort%22,%22plan%22:%7B%22type%22:%22block%22,%22children%22:[%7B%22type%22:%22rest%22,%22end%22:%7B%22time%22:5%7D%7D]%7D%7D';
for (const [id, data] of [...guideLinks.map((link, i) => [`guide.md link ${i + 1}`, link.split('#w=')[1]]), ['escaped link', escapedLink]]) {
  try {
    const doc = await decodeWorkout(data);
    if (!validateDocument(doc).valid) fail(id, 'holds an invalid workout', validateDocument(doc).problems);
    else if (id === 'escaped link' && doc.name !== '80% effort') fail(id, `decodes the name as ${JSON.stringify(doc.name)}`);
  } catch (error) {
    fail(id, `doesn't open: ${error.message}`);
  }
}

// The workouts in the website's examples gallery: each validates and plays,
// examples.json lists exactly the files in examples/, and the README's
// table links to each one.
const galleryEntries = load('examples/examples.json').examples;
for (const entry of galleryEntries) {
  for (const field of ['file', 'discipline', 'group']) {
    if (typeof entry[field] !== 'string' || !entry[field]) fail('examples/examples.json', `an entry has no ${field}`, entry);
  }
}
const gallery = galleryEntries.map((e) => e.file);
const galleryFiles = readdirSync(new URL('examples/', root)).filter((f) => f.endsWith('.pwf.json'));
const readme = readFileSync(new URL('README.md', root), 'utf8');
for (const file of galleryFiles.filter((f) => !gallery.includes(f))) fail(`examples/${file}`, 'is missing from examples/examples.json');
for (const file of gallery) {
  const id = `examples/${file}`;
  if (!readme.includes(`(${id})`)) fail(id, 'is missing from the examples table in README.md');
  if (!galleryFiles.includes(file)) {
    fail(id, 'is listed in examples/examples.json but does not exist');
  } else if (!validate(load(id))) {
    fail(id, 'does not validate', validate.errors);
  } else if (!validateDocument(load(id)).valid) {
    fail(id, 'fails lib/validate.js', validateDocument(load(id)).problems);
  } else {
    expandTimeline(load(id));
  }
}

// Two more checks: the skill's copy of the schema, and the node limit, which
// would need a large file to test as a conformance case.
if (!isDeepStrictEqual(load(`${skill}/references/pwf-0.1.schema.json`), load('schema/pwf-0.1.schema.json'))) {
  fail(`${skill}/references/pwf-0.1.schema.json`, 'differs from schema/pwf-0.1.schema.json; copy it over');
}
const crowded = {
  pwf: '0.1',
  name: 'Six thousand rests',
  plan: { type: 'block', children: Array.from({ length: 6 }, () => ({ type: 'block', children: Array.from({ length: 1000 }, () => ({ type: 'rest' })) })) },
};
if (!validateDocument(crowded).problems.some((p) => p.path === '/plan' && /5,000 nodes/.test(p.message))) {
  fail('node limit', 'lib/validate.js accepts a plan with 6,007 nodes');
}

// Valid documents that the draft expander can't time, or only just: a validator
// must not blame the document for what the expander can't work out.
const squat = { type: 'exercise', exercise: { name: 'Squat' }, end: { reps: 10 } };
const work = (time) => ({ type: 'work', end: { time } });
const fine = {
  'a fixed-length block of rep-based steps': { type: 'block', end: { time: 300 }, children: [squat] },
  '"rounds": "max" past 1,000 short rounds': { type: 'block', rounds: 'max', end: { time: 1200 }, children: [work(1)] },
  'a lane over 24 hours, cut by a shorter primary lane': { type: 'parallel', children: [work(60), { type: 'block', rounds: 25, children: [work(3600)] }] },
};
for (const [name, plan] of Object.entries(fine)) {
  const checked = validateDocument({ pwf: '0.1', name, plan });
  if (!checked.valid) fail(name, 'lib/validate.js rejects it', checked.problems);
}

// Following one lane: a lane that finishes first waits for the node to end, the
// wait has no duration when it can't be worked out, even in a node of fixed
// length, and the primary lane is the default.
const shape = (segments) => segments.map((s) => [s.start, s.duration, s.type]);
const following = [
  ['014-lanes-shorter', null, [[0, 90, 'work'], [90, 30, 'rest']]],
  ['014-lanes-shorter', 1, [[0, 60, 'note'], [60, 30, 'wait'], [90, 30, 'rest']]],
  ['019-lanes-untimed-primary', 1, [[0, 30, 'work'], [30, 30, 'rest'], [null, null, 'wait'], [null, 30, 'rest']]],
  ['020-lanes-untimed-secondary', 1, [[0, null, 'exercise'], [null, 100, 'work'], [null, null, 'wait']]],
  ['015-lanes-longer-cut', 9, [[0, 60, 'work']]],
];
for (const [id, lane, want] of following) {
  const got = shape(followLane(load(`conformance/cases/${id}.timeline.json`).segments, lane));
  if (!isDeepStrictEqual(got, want)) fail(`followLane ${id} lane ${lane}`, 'gives the wrong segments', got);
}
const extraChecks = 2 + Object.keys(fine).length + following.length;

let linkChecked = 0; // pwf.py checks run
try {
  execFileSync('python3', ['--version']);
  for (const file of ['demo/examples/tabata.pwf.json', 'conformance/cases/011-stations-two-zones.pwf.json']) {
    const link = execFileSync('python3', [`${skill}/scripts/pwf.py`, 'link', file], { cwd: root, encoding: 'utf8' }).trim();
    const [base, data] = link.split('#w=');
    if (base !== 'https://portableworkout.org/play/') fail(file, `pwf.py link points at ${base}`);
    if (!isDeepStrictEqual(await decodeWorkout(data), load(file))) fail(file, 'the player decodes pwf.py\'s link differently');
    linkChecked += 1;
  }
  // The compatibility entry point rejects invalid documents without Python packages.
  for (const command of ['check', 'link']) {
    try {
      execFileSync('python3', [`${skill}/scripts/pwf.py`, command, 'conformance/invalid/007-too-deep.pwf.json'], { cwd: root, stdio: 'pipe' });
      fail(`pwf.py ${command}`, 'accepts conformance/invalid/007-too-deep.pwf.json');
    } catch (error) {
      if (error.status !== 1) throw error;
    }
    linkChecked += 1;
  }
  // It delegates schema and timeline rules to the same bundled validator.
  for (const file of ['010-loop-on-primary', '015-lanes-in-task', '016-lanes-in-clock', '011-zero-length-loop', '019-unknown-format']) {
    try {
      execFileSync('python3', ['-S', `${skill}/scripts/pwf.py`, 'check', `conformance/invalid/${file}.pwf.json`], { cwd: root, stdio: 'pipe' });
      fail('pwf.py check', `accepts conformance/invalid/${file}.pwf.json`);
    } catch (error) {
      if (error.status !== 1) throw error;
    }
    linkChecked += 1;
  }
} catch (error) {
  if (error.code === 'ENOENT') console.warn('python3 not found: skipped the skill\'s link script');
  else fail('pwf.py link', error.message);
}

let cliChecked = 0;
try {
  cliChecked = await checkCli();
} catch (error) {
  fail('standalone validator', error.message);
}
let browserChecked = 0;
try {
  browserChecked = checkBrowser();
} catch (error) {
  fail('browser validator', error.message);
}

const total = manifest.cases.length + manifest.invalid.length + examples.length + guideDocs.length + guideLinks.length + 1 + gallery.length + linkChecked + extraChecks + cliChecked + browserChecked;
if (failures.length) {
  for (const f of failures) {
    console.error(`FAIL ${f.id}: ${f.message}`);
    if (f.detail) console.error(JSON.stringify(f.detail, null, 2));
  }
  console.error(`${failures.length} of ${total} cases failed`);
  process.exit(1);
}
console.log(`${total} cases passed${write ? ' (timelines written)' : ''}`);
