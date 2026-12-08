// Builds the real npm tarball, installs it into an empty project and runs the
// installed server from another directory. Needs registry access for the
// runtime dependencies. Run with `npm run test:pack`.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTools, connect } from './helpers.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const isWindows = process.platform === 'win32';

/** Files the published package must contain, and nothing else. */
const EXPECTED_FILES = [
  'CHANGELOG.md',
  'LICENSE',
  'README.md',
  'data/examples.json',
  'data/mcp.txt',
  'data/meta.json',
  'index.js',
  'package.json',
  'server.json',
  'src/parser.js',
  'src/server.js',
  'src/tools.js',
];

function npm(args, cwd) {
  // npm is a .cmd shim on Windows, which Node only runs through a shell.
  return execFileSync(isWindows ? 'npm.cmd' : 'npm', args, { cwd, encoding: 'utf8', shell: isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
}

describe('npm package', { timeout: 300_000 }, () => {
  let work;
  let packed;
  let installed;

  before(() => {
    work = mkdtempSync(join(tmpdir(), 'buefy-mcp-pack-'));
    // npm 10 and 11 print an array; npm 12 prints an object keyed by package name.
    const output = JSON.parse(npm(['pack', '--json', '--pack-destination', work], root));
    packed = Array.isArray(output) ? output[0] : Object.values(output)[0];

    const project = join(work, 'project');
    mkdirSync(project);
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'pack-test', private: true }));
    npm(['install', join(work, packed.filename), '--omit=dev', '--no-audit', '--no-fund', '--ignore-scripts'], project);
    installed = join(project, 'node_modules', pkg.name);
  });

  after(() => {
    if (work) rmSync(work, { recursive: true, force: true });
  });

  it('contains exactly the runtime files', () => {
    assert.deepEqual(packed.files.map(f => f.path.replace(/\\/g, '/')).sort(), EXPECTED_FILES);
  });

  it('has the version and executable of the repository', () => {
    const installedPkg = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
    assert.equal(installedPkg.version, pkg.version);
    assert.equal(packed.version, pkg.version);
    assert.match(readFileSync(join(installed, 'index.js'), 'utf8'), /^#!\/usr\/bin\/env node\n/);
    const shim = join(installed, '..', '.bin', isWindows ? 'buefy-mcp.cmd' : 'buefy-mcp');
    assert.ok(existsSync(shim), `missing ${shim}`);
  });

  it('ships data that matches meta.json', () => {
    const meta = JSON.parse(readFileSync(join(installed, 'data', 'meta.json'), 'utf8'));
    for (const [name, { sha256 }] of Object.entries(meta.files)) {
      const actual = createHash('sha256').update(readFileSync(join(installed, 'data', name))).digest('hex');
      assert.equal(actual, sha256, name);
    }
  });

  it('installs only the declared runtime dependencies', () => {
    const tree = JSON.parse(npm(['ls', '--all', '--json', '--omit=dev'], join(installed, '..', '..')));
    const deps = Object.keys(tree.dependencies[pkg.name].dependencies ?? {}).sort();
    assert.deepEqual(deps, Object.keys(pkg.dependencies).sort());
  });

  it('serves every tool from another working directory', async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'buefy-mcp-cwd-'));
    const client = await connect({ serverPath: join(installed, 'index.js'), cwd: elsewhere });
    try {
      assert.equal(client.getServerVersion().version, pkg.version);
      await checkTools(client);
    } finally {
      await client.close();
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});
