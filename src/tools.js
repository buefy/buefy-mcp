import { createRequire } from 'node:module';
import { getData, SECTION_KEYS } from './parser.js';

const pkg = createRequire(import.meta.url)('../package.json');

/** @typedef {{ text: string, isError?: boolean }} ToolResult */
/** @typedef {import('./parser.js').Component} Component */
/** @typedef {import('./parser.js').SubComponent} SubComponent */

export const LIMITS = {
  nameLength: 100,
  queryLength: 200,
  queryTerms: 8,
  searchResults: 10,
  snippetsPerResult: 3,
  snippetLength: 100,
  ambiguousNames: 15,
};

const SECTION_TITLES = { props: 'Props', events: 'Events', slots: 'Slots', methods: 'Methods' };

const ok = text => ({ text });
const error = text => ({ text, isError: true });

// ── Formatting ───────────────────────────────────────────────────────────────

const escapeCell = cell => cell.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

function formatTable(table) {
  const header = `| ${table.columns.join(' | ')} |`;
  const separator = `|${table.columns.map(() => '---|').join('')}`;
  const body = table.rows.map(row => `| ${row.map(escapeCell).join(' | ')} |`);
  return [header, separator, ...body].join('\n');
}

function formatSections(sections, keys, level) {
  return keys
    .filter(key => sections[key]?.rows.length)
    .map(key => `${level} ${SECTION_TITLES[key]}\n${formatTable(sections[key])}`);
}

function formatComponent(component, keys) {
  const parts = [`## ${component.name}`];
  if (component.description) parts.push(component.description);
  parts.push(...formatSections(component.sections, keys, '###'));
  for (const sub of component.subComponents.values()) {
    const subParts = formatSections(sub.sections, keys, '####');
    if (subParts.length) parts.push([`### ${sub.name}`, ...subParts].join('\n\n'));
  }
  return parts.join('\n\n');
}

function formatSubComponent(sub, keys) {
  const parts = [`## ${sub.name}`, `Sub-component of ${sub.parent}; use it inside <${sub.parent}>.`];
  const sections = formatSections(sub.sections, keys, '###');
  parts.push(...(sections.length ? sections : ['No API entries for the requested sections.']));
  return parts.join('\n\n');
}

// ── Lookup ───────────────────────────────────────────────────────────────────

/** `<b-table-column>`, `BTableColumn` and `b_table column` all normalise to `btablecolumn`. */
export const normalizeName = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Resolves a user-supplied name to a component or sub-component.
 * Order: exact name, name with the `B` prefix added, then a unique partial match.
 *
 * @returns {{ component?: Component, sub?: SubComponent, error?: string }}
 */
export function resolveName(input) {
  const { docs } = getData();
  const query = normalizeName(input);
  if (!query) return { error: 'component_name must contain a component name, e.g. "BButton" or "table".' };

  const entries = [
    ...[...docs.components.values()].map(component => ({ key: normalizeName(component.name), component })),
    ...[...docs.subComponents.values()].map(sub => ({ key: normalizeName(sub.name), sub })),
  ];

  const exact = entries.find(e => e.key === query) ?? entries.find(e => e.key === `b${query}`);
  if (exact) return exact;

  const partial = entries.filter(e => e.key.includes(query)).sort((a, b) => a.key.localeCompare(b.key));
  if (partial.length === 1) return partial[0];

  if (partial.length > 1) {
    const names = partial.map(e => (e.component ?? e.sub).name);
    const shown = names.slice(0, LIMITS.ambiguousNames).join(', ');
    const more = names.length > LIMITS.ambiguousNames ? ` and ${names.length - LIMITS.ambiguousNames} more` : '';
    return { error: `"${input}" matches several components: ${shown}${more}. Use the full name.` };
  }

  return { error: `No Buefy component named "${input}". Call buefy_list_components for the names, or buefy_search to search the docs.` };
}

function checkName(value) {
  if (typeof value !== 'string' || !value.trim()) return 'component_name must not be empty.';
  if (value.length > LIMITS.nameLength) return `component_name must be at most ${LIMITS.nameLength} characters.`;
  return null;
}

