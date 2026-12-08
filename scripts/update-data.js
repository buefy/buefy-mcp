#!/usr/bin/env node
// Updates the bundled Buefy documentation (data/) from the buefy/buefy repository.
//
//   npm run update-data                       latest stable Buefy release
//   npm run update-data -- --ref v3.1.1       a release tag
//   npm run update-data -- --ref <commit-sha> a specific commit
//   npm run update-data -- --ref v3.1.0 --local <dir> --generator-commit <sha>
//       import files generated out of tree from that release's source (see CONTRIBUTING.md)
//
// Options: --allow-removal accepts a release that drops components.
//
// Nothing in data/ changes unless the new files download, parse and validate.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { DocsError, parseDocs, validateExamples } from '../src/parser.js';

export const REPOSITORY = 'https://github.com/buefy/buefy';
const API = 'https://api.github.com/repos/buefy/buefy';
const RAW = 'https://raw.githubusercontent.com/buefy/buefy';
const ALLOWED_HOSTS = new Set(['api.github.com', 'raw.githubusercontent.com']);

/** Upstream file name → bundled file name, with accepted size range in bytes. */
export const FILES = [
  { upstream: 'mcp.txt', local: 'mcp.txt', min: 10_000, max: 2_000_000 },
  { upstream: 'mcp-examples.json', local: 'examples.json', min: 1_000, max: 5_000_000 },
];

const TAG = /^v\d+\.\d+\.\d+$/;
const SHA = /^[0-9a-f]{7,40}$/;
const FULL_SHA = /^[0-9a-f]{40}$/;
const TIMEOUT_MS = 20_000;

export class UpdateError extends Error {
  name = 'UpdateError';
}

const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');

function checkUrl(url) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' || !ALLOWED_HOSTS.has(hostname)) throw new UpdateError(`refusing to fetch ${url}`);
}

async function request(fetchImpl, url, { accept, maxBytes }) {
  checkUrl(url);
  let response;
  try {
    response = await fetchImpl(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept, 'user-agent': 'buefy-mcp-update-data' },
    });
  } catch (error) {
    throw new UpdateError(`request to ${url} failed: ${error.message}`);
  }
  if (!response.ok) throw new UpdateError(`${url} returned HTTP ${response.status}`);
  const declared = Number(response.headers?.get?.('content-length'));
  if (maxBytes && declared > maxBytes) throw new UpdateError(`${url} is too large (${declared} bytes)`);
  const text = await response.text();
  if (maxBytes && Buffer.byteLength(text) > maxBytes) throw new UpdateError(`${url} is too large`);
  return text;
}

/** Resolves the newest stable release tag. */
export async function latestRelease(fetchImpl) {
  const body = await request(fetchImpl, `${API}/releases/latest`, { accept: 'application/vnd.github+json', maxBytes: 1_000_000 });
  const tag = JSON.parse(body).tag_name;
  if (!TAG.test(tag ?? '')) throw new UpdateError(`latest release has an unexpected tag "${tag}"`);
  return tag;
}

/** Resolves a tag or abbreviated SHA to a full commit SHA. */
export async function resolveCommit(fetchImpl, ref) {
  const sha = (await request(fetchImpl, `${API}/commits/${ref}`, { accept: 'application/vnd.github.sha', maxBytes: 100 })).trim();
  if (!FULL_SHA.test(sha)) throw new UpdateError(`cannot resolve ${ref} to a commit`);
  return sha;
}

/**
 * Checks the candidate files and returns the parsed docs.
 *
 * @param {{ 'mcp.txt': string, 'examples.json': string }} files
 * @param {{ ref: string, previous: import('../src/parser.js').Docs | null, allowRemoval?: boolean }} options
 */
export function validateFiles(files, { ref, previous, allowRemoval = false }) {
  for (const { local, min, max } of FILES) {
    const text = files[local];
    const bytes = Buffer.byteLength(text ?? '');
    if (bytes < min || bytes > max) throw new UpdateError(`${local}: unexpected size ${bytes} bytes`);
    if (text.includes('�')) throw new UpdateError(`${local}: not valid UTF-8`);
  }

  let docs;
  let examples;
  try {
    docs = parseDocs(files['mcp.txt']);
    examples = validateExamples(JSON.parse(files['examples.json']), docs);
  } catch (error) {
    if (error instanceof DocsError || error instanceof SyntaxError) throw new UpdateError(`invalid documentation: ${error.message}`);
    throw error;
  }

  if (TAG.test(ref) && `v${docs.version}` !== ref) {
    throw new UpdateError(`documentation is for ${docs.version}, but ${ref} was requested (stale mcp.txt upstream?)`);
  }

  if (previous && !allowRemoval) {
    const removed = [...previous.components.keys(), ...previous.subComponents.keys()].filter(
      name => !docs.components.has(name) && !docs.subComponents.has(name),
    );
    if (removed.length) {
      throw new UpdateError(`components would be removed: ${removed.join(', ')}. Re-run with --allow-removal if intended.`);
    }
  }
  return { docs, examples };
}

