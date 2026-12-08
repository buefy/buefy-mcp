#!/usr/bin/env node
// buefy-mcp: stdio MCP server for the Buefy 3 docs. stdout carries only MCP
// protocol messages; diagnostics go to stderr.
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { getData } from './src/parser.js';
import { createServer } from './src/server.js';

try {
  // Load the bundled docs up front so a broken install fails at startup, not on the first call.
  getData();
} catch (error) {
  console.error(`buefy-mcp: cannot load the bundled Buefy documentation: ${error.message}`);
  process.exit(1);
}

const handle = serveStdio(createServer, {
  onerror: error => console.error(`buefy-mcp: ${error.message}`),
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  try {
    await handle.close();
  } finally {
    process.exit(0);
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