// ── Tools ────────────────────────────────────────────────────────────────────

/** @returns {ToolResult} */
export function listComponents() {
  const { docs } = getData();
  const sorted = [...docs.components.values()].sort((a, b) => a.name.localeCompare(b.name));
  const lines = [`Buefy ${docs.version} (Vue 3): ${sorted.length} components.`, ''];
  for (const component of sorted) {
    lines.push(`**${component.name}** — ${component.description || '(no description)'}`);
    for (const subName of component.subComponents.keys()) lines.push(`  └ ${subName}`);
  }
  return ok(lines.join('\n'));
}

/** @returns {ToolResult} */
export function getComponent({ component_name, sections } = {}) {
  const invalid = checkName(component_name);
  if (invalid) return error(invalid);

  const keys = sections?.length ? SECTION_KEYS.filter(key => sections.includes(key)) : SECTION_KEYS;
  if (!keys.length) return error(`sections must contain one or more of: ${SECTION_KEYS.join(', ')}.`);

  const found = resolveName(component_name);
  if (found.error) return error(found.error);
  return ok(found.sub ? formatSubComponent(found.sub, keys) : formatComponent(found.component, keys));
}

/** @returns {ToolResult} */
export function searchComponents({ query } = {}) {
  if (typeof query !== 'string' || !query.trim()) return error('query must not be empty.');
  if (query.length > LIMITS.queryLength) return error(`query must be at most ${LIMITS.queryLength} characters.`);

  const terms = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, LIMITS.queryTerms);
  const { docs } = getData();
  const results = [];

  for (const component of docs.components.values()) {
    const nameKey = normalizeName(component.name);
    const description = component.description.toLowerCase();
    const raw = component.rawText.toLowerCase();
    // API rows of the component (weight 2) and of its sub-components (weight 1).
    const rows = [
      { owner: component.name, sections: component.sections, weight: 2 },
      ...[...component.subComponents.values()].map(sub => ({ owner: sub.name, sections: sub.sections, weight: 1 })),
    ].flatMap(({ owner, sections, weight }) =>
      SECTION_KEYS.flatMap(key => (sections[key]?.rows ?? []).map(row => ({ owner, key, row, weight }))),
    );

    let score = 0;
    let matched = 0;
    const snippets = [];

    for (const term of terms) {
      const key = normalizeName(term);
      let hit = false;
      if (key && (nameKey === key || nameKey === `b${key}`)) { score += 100; hit = true; }
      else if (key && nameKey.includes(key)) { score += 20; hit = true; }
      for (const subName of component.subComponents.keys()) {
        if (key && normalizeName(subName).includes(key)) { score += 10; hit = true; }
      }
      if (description.includes(term)) { score += 8; hit = true; }
      for (const { owner, key: section, row, weight } of rows) {
        const rowName = row[0].toLowerCase();
        if (!rowName.includes(term)) continue;
        const exact = rowName === term;
        score += (exact ? 6 : 3) * weight;
        hit = true;
        const text = `${owner} ${section.slice(0, -1)} \`${row[0]}\` — ${row[row.length - 1]}`;
        snippets.push({
          rank: (exact ? 0 : 2) + (weight === 2 ? 0 : 1),
          text: text.length > LIMITS.snippetLength ? `${text.slice(0, LIMITS.snippetLength - 1)}…` : text,
        });
      }
      if (!hit && raw.includes(term)) { score += 1; hit = true; }
      if (hit) matched++;
    }

    if (matched > 0) {
      // Exact API-name matches on the component itself first; stable order otherwise.
      const ordered = snippets.map((s, i) => ({ ...s, i })).sort((a, b) => a.rank - b.rank || a.i - b.i);
      const unique = [...new Set(ordered.map(s => s.text))].slice(0, LIMITS.snippetsPerResult);
      results.push({ component, score, matched, snippets: unique });
    }
  }

  if (!results.length) return ok(`No Buefy components match "${query}". Try a broader term, or call buefy_list_components.`);

  results.sort((a, b) => b.matched - a.matched || b.score - a.score || a.component.name.localeCompare(b.component.name));
  const shown = results.slice(0, LIMITS.searchResults);
  const lines = [
    results.length > shown.length
      ? `Found ${results.length} components for "${query}"; showing the top ${shown.length}:`
      : `Found ${results.length} component(s) for "${query}":`,
    '',
  ];
  for (const { component, snippets } of shown) {
    lines.push(`**${component.name}** — ${component.description}`);
    for (const snippet of snippets) lines.push(`  • ${snippet}`);
    lines.push('');
  }
  lines.push('Call buefy_get_component for the full API of a component.');
  return ok(lines.join('\n'));
}

