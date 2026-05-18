#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { listComponents, getComponent, searchComponents, getInstallation } from './src/tools.js';

const server = new McpServer({ name: 'buefy-mcp', version: '0.0.1' });

server.tool(
  'buefy_list_components',
  'List all Buefy 3 components with one-line descriptions. Call this first to discover available components.',
  {},
  async () => ({ content: [{ type: 'text', text: listComponents() }] })
);

server.tool(
  'buefy_get_component',
  'Get full documentation (props, events, slots, methods) for a specific Buefy 3 component. Case-insensitive; partial name match supported (e.g. "button", "autocomplete").',
  { component_name: z.string().describe('Component name, e.g. "BButton", "autocomplete", "table"') },
  async ({ component_name }) => ({ content: [{ type: 'text', text: getComponent({ component_name }) }] })
);

server.tool(
  'buefy_search',
  'Search across all Buefy 3 component documentation (names, descriptions, props, events, slots). Returns matching components ranked by relevance with snippets.',
  { query: z.string().describe('Search terms, e.g. "file upload", "date picker", "v-model"') },
  async ({ query }) => ({ content: [{ type: 'text', text: searchComponents({ query }) }] })
);

server.tool(
  'buefy_get_installation',
  'Get Buefy 3 installation and setup instructions: npm install, global plugin registration, and individual component import patterns.',
  {},
  async () => ({ content: [{ type: 'text', text: getInstallation() }] })
);

const transport = new StdioServerTransport();
await server.connect(transport);
