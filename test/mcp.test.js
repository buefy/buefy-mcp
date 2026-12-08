// End-to-end tests: launch the server over stdio as a real MCP client would.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { checkTools, connect, pkg, SERVER, text, TOOLS } from './helpers.js';

describe('MCP server over stdio', { timeout: 60_000 }, () => {
  let client;
  before(async () => {
    client = await connect();
  });
  after(async () => {
    await client?.close();
  });

  it('identifies itself', () => {
    assert.deepEqual(client.getServerVersion(), { name: 'buefy-mcp', title: 'Buefy', version: pkg.version });
    assert.match(client.getInstructions(), /Buefy 3/);
  });

  it('negotiates the current protocol version by default', () => {
    assert.equal(client.getNegotiatedProtocolVersion(), '2025-11-25');
  });

  it('serves every tool', async () => {
    await checkTools(client);
  });

  it('rejects invalid arguments as a tool error', async () => {
    const result = await client.callTool({ name: 'buefy_search', arguments: { query: '' } });
    assert.equal(result.isError, true);
    assert.match(text(result), /validation/i);

    const wrongType = await client.callTool({ name: 'buefy_get_component', arguments: { component_name: 42 } });
    assert.equal(wrongType.isError, true);

    const badSection = await client.callTool({ name: 'buefy_get_component', arguments: { component_name: 'BTable', sections: ['nope'] } });
    assert.equal(badSection.isError, true);
  });

  it('reports a missing component as a tool error', async () => {
    const result = await client.callTool({ name: 'buefy_get_component', arguments: { component_name: 'BNotAThing' } });
    assert.equal(result.isError, true);
    assert.match(text(result), /No Buefy component named/);
  });

  it('rejects unknown tools with invalid params (-32602)', async () => {
    await assert.rejects(client.callTool({ name: 'buefy_nope', arguments: {} }), err => err.code === -32602);
  });
});

describe('protocol compatibility', { timeout: 60_000 }, () => {
  for (const version of ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']) {
    it(`serves a client limited to ${version}`, async () => {
      const client = await connect({ clientOptions: { supportedProtocolVersions: [version] } });
      try {
        assert.equal(client.getNegotiatedProtocolVersion(), version);
        const { tools } = await client.listTools();
        assert.equal(tools.length, TOOLS.length);
      } finally {
        await client.close();
      }
    });
  }

  it('serves a modern-era client (2026-07-28)', async () => {
    const client = await connect({ clientOptions: { versionNegotiation: { mode: { pin: '2026-07-28' } } } });
    try {
      assert.equal(client.getNegotiatedProtocolVersion(), '2026-07-28');
      await checkTools(client);
    } finally {
      await client.close();
    }
  });

  it('falls back to the legacy handshake for an auto-negotiating client', async () => {
    const client = await connect({ clientOptions: { versionNegotiation: { mode: 'auto' } } });
    try {
      assert.ok(client.getNegotiatedProtocolVersion());
      const { tools } = await client.listTools();
      assert.equal(tools.length, TOOLS.length);
    } finally {
      await client.close();
    }
  });
});

describe('raw stdio behaviour', { timeout: 30_000 }, () => {
  /** Starts the server and collects stdout lines. */
  function start() {
    const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = [];
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        lines.push(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
      }
    });
    const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));
    const send = message => child.stdin.write(JSON.stringify(message) + '\n');
    const waitFor = async (predicate, ms = 10_000) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const found = lines.map(l => JSON.parse(l)).find(predicate);
        if (found) return found;
        await new Promise(r => setTimeout(r, 20));
      }
      throw new Error(`timed out; stdout so far: ${lines.join('\n')}`);
    };
    return { child, lines, exited, send, waitFor };
  }

  it('writes only JSON-RPC to stdout and exits when stdin closes', async () => {
    const server = start();
    try {
      // A hand-written 2024-11-05 client, followed by a bare notification without _meta.
      server.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } });
      const init = await server.waitFor(m => m.id === 1);
      assert.equal(init.result.protocolVersion, '2024-11-05');
      server.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      server.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const list = await server.waitFor(m => m.id === 2);
      assert.equal(list.result.tools.length, TOOLS.length);
      server.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'buefy_get_version', arguments: {} } });
      await server.waitFor(m => m.id === 3);

      for (const line of server.lines) {
        assert.equal(JSON.parse(line).jsonrpc, '2.0', `non-protocol output on stdout: ${line}`);
      }

      server.child.stdin.end();
      const { code } = await server.exited;
      assert.equal(code, 0);
    } finally {
      server.child.kill();
    }
  });

  it('answers an unknown method with an error instead of crashing', async () => {
    const server = start();
    try {
      server.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } });
      await server.waitFor(m => m.id === 1);
      server.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      server.send({ jsonrpc: '2.0', id: 2, method: 'nope/nothing' });
      const reply = await server.waitFor(m => m.id === 2);
      assert.equal(reply.error.code, -32601);
      assert.equal(server.child.exitCode, null);
    } finally {
      server.child.stdin.end();
      server.child.kill();
    }
  });

  it('shuts down cleanly on SIGTERM', { skip: process.platform === 'win32' && 'POSIX signals only' }, async () => {
    const server = start();
    server.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } });
    await server.waitFor(m => m.id === 1);
    server.child.kill('SIGTERM');
    const { code } = await server.exited;
    assert.equal(code, 0);
  });
});
