import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UpdateError, updateData } from '../scripts/update-data.js';

const DOCS = readFileSync(new URL('../data/mcp.txt', import.meta.url), 'utf8');
const EXAMPLES = readFileSync(new URL('../data/examples.json', import.meta.url), 'utf8');
const VERSION = DOCS.match(/^version: (\S+)$/m)[1];
const TAG = `v${VERSION}`;
const SHA = 'a'.repeat(40);
const NEXT_SHA = 'c'.repeat(40);
const sha256 = text => createHash('sha256').update(text).digest('hex');

/** Docs and examples without one component, as an upstream release that removed it would look. */
function withoutComponent(name) {
  const start = DOCS.indexOf(`\n### ${name}\n`);
  const end = DOCS.indexOf('\n### ', start + 1);
  const examples = JSON.parse(EXAMPLES);
  delete examples.components[name];
  return { docs: DOCS.slice(0, start) + (end === -1 ? '\n' : DOCS.slice(end)), examples: JSON.stringify(examples) };
}

/** A fetch double serving the given routes; records every call. */
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    for (const [pattern, handler] of Object.entries(routes)) {
      if (url.endsWith(pattern)) return typeof handler === 'function' ? handler(url, init) : handler.clone();
    }
    return new Response('not found', { status: 404 });
  };
  impl.calls = calls;
  return impl;
}

const upstream = ({ docs = DOCS, examples = EXAMPLES, tag = TAG, sha = SHA } = {}) => ({
  '/releases/latest': new Response(JSON.stringify({ tag_name: tag })),
  [`/commits/${tag}`]: new Response(sha),
  [`/${sha}/mcp.txt`]: new Response(docs),
  [`/${sha}/mcp-examples.json`]: new Response(examples),
});

