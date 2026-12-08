// Shared helpers for the MCP integration tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export const SERVER = fileURLToPath(new URL('../index.js', import.meta.url));
export const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const TOOLS = [
  'buefy_list_components',
  'buefy_get_component',
  'buefy_search',
  'buefy_get_installation',
  'buefy_get_examples',
  'buefy_get_version',
];

/** Connects a client to `node <server>`; `serverPath` lets the package test reuse this. */
export async function connect({ serverPath = SERVER, cwd, clientOptions } = {}) {
  const client = new Client({ name: 'buefy-mcp-test', version: '1.0.0' }, clientOptions);
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], cwd, stderr: 'pipe' });
  await client.connect(transport);
  return client;
}

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const text = result => result.content.map(c => c.text).join('\n');

/** Runs the standard tool checks against a connected client. */
export async function checkTools(client) {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), [...TOOLS].sort());
  for (const tool of tools) {
    assert.ok(tool.title, `${tool.name} has a title`);
    assert.ok(tool.description.includes('Buefy'), `${tool.name} mentions Buefy`);
    assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} is read-only`);
    assert.equal(tool.annotations?.openWorldHint, false, `${tool.name} is closed-world`);
  }

  const calls = {
    buefy_list_components: [{}, /\*\*BButton\*\*/],
    buefy_get_component: [{ component_name: 'button' }, /^## BButton/],
    buefy_search: [{ query: 'file upload' }, /\*\*BUpload\*\*/],
    buefy_get_installation: [{}, /npm install buefy/],
    buefy_get_examples: [{ component_name: 'BButton', example: 'sizes' }, /```vue/],
    buefy_get_version: [{}, new RegExp(`buefy-mcp server: ${escapeRegExp(pkg.version)}`)],
  };
  for (const [name, [args, pattern]] of Object.entries(calls)) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, `${name} failed: ${text(result)}`);
    assert.match(text(result), pattern, name);
  }
}
