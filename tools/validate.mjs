#!/usr/bin/env node
// Source for the standalone validator built by tools/build.mjs.
// Its imports are bundled for distribution in the website and skill.
import { open } from 'node:fs/promises';
import { deflateRawSync } from 'node:zlib';
import { validateDocument, describeProblems } from '../lib/validate.js';

const MAX_BYTES = 1024 * 1024;
const [command, file, ...extra] = process.argv.slice(2);
if (!['check', 'link'].includes(command) || !file || extra.length) {
  console.error('Usage: node pwf.mjs check|link workout.pwf.json (use - for standard input)');
  process.exit(2);
}

try {
  // Stop reading once the document limit is exceeded, including on standard input.
  const handle = file === '-' ? null : await open(file, 'r');
  const stream = handle ? handle.createReadStream() : process.stdin;
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('The workout is larger than PWF allows (1 MiB).');
      chunks.push(chunk);
    }
  } finally {
    if (handle) await handle.close();
  }
  const json = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const doc = JSON.parse(json);
  const result = validateDocument(doc);
  if (!result.valid) throw new Error(describeProblems(result.problems));
  if (command === 'check') {
    console.log('valid');
  } else {
    const packed = deflateRawSync(JSON.stringify(doc), { level: 9 }).toString('base64url');
    console.log(`https://portableworkout.org/play/#w=z.${packed}`);
  }
} catch (error) {
  // Invalid input and unavailable validation never produce a success or link.
  console.error(error.message);
  process.exitCode = 1;
}
