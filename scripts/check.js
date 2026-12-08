#!/usr/bin/env node
// Syntax-checks every JavaScript file in the repository (outside node_modules),
// and checks that the bundled data matches the checksums in data/meta.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', 'coverage']);

function* jsFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* jsFiles(path);
    else if (/\.(c|m)?js$/.test(entry.name)) yield path;
  }
}

let failed = false;
const files = [...jsFiles(root)].sort();
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed = true;
    process.stderr.write(result.stderr);
  }
}
console.log(`Syntax-checked ${files.length} files.`);

const meta = JSON.parse(readFileSync(join(root, 'data', 'meta.json'), 'utf8'));
for (const [name, { sha256 }] of Object.entries(meta.files)) {
  const actual = createHash('sha256').update(readFileSync(join(root, 'data', name))).digest('hex');
  if (actual !== sha256) {
    failed = true;
    console.error(`${relative(root, join(root, 'data', name))}: SHA-256 ${actual} does not match meta.json (${sha256})`);
  }
}
console.log(`Verified checksums of ${Object.keys(meta.files).length} data files.`);

process.exit(failed ? 1 : 0);
