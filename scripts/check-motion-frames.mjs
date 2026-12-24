#!/usr/bin/env node
/**
 * CI (motion plan 6, draw plan 6): the fixture's stills keep every reveal moment. Every cue with
 * `highlight=`, `row=`, `part=` or `node=` has its own still reason, and no scene was thinned (thinning could drop
 * a reveal). The timing itself is tested in the stills unit tests. Usage:
 * node scripts/check-motion-frames.mjs <frames dir> <script.md>
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, script] = process.argv.slice(2);
const fail = (m) => {
  console.error(`check-motion-frames: ${m}`);
  process.exit(1);
};
if (!dir || !script) fail('usage: check-motion-frames.mjs <frames dir> <script.md>');
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
const source = readFileSync(script, 'utf8');
const phrases = [
  ...source.matchAll(/:cue\[([^\]]+)\]\{[^}]*\b(?:highlight|row|part|node)=[^}]*\}/g),
].map((m) => m[1]);
if (phrases.length === 0) fail('no highlight/row/part/node cues in the script');
if (new Set(phrases).size !== phrases.length)
  fail('highlight/row/part/node cue phrases must differ');
const reasons = new Set(index.scenes.flatMap((s) => s.frames.flatMap((f) => f.reasons)));
for (const p of phrases) if (!reasons.has(`cue:"${p}"`)) fail(`no still for cue "${p}"`);
for (const s of index.scenes) if (s.capped) fail(`scene ${s.id} was thinned (${s.capped.total})`);
console.log(
  `check-motion-frames: ${phrases.length} highlight/row/part/node cues, each with a still`,
);
