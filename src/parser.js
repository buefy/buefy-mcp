import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_FILE = join(__dirname, '..', 'data', 'mcp.txt');

const TABLE_SECTIONS = new Set(['Props', 'Events', 'Slots', 'Methods']);
const HEADER_WORDS = new Set(['prop', 'event', 'slot', 'method', 'type', 'default', 'description', 'parameters', 'props', 'return']);

/** @type {{ installationText: string, components: Map<string, Component> } | null} */
let _cache = null;

/**
 * @typedef {{ name: string, props: string[][], events: string[][], slots: string[][], methods: string[][] }} Section
 * @typedef {{ name: string, description: string, rawText: string, props: string[][], events: string[][], slots: string[][], methods: string[][], subComponents: Map<string, Section> }} Component
 */

export function getDocs() {
  if (_cache) return _cache;
  const content = readFileSync(DATA_FILE, 'utf8');
  _cache = parse(content);
  return _cache;
}

function parse(content) {
  const lines = content.split('\n');

  const compStart = lines.findIndex(l => l.trim() === '## Components');
  const installationText = lines.slice(0, compStart).join('\n').trim();

  const components = new Map();
  for (const chunk of splitIntoComponents(lines.slice(compStart + 1))) {
    const comp = parseComponent(chunk);
    components.set(comp.name.toUpperCase(), comp);
  }

  return { installationText, components };
}

function splitIntoComponents(lines) {
  const chunks = [];
  let current = null;
  for (const line of lines) {
    if (line.startsWith('### ')) {
      if (current) chunks.push(current);
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function parseComponent(lines) {
  const name = lines[0].slice(4).trim(); // strip '### '
  const description = findDescription(lines, 1);

  const { props, events, slots, methods, subComponents } = parseSections(lines.slice(1), name);

  return {
    name,
    description,
    rawText: lines.join('\n'),
    props,
    events,
    slots,
    methods,
    subComponents,
  };
}

function findDescription(lines, from) {
  for (let i = from; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t && !t.startsWith('#') && !t.startsWith('|') && !t.startsWith('-')) {
      return t;
    }
    if (t.startsWith('####')) break;
  }
  return '';
}

function parseSections(lines, parentName) {
  const parent = { props: [], events: [], slots: [], methods: [], subComponents: new Map() };
  let ctx = parent;
  let section = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('####')) {
      if (section && trimmed.startsWith('|')) {
        const row = parseRow(trimmed);
        if (row) ctx[section].push(row);
      }
      continue;
    }

    const heading = trimmed.slice(5).trim(); // strip '#### '
    if (TABLE_SECTIONS.has(heading)) {
      section = heading.toLowerCase();
    } else if (heading === parentName) {
      // Self-reference header — context stays as parent
      ctx = parent;
      section = null;
    } else {
      // True sub-component
      const sub = { name: heading, props: [], events: [], slots: [], methods: [] };
      parent.subComponents.set(heading, sub);
      ctx = sub;
      section = null;
    }
  }

  return parent;
}

function parseRow(line) {
  // Skip separator lines like |---|---|
  if (/^\|[\s|:-]+\|$/.test(line)) return null;

  const cells = line.split('|').slice(1, -1).map(c => c.trim());
  if (!cells.length) return null;

  // Skip header rows
  if (HEADER_WORDS.has(cells[0].toLowerCase())) return null;

  return cells;
}
