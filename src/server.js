import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { SECTION_KEYS } from './parser.js';
import {
  LIMITS,
  listComponents,
  getComponent,
  searchComponents,
  getInstallation,
  getVersion,
  getExamples,
} from './tools.js';

const pkg = createRequire(import.meta.url)('../package.json');

/** Every tool only reads the bundled documentation. */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const INSTRUCTIONS =
  'Offline reference for Buefy 3, the Bulma-based UI library for Vue 3 (not Buefy for Vue 2). ' +
  'Use buefy_search or buefy_list_components to find a component, buefy_get_component for its props, events, ' +
  'slots and methods, and buefy_get_examples for real examples from the Buefy docs. ' +
  'Prefer these over memory: only use props, events and slots that the docs list.';

const componentName = z
  .string()
  .min(1)
  .max(LIMITS.nameLength)
  .describe('Component name, e.g. "BButton", "button", "b-table-column" or "TableColumn"');

/** @param {() => { text: string, isError?: boolean }} run */
function respond(run) {
  const { text, isError } = run();
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) };
}

/** Creates a configured MCP server. serveStdio calls this once per connection. */
export function createServer() {
  const server = new McpServer(
    { name: 'buefy-mcp', title: 'Buefy', version: pkg.version },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'buefy_list_components',
    {
      title: 'List Buefy components',
      description:
        'List every Buefy 3 (Vue 3) component and sub-component with a one-line description. Call this to discover component names.',
      annotations: READ_ONLY,
    },
    async () => respond(listComponents),
  );

  server.registerTool(
    'buefy_get_component',
    {
      title: 'Get Buefy component API',
      description:
        'Get the documented props, events, slots and methods of a Buefy 3 (Vue 3) component or sub-component. ' +
        'Names are case-insensitive; "button", "b-button" and "BButton" all work, and a unique partial name is accepted. ' +
        'Pass `sections` to return only some tables and save tokens on large components such as BTable.',
      inputSchema: z.object({
        component_name: componentName,
        sections: z
          .array(z.enum(SECTION_KEYS))
          .min(1)
          .max(SECTION_KEYS.length)
          .optional()
          .describe('Only return these sections. Default: all.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ component_name, sections }) => respond(() => getComponent({ component_name, sections })),
  );

  server.registerTool(
    'buefy_search',
    {
      title: 'Search Buefy docs',
      description:
        'Search the Buefy 3 (Vue 3) documentation: component names, descriptions, and prop, event, slot and method names. ' +
        'Returns up to 10 components ranked by relevance, with matching API entries.',
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .max(LIMITS.queryLength)
          .describe('Search terms, e.g. "file upload", "date range", "v-model"'),
      }),
      annotations: READ_ONLY,
    },
    async ({ query }) => respond(() => searchComponents({ query })),
  );

  server.registerTool(
    'buefy_get_installation',
    {
      title: 'Get Buefy installation',
      description:
        'Get Buefy 3 (Vue 3) installation and setup instructions: npm install, global plugin registration, stylesheet import and individual component imports.',
      annotations: READ_ONLY,
    },
    async () => respond(getInstallation),
  );

  server.registerTool(
    'buefy_get_examples',
    {
      title: 'Get Buefy examples',
      description:
        'Get the usage examples shown in the Buefy 3 (Vue 3) docs for a component, verbatim. ' +
        'Without `example` it lists the available examples; with `example` (an id or title from that list) it returns the source.',
      inputSchema: z.object({
        component_name: componentName,
        example: z
          .string()
          .max(LIMITS.nameLength)
          .optional()
          .describe('Example id or title, e.g. "sizes". Omit to list the examples.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ component_name, example }) => respond(() => getExamples({ component_name, example })),
  );

  server.registerTool(
    'buefy_get_version',
    {
      title: 'Get documentation version',
      description:
        'Report the buefy-mcp server version and the exact Buefy version, source commit and checksums of the bundled documentation.',
      annotations: READ_ONLY,
    },
    async () => respond(getVersion),
  );

  return server;
}
