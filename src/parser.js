import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

/** API table sections a component can document, in display order. */
export const SECTION_KEYS = ['props', 'events', 'slots', 'methods'];
const SECTION_HEADINGS = new Map(SECTION_KEYS.map(key => [key[0].toUpperCase() + key.slice(1), key]));

/**
 * @typedef {{ columns: string[], rows: string[][] }} Table
 * @typedef {{ props?: Table, events?: Table, slots?: Table, methods?: Table }} Sections
 * @typedef {{ name: string, parent: string, sections: Sections }} SubComponent
 * @typedef {{ name: string, description: string, rawText: string, sections: Sections, subComponents: Map<string, SubComponent> }} Component
 * @typedef {{
 *   version: string,
 *   installationText: string,
 *   components: Map<string, Component>,
 *   subComponents: Map<string, SubComponent>,
 *   warnings: string[],
 * }} Docs
 * @typedef {{ id: string, title: string | null, file: string, code: string }} Example
 * @typedef {{ version: string, components: Record<string, Example[]> }} Examples
 */

/** Thrown when the bundled or downloaded documentation is not usable. */
export class DocsError extends Error {
  name = 'DocsError';
}

/** Splits a Markdown table row on unescaped pipes and unescapes `\|` and `\\` inside cells. */
export function splitRow(line) {
  const cells = [];
  let cell = '';
  const text = line.trim();
  let endsWithPipe = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    endsWithPipe = false;
    if (ch === '\\' && (text[i + 1] === '|' || text[i + 1] === '\\')) {
      cell += text[i + 1];
      i++;
    } else if (ch === '|') {
      cells.push(cell);
      cell = '';
      endsWithPipe = true;
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  // A row starts and ends with a pipe, which leaves an empty first and last cell.
  if (text.startsWith('|')) cells.shift();
  if (endsWithPipe) cells.pop();
  return cells.map(c => c.trim());
}

function isSeparatorRow(line) {
  return /^\|(\s*:?-+:?\s*\|)+\s*$/.test(line.trim());
}

function parseFrontMatter(lines) {
  if (lines[0]?.trim() !== '---') return { version: null, end: 0 };
  const end = lines.indexOf('---', 1);
  if (end === -1) return { version: null, end: 0 };
  let version = null;
  for (const line of lines.slice(1, end)) {
    const match = line.match(/^version:\s*(\S+)\s*$/);
    if (match) version = match[1];
  }
  return { version, end: end + 1 };
}

/**
 * Parses one table starting at `start` (a line beginning with `|`).
 * The header is the row before the `|---|` separator, so API rows named like a
 * header word (`type`, `default`, ...) are never mistaken for headers.
 */
function parseTable(lines, start, context, warnings) {
  let end = start;
  while (end < lines.length && lines[end].trim().startsWith('|')) end++;
  const block = lines.slice(start, end);

  if (block.length < 2 || !isSeparatorRow(block[1])) {
    warnings.push(`${context}: table without a header row`);
    return { table: null, next: end };
  }

  const columns = splitRow(block[0]);
  const rows = [];
  for (const line of block.slice(2)) {
    let cells = splitRow(line);
    if (cells.length > columns.length) {
      warnings.push(`${context}: row "${cells[0]}" has ${cells.length} cells, expected ${columns.length}`);
      cells = [...cells.slice(0, columns.length - 1), cells.slice(columns.length - 1).join(' | ')];
    } else if (cells.length < columns.length) {
      warnings.push(`${context}: row "${cells[0]}" has ${cells.length} cells, expected ${columns.length}`);
      cells = [...cells, ...Array(columns.length - cells.length).fill('—')];
    }
    rows.push(cells);
  }
  return { table: { columns, rows }, next: end };
}

function parseComponent(lines, subComponentIndex, warnings) {
  const name = lines[0].slice(4).trim();
  /** @type {Component} */
  const component = {
    name,
    description: '',
    rawText: lines.join('\n'),
    sections: {},
    subComponents: new Map(),
  };

  let target = component.sections;
  let targetName = name;
  let sectionKey = null;

  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();

    if (trimmed.startsWith('#### ')) {
      const heading = trimmed.slice(5).trim();
      if (SECTION_HEADINGS.has(heading)) {
        sectionKey = SECTION_HEADINGS.get(heading);
        if (target[sectionKey]) throw new DocsError(`${targetName}: duplicate ${heading} section`);
      } else if (heading === name) {
        // Older documents repeat the parent name before its own tables.
        target = component.sections;
        targetName = name;
        sectionKey = null;
      } else {
        if (subComponentIndex.has(heading) || component.subComponents.has(heading)) {
          throw new DocsError(`duplicate sub-component ${heading}`);
        }
        const sub = { name: heading, parent: name, sections: {} };
        component.subComponents.set(heading, sub);
        subComponentIndex.set(heading, sub);
        target = sub.sections;
        targetName = heading;
        sectionKey = null;
      }
      continue;
    }

    if (trimmed.startsWith('|')) {
      const context = `${targetName} ${sectionKey ?? '(no section)'}`;
      const { table, next } = parseTable(lines, i, context, warnings);
      if (table && sectionKey) target[sectionKey] = table;
      else if (table) warnings.push(`${context}: table outside a Props/Events/Slots/Methods section`);
      i = next - 1;
      continue;
    }

    if (!component.description && trimmed && !trimmed.startsWith('#') && target === component.sections && !sectionKey) {
      component.description = trimmed;
    }
  }

  if (!component.description) warnings.push(`${name}: no description`);
  return component;
}