let dataDir;
const quiet = () => {};
const snapshot = () => Object.fromEntries(readdirSync(dataDir).sort().map(f => [f, readFileSync(join(dataDir, f), 'utf8')]));

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'buefy-mcp-data-'));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe('updateData', () => {
  it('downloads, validates and writes the docs with metadata', async () => {
    const fetch = fakeFetch(upstream());
    const { changed, meta } = await updateData({ ref: TAG, dataDir, fetch, log: quiet });

    assert.equal(changed, true);
    assert.deepEqual(readdirSync(dataDir).sort(), ['examples.json', 'mcp.txt', 'meta.json']);
    assert.equal(readFileSync(join(dataDir, 'mcp.txt'), 'utf8'), DOCS);
    assert.equal(meta.buefyVersion, VERSION);
    assert.equal(meta.ref, TAG);
    assert.equal(meta.commit, SHA);
    assert.equal(meta.files['mcp.txt'].sha256, sha256(DOCS));
    assert.equal(meta.files['examples.json'].sha256, sha256(EXAMPLES));
    assert.equal(meta.generator, undefined);
    assert.deepEqual(JSON.parse(readFileSync(join(dataDir, 'meta.json'), 'utf8')), meta);
    assert.ok(!JSON.stringify(meta).match(/\d{4}-\d{2}-\d{2}T/), 'meta.json must not contain timestamps');
  });

  it('downloads files by commit SHA, without following redirects', async () => {
    const fetch = fakeFetch(upstream());
    await updateData({ ref: TAG, dataDir, fetch, log: quiet });
    const raw = fetch.calls.filter(c => c.url.startsWith('https://raw.githubusercontent.com/buefy/buefy/'));
    assert.deepEqual(raw.map(c => c.url.split('/').slice(-2).join('/')), [`${SHA}/mcp.txt`, `${SHA}/mcp-examples.json`]);
    for (const call of fetch.calls) {
      assert.equal(call.init.redirect, 'error');
      assert.ok(call.init.signal instanceof AbortSignal);
    }
  });

  it('uses the latest release when no ref is given', async () => {
    const fetch = fakeFetch(upstream());
    const { meta } = await updateData({ dataDir, fetch, log: quiet });
    assert.equal(meta.ref, TAG);
    assert.ok(fetch.calls[0].url.endsWith('/releases/latest'));
  });

  it('changes nothing when the content is the same', async () => {
    const local = mkdtempSync(join(tmpdir(), 'buefy-mcp-local-'));
    try {
      writeFileSync(join(local, 'mcp.txt'), DOCS);
      writeFileSync(join(local, 'mcp-examples.json'), EXAMPLES);
      const options = { ref: TAG, commit: SHA, local, generatorCommit: 'b'.repeat(40), dataDir, fetch: fakeFetch({}), log: quiet };
      assert.equal((await updateData(options)).changed, true);
      const before = snapshot();
      assert.equal((await updateData(options)).changed, false);
      assert.deepEqual(snapshot(), before);
    } finally {
      rmSync(local, { recursive: true, force: true });
    }
  });

  it('does not download again when data/ already comes from that commit', async () => {
    await updateData({ ref: TAG, dataDir, fetch: fakeFetch(upstream()), log: quiet });
    const before = snapshot();
    // Even if the release's own copy is stale, the bundled data is kept.
    const fetch = fakeFetch(upstream({ docs: DOCS.replace(`version: ${VERSION}`, 'version: 0.0.1') }));
    const { changed } = await updateData({ ref: TAG, dataDir, fetch, log: quiet });
    assert.equal(changed, false);
    assert.ok(!fetch.calls.some(c => new URL(c.url).hostname === 'raw.githubusercontent.com'));
    assert.deepEqual(snapshot(), before);
  });

  it('imports locally generated files with generator provenance', async () => {
    const local = mkdtempSync(join(tmpdir(), 'buefy-mcp-local-'));
    try {
      writeFileSync(join(local, 'mcp.txt'), DOCS);
      writeFileSync(join(local, 'mcp-examples.json'), EXAMPLES);
      const fetch = fakeFetch({});
      const { meta } = await updateData({ ref: TAG, commit: SHA, local, generatorCommit: 'b'.repeat(40), dataDir, fetch, log: quiet });
      assert.equal(fetch.calls.length, 0, 'local import with --commit must not use the network');
      assert.equal(meta.generator.commit, 'b'.repeat(40));
    } finally {
      rmSync(local, { recursive: true, force: true });
    }
  });

  describe('failures leave existing data untouched', () => {
    let before;
    beforeEach(async () => {
      await updateData({ ref: TAG, dataDir, fetch: fakeFetch(upstream()), log: quiet });
      before = snapshot();
    });
    afterEach(() => {
      assert.deepEqual(snapshot(), before, 'data/ changed after a failed update');
    });

    const rejects = (options, pattern) =>
      assert.rejects(updateData({ dataDir, log: quiet, ...options }), err => err instanceof UpdateError && pattern.test(err.message));

    it('HTTP errors', async () => {
      const routes = upstream({ sha: NEXT_SHA });
      routes[`/${NEXT_SHA}/mcp.txt`] = new Response('gone', { status: 404 });
      await rejects({ ref: TAG, fetch: fakeFetch(routes) }, /HTTP 404/);
    });

    it('network errors and timeouts', async () => {
      const routes = upstream({ sha: NEXT_SHA });
      routes[`/${NEXT_SHA}/mcp.txt`] = () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      await rejects({ ref: TAG, fetch: fakeFetch(routes) }, /request to .* failed: .*timeout/);
    });

    it('malformed documents', async () => {
      await rejects({ ref: TAG, fetch: fakeFetch(upstream({ sha: NEXT_SHA, docs: 'x'.repeat(20_000) })) }, /invalid documentation: missing "version:"/);
    });

    it('malformed examples', async () => {
      await rejects({ ref: TAG, fetch: fakeFetch(upstream({ sha: NEXT_SHA, examples: '{' + ' '.repeat(2_000) })) }, /invalid documentation/);
    });

    it('empty or truncated responses', async () => {
      await rejects({ ref: TAG, fetch: fakeFetch(upstream({ sha: NEXT_SHA, docs: '' })) }, /mcp\.txt: unexpected size 0 bytes/);
    });

    it('oversized responses', async () => {
      const routes = upstream({ sha: NEXT_SHA });
      routes[`/${NEXT_SHA}/mcp.txt`] = new Response(DOCS, { headers: { 'content-length': '50000000' } });
      await rejects({ ref: TAG, fetch: fakeFetch(routes) }, /too large/);
    });

    it('a version that does not match the requested tag', async () => {
      await rejects({ ref: 'v9.9.9', fetch: fakeFetch(upstream({ sha: NEXT_SHA, tag: 'v9.9.9' })) }, new RegExp(`documentation is for ${VERSION}, but v9\\.9\\.9`));
    });

    it('examples for another version', async () => {
      const examples = JSON.stringify({ ...JSON.parse(EXAMPLES), version: '0.0.1' });
      await rejects({ ref: TAG, fetch: fakeFetch(upstream({ sha: NEXT_SHA, examples })) }, /does not match documentation version/);
    });

    it('component removal', async () => {
      await rejects({ ref: TAG, fetch: fakeFetch(upstream({ sha: NEXT_SHA, ...withoutComponent('BTree') })) }, /would be removed: BTree/);
    });

    it('invalid refs, without any request', async () => {
      const fetch = fakeFetch(upstream({ sha: NEXT_SHA }));
      await rejects({ ref: 'main', fetch }, /must be a release tag/);
      await rejects({ ref: '../../evil', fetch }, /must be a release tag/);
      assert.equal(fetch.calls.length, 0);
    });

    it('unresolvable refs', async () => {
      const routes = upstream({ sha: NEXT_SHA });
      routes[`/commits/${TAG}`] = new Response('<html>');
      await rejects({ ref: TAG, fetch: fakeFetch(routes) }, /cannot resolve/);
    });

    it('a local import without provenance', async () => {
      await rejects({ ref: TAG, local: dataDir, fetch: fakeFetch({}) }, /--generator-commit/);
    });
  });

  it('accepts component removal when allowed', async () => {
    await updateData({ ref: TAG, dataDir, fetch: fakeFetch(upstream()), log: quiet });
    const { meta } = await updateData({ ref: TAG, dataDir, fetch: fakeFetch(upstream({ sha: NEXT_SHA, ...withoutComponent('BTree') })), allowRemoval: true, log: quiet });
    assert.equal(meta.components, JSON.parse(readFileSync(new URL('../data/meta.json', import.meta.url), 'utf8')).components - 1);
  });

  it('leaves no temporary files behind', async () => {
    await updateData({ ref: TAG, dataDir, fetch: fakeFetch(upstream()), log: quiet });
    assert.deepEqual(readdirSync(dataDir).filter(f => f.endsWith('.tmp')), []);
  });
});