export function buildMeta({ docs, examples, files, ref, commit, generatorCommit }) {
  const meta = {
    buefyVersion: docs.version,
    repository: REPOSITORY,
    ref,
    commit,
  };
  if (generatorCommit) {
    meta.generator = {
      commit: generatorCommit,
      note: `generated from the ${ref} source with a newer generate-mcp, because the mcp.txt released in ${ref} is stale`,
    };
  }
  meta.files = Object.fromEntries(
    FILES.map(({ local }) => [local, { sha256: sha256(files[local]), bytes: Buffer.byteLength(files[local]) }]),
  );
  meta.components = docs.components.size;
  meta.subComponents = docs.subComponents.size;
  meta.examples = Object.values(examples.components).reduce((n, list) => n + list.length, 0);
  return meta;
}

function renameWithRetry(from, to) {
  // Windows can briefly lock a file that an editor or virus scanner has open.
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (attempt + 1));
    }
  }
}

/** Writes all files to temporary names first, then renames them into place. */
function writeFiles(dataDir, contents) {
  const staged = [];
  try {
    for (const [name, text] of Object.entries(contents)) {
      const tmp = join(dataDir, `.${name}.${process.pid}.tmp`);
      writeFileSync(tmp, text, 'utf8');
      staged.push([tmp, join(dataDir, name)]);
    }
    for (const [tmp, target] of staged) renameWithRetry(tmp, target);
  } finally {
    for (const [tmp] of staged) rmSync(tmp, { force: true });
  }
}

/**
 * @param {{
 *   ref?: string, allowRemoval?: boolean, local?: string, generatorCommit?: string, commit?: string,
 *   dataDir?: string, fetch?: typeof fetch, log?: (message: string) => void,
 * }} options
 * @returns {Promise<{ changed: boolean, meta: object }>}
 */
export async function updateData(options = {}) {
  const {
    allowRemoval = false,
    local,
    generatorCommit,
    dataDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data'),
    fetch: fetchImpl = globalThis.fetch,
    log = console.log,
  } = options;

  if (local && !options.ref) throw new UpdateError('--local needs --ref naming the release it was generated from');
  if (local && !(generatorCommit && FULL_SHA.test(generatorCommit))) {
    throw new UpdateError('--local needs --generator-commit with the full SHA of the generator used');
  }
  if (options.commit && !FULL_SHA.test(options.commit)) throw new UpdateError('--commit must be a full 40-character SHA');

  const ref = options.ref ?? (await latestRelease(fetchImpl));
  if (!TAG.test(ref) && !SHA.test(ref)) throw new UpdateError(`--ref must be a release tag (v1.2.3) or a commit SHA, got "${ref}"`);

  const commit = options.commit ?? (await resolveCommit(fetchImpl, ref));
  log(`Buefy ${ref} → commit ${commit}`);

  // The bundled data may have been generated out of tree from this exact commit
  // (see --local); downloading the release's own, possibly stale, copy would
  // only replace it with something older.
  const metaFile = join(dataDir, 'meta.json');
  if (!local && existsSync(metaFile)) {
    const current = JSON.parse(readFileSync(metaFile, 'utf8'));
    if (current.commit === commit) {
      log(`data/ already comes from ${ref} (${commit}); nothing to do.`);
      return { changed: false, meta: current };
    }
  }

  const files = {};
  for (const { upstream, local: name, max } of FILES) {
    files[name] = local
      ? readFileSync(join(local, upstream), 'utf8')
      : await request(fetchImpl, `${RAW}/${commit}/${upstream}`, { accept: 'text/plain', maxBytes: max });
  }
  for (const name of Object.keys(files)) files[name] = files[name].replace(/\r\n/g, '\n');

  const previousFile = join(dataDir, 'mcp.txt');
  let previous = null;
  if (existsSync(previousFile)) {
    try {
      previous = parseDocs(readFileSync(previousFile, 'utf8'));
    } catch {
      previous = null; // the current data is broken: any valid replacement is an improvement
    }
  }

  const { docs, examples } = validateFiles(files, { ref, previous, allowRemoval });
  const meta = buildMeta({ docs, examples, files, ref, commit, generatorCommit: local ? generatorCommit : undefined });
  const contents = { ...files, 'meta.json': JSON.stringify(meta, null, 2) + '\n' };

  const unchanged = Object.entries(contents).every(([name, text]) => {
    const target = join(dataDir, name);
    return existsSync(target) && readFileSync(target, 'utf8') === text;
  });
  if (unchanged) {
    log(`data/ is already up to date (Buefy ${docs.version}).`);
    return { changed: false, meta };
  }

  writeFiles(dataDir, contents);
  for (const warning of docs.warnings) log(`warning: ${warning}`);
  log(`data/ updated to Buefy ${docs.version}: ${meta.components} components, ${meta.subComponents} sub-components, ${meta.examples} examples.`);
  return { changed: true, meta };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({
    options: {
      ref: { type: 'string' },
      commit: { type: 'string' },
      local: { type: 'string' },
      'generator-commit': { type: 'string' },
      'allow-removal': { type: 'boolean', default: false },
    },
  });
  try {
    await updateData({
      ref: values.ref,
      commit: values.commit,
      local: values.local,
      generatorCommit: values['generator-commit'],
      allowRemoval: values['allow-removal'],
    });
  } catch (error) {
    console.error(`update-data: ${error.message}`);
    console.error('data/ was not changed.');
    process.exit(1);
  }
}