/** @returns {ToolResult} */
export function getInstallation() {
  const { docs } = getData();
  return ok(`Buefy ${docs.version}\n\n${docs.installationText}`);
}

/** @returns {ToolResult} */
export function getVersion() {
  const { docs, meta } = getData();
  const major = docs.version.split('.')[0];
  const lines = [
    `buefy-mcp server: ${pkg.version}`,
    `Bundled Buefy documentation: ${docs.version} (Buefy ${major}.x for Vue 3; Buefy for Vue 2 is not covered)`,
    `Source: ${meta.repository} at ${meta.ref} (commit ${meta.commit})`,
    `Documentation URL: https://buefy.org/documentation`,
    `Components: ${docs.components.size} (+ ${docs.subComponents.size} sub-components), examples: ${meta.examples}`,
    `mcp.txt SHA-256: ${meta.files['mcp.txt'].sha256}`,
    `examples.json SHA-256: ${meta.files['examples.json'].sha256}`,
  ];
  if (meta.generator) {
    lines.push(`Generated with buefy/buefy generate-mcp at commit ${meta.generator.commit} (${meta.generator.note})`);
  }
  return ok(lines.join('\n'));
}

function exampleLabel(example) {
  return example.title ? `${example.title} (\`${example.id}\`)` : `\`${example.id}\` (untitled first example)`;
}

/** @returns {ToolResult} */
export function getExamples({ component_name, example } = {}) {
  const invalid = checkName(component_name);
  if (invalid) return error(invalid);
  if (example !== undefined && (typeof example !== 'string' || example.length > LIMITS.nameLength)) {
    return error(`example must be a string of at most ${LIMITS.nameLength} characters.`);
  }

  const found = resolveName(component_name);
  if (found.error) return error(found.error);

  const { docs, examples, meta } = getData();
  const component = found.component ?? docs.components.get(found.sub.parent);
  const list = examples.components[component.name] ?? [];
  const via = found.sub ? ` (${found.sub.name} is documented with ${component.name})` : '';
  if (!list.length) return ok(`The Buefy docs have no examples for ${component.name}${via}.`);

  if (example === undefined || !example.trim()) {
    const lines = [`${component.name} examples from the Buefy ${docs.version} docs${via}:`, ''];
    for (const item of list) lines.push(`- ${exampleLabel(item)}`);
    lines.push('', 'Call buefy_get_examples again with `example` set to an id or title to get its source.');
    return ok(lines.join('\n'));
  }

  const key = example.trim().toLowerCase();
  const exact = list.find(e => e.id === key || e.title?.toLowerCase() === key);
  const partial = list.filter(e => e.id.includes(key) || e.title?.toLowerCase().includes(key));
  const match = exact ?? (partial.length === 1 ? partial[0] : null);
  if (!match) {
    const ids = list.map(e => e.id).join(', ');
    return error(
      partial.length > 1
        ? `"${example}" matches several ${component.name} examples: ${partial.map(e => e.id).join(', ')}.`
        : `${component.name} has no example "${example}". Available: ${ids}.`,
    );
  }

  const lang = match.file.endsWith('.vue') ? 'vue' : match.file.endsWith('.ts') ? 'ts' : 'js';
  return ok(
    [
      `## ${component.name}: ${match.title ?? match.id}`,
      `Verbatim from the Buefy ${docs.version} docs: ${meta.repository}/blob/${meta.commit}/${match.file}`,
      'Imports from `@/` and the docs mock API are specific to the docs site.',
      '',
      '```' + lang,
      match.code.trimEnd(),
      '```',
    ].join('\n'),
  );
}