/**
 * Parses the Buefy `mcp.txt` document. Throws DocsError when the document is
 * structurally unusable; recoverable problems are collected in `warnings`.
 *
 * @param {string} content
 * @returns {Docs}
 */
export function parseDocs(content) {
  if (typeof content !== 'string' || !content.trim()) throw new DocsError('documentation is empty');

  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const { version, end: bodyStart } = parseFrontMatter(lines);
  if (!version) throw new DocsError('missing "version:" in the front matter');
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version)) throw new DocsError(`invalid version "${version}"`);

  const compStart = lines.findIndex(l => l.trim() === '## Components');
  if (compStart === -1) throw new DocsError('missing "## Components" section');

  const installationText = lines.slice(bodyStart, compStart).join('\n').trim();
  if (!installationText) throw new DocsError('missing installation section');

  const warnings = [];
  const components = new Map();
  const subComponents = new Map();

  let chunk = null;
  const flush = () => {
    if (!chunk) return;
    const component = parseComponent(chunk, subComponents, warnings);
    if (components.has(component.name)) throw new DocsError(`duplicate component ${component.name}`);
    components.set(component.name, component);
  };
  for (const line of lines.slice(compStart + 1)) {
    if (line.startsWith('### ')) {
      flush();
      chunk = [line];
    } else if (chunk) {
      chunk.push(line);
    }
  }
  flush();

  if (components.size === 0) throw new DocsError('no components found');
  for (const name of subComponents.keys()) {
    if (components.has(name)) throw new DocsError(`${name} is both a component and a sub-component`);
  }

  return { version, installationText, components, subComponents, warnings };
}

/**
 * Validates the examples document against the parsed docs.
 *
 * @param {unknown} data
 * @param {Docs} docs
 * @returns {Examples}
 */
export function validateExamples(data, docs) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new DocsError('examples: not an object');
  const { version, components } = /** @type {Record<string, unknown>} */ (data);
  if (version !== docs.version) {
    throw new DocsError(`examples: version ${version} does not match documentation version ${docs.version}`);
  }
  if (!components || typeof components !== 'object' || Array.isArray(components)) {
    throw new DocsError('examples: missing components');
  }
  for (const [name, list] of Object.entries(components)) {
    if (!docs.components.has(name)) throw new DocsError(`examples: unknown component ${name}`);
    if (!Array.isArray(list) || list.length === 0) throw new DocsError(`examples: ${name} has no examples`);
    const ids = new Set();
    for (const example of list) {
      if (typeof example?.id !== 'string' || !example.id) throw new DocsError(`examples: ${name} has an example without id`);
      if (ids.has(example.id)) throw new DocsError(`examples: duplicate example ${name}/${example.id}`);
      ids.add(example.id);
      if (example.title !== null && typeof example.title !== 'string') throw new DocsError(`examples: ${name}/${example.id} has an invalid title`);
      if (typeof example.file !== 'string' || typeof example.code !== 'string' || !example.code.trim()) {
        throw new DocsError(`examples: ${name}/${example.id} has no source`);
      }
    }
  }
  return /** @type {Examples} */ (data);
}

let cache = null;

/**
 * Loads and parses the bundled data once per process.
 *
 * @returns {{ docs: Docs, examples: Examples, meta: Record<string, any> }}
 */
export function getData() {
  if (cache) return cache;
  const docs = parseDocs(readFileSync(join(DATA_DIR, 'mcp.txt'), 'utf8'));
  const examples = validateExamples(JSON.parse(readFileSync(join(DATA_DIR, 'examples.json'), 'utf8')), docs);
  const meta = JSON.parse(readFileSync(join(DATA_DIR, 'meta.json'), 'utf8'));
  cache = { docs, examples, meta };
  return cache;
}

/** Backwards-compatible accessor for the parsed component docs. */
export function getDocs() {
  return getData().docs;
}
