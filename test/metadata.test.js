import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const pkg = read('package.json');
const server = read('server.json');
const lock = read('package-lock.json');

describe('package metadata', () => {
  it('keeps server.json in step with package.json', () => {
    assert.equal(server.name, pkg.mcpName);
    assert.equal(server.version, pkg.version);
    assert.equal(server.packages.length, 1);
    const [npm] = server.packages;
    assert.equal(npm.registryType, 'npm');
    assert.equal(npm.identifier, pkg.name);
    assert.equal(npm.version, pkg.version);
    assert.deepEqual(npm.transport, { type: 'stdio' });
    assert.equal(`git+${server.repository.url}.git`, pkg.repository.url);
  });

  it('meets the registry schema limits', () => {
    assert.match(server.$schema, /^https:\/\/static\.modelcontextprotocol\.io\/schemas\/[\d-]+\/server\.schema\.json$/);
    assert.match(server.name, /^io\.github\.buefy\/[a-zA-Z0-9._-]+$/);
    assert.ok(server.description.length <= 100, 'description is at most 100 characters');
    assert.ok(server.title.length <= 100);
  });

  it('keeps package-lock.json in step with package.json', () => {
    assert.equal(lock.version, pkg.version);
    assert.equal(lock.packages[''].version, pkg.version);
  });

  it('requires Node.js 22 or later', () => {
    assert.equal(pkg.engines.node, '>=22');
    assert.ok(Number(process.versions.node.split('.')[0]) >= 22);
  });

  it('ships only runtime files', () => {
    assert.deepEqual(pkg.files, ['index.js', 'src/', 'data/mcp.txt', 'data/examples.json', 'data/meta.json', 'server.json', 'CHANGELOG.md']);
  });
});
