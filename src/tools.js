import { getDocs } from './parser.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatTable(rows, headers) {
  if (!rows || !rows.length) return '';
  const header = '| ' + headers.join(' | ') + ' |';
  const sep    = '|' + headers.map(() => '---|').join('');
  const body   = rows.map(r => {
    // Pad or truncate row to expected column count
    const cells = headers.map((_, i) => (r[i] ?? '—').replace(/\|/g, '\\|'));
    return '| ' + cells.join(' | ') + ' |';
  }).join('\n');
  return [header, sep, body].join('\n');
}

const PROPS_HEADERS   = ['Prop', 'Type', 'Default', 'Description'];
const EVENTS_HEADERS  = ['Event', 'Parameters', 'Description'];
const SLOTS_HEADERS   = ['Slot', 'Props', 'Description'];
const METHODS_HEADERS = ['Method', 'Parameters', 'Return', 'Description'];

function formatSection(section, rows, headers) {
  if (!rows || !rows.length) return '';
  return `### ${section}\n${formatTable(rows, headers)}`;
}

function formatComponent(comp) {
  const parts = [`## ${comp.name}`, comp.description || ''];

  parts.push(formatSection('Props',   comp.props,   PROPS_HEADERS));
  parts.push(formatSection('Events',  comp.events,  EVENTS_HEADERS));
  parts.push(formatSection('Slots',   comp.slots,   SLOTS_HEADERS));
  parts.push(formatSection('Methods', comp.methods, METHODS_HEADERS));

  for (const [, sub] of comp.subComponents) {
    const subParts = [`### ${sub.name}`];
    subParts.push(formatSection('Props',   sub.props,   PROPS_HEADERS));
    subParts.push(formatSection('Events',  sub.events,  EVENTS_HEADERS));
    subParts.push(formatSection('Slots',   sub.slots,   SLOTS_HEADERS));
    subParts.push(formatSection('Methods', sub.methods, METHODS_HEADERS));
    parts.push(subParts.filter(Boolean).join('\n\n'));
  }

  return parts.filter(Boolean).join('\n\n');
}

function findComponent(components, query) {
  const key = query.toUpperCase().trim();

  // Exact match
  if (components.has(key)) return { comp: components.get(key) };

  // Try with B prefix
  const withB = 'B' + key;
  if (components.has(withB)) return { comp: components.get(withB) };

  // Partial match
  const matches = [...components.keys()].filter(k => k.includes(key));
  if (matches.length === 1) return { comp: components.get(matches[0]) };
  if (matches.length > 1) {
    const names = matches.map(k => components.get(k).name).join(', ');
    return { error: `Multiple components match "${query}": ${names}. Please be more specific.` };
  }

  return { error: `Component "${query}" not found. Use buefy_list_components to see all available names.` };
}

// ── Tools ─────────────────────────────────────────────────────────────────────

export function listComponents() {
  const { components } = getDocs();
  const sorted = [...components.values()].sort((a, b) => a.name.localeCompare(b.name));

  const lines = [];
  for (const comp of sorted) {
    lines.push(`**${comp.name}** — ${comp.description || '(no description)'}`);
    for (const [subName] of comp.subComponents) {
      lines.push(`  └ ${subName}`);
    }
  }

  return lines.join('\n');
}

export function getComponent({ component_name }) {
  const { components } = getDocs();
  const result = findComponent(components, component_name);
  if (result.error) return result.error;
  return formatComponent(result.comp);
}

export function searchComponents({ query }) {
  const { components } = getDocs();
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return 'Please provide a search query.';

  const results = [];

  for (const [, comp] of components) {
    let score = 0;
    const snippets = [];
    const nameLower = comp.name.toLowerCase();
    const descLower = (comp.description || '').toLowerCase();
    const rawLower  = comp.rawText.toLowerCase();

    for (const term of terms) {
      if (nameLower.includes(term))  score += 10;
      if (descLower.includes(term))  score += 5;

      for (const [sectionKey, headers] of [
        ['props',   PROPS_HEADERS],
        ['events',  EVENTS_HEADERS],
        ['slots',   SLOTS_HEADERS],
        ['methods', METHODS_HEADERS],
      ]) {
        for (const row of comp[sectionKey]) {
          if ((row[0] || '').toLowerCase().includes(term)) {
            score += 3;
            const desc = row[row.length - 1] || '';
            snippets.push(`${sectionKey.slice(0, -1)}: \`${row[0]}\` — ${desc.slice(0, 80)}`);
          }
        }
        // Also search sub-components
        for (const [, sub] of comp.subComponents) {
          for (const row of sub[sectionKey]) {
            if ((row[0] || '').toLowerCase().includes(term)) {
              score += 2;
              snippets.push(`${sub.name} ${sectionKey.slice(0, -1)}: \`${row[0]}\``);
            }
          }
        }
      }

      if (score === 0 && rawLower.includes(term)) score += 1;
    }

    if (score > 0) results.push({ comp, score, snippets: [...new Set(snippets)].slice(0, 3) });
  }

  if (!results.length) return `No components found matching "${query}".`;

  results.sort((a, b) => b.score - a.score);

  const lines = [`Found ${results.length} component(s) for "${query}":\n`];
  for (const { comp, snippets } of results.slice(0, 10)) {
    lines.push(`**${comp.name}** — ${comp.description || ''}`);
    for (const s of snippets) lines.push(`  • ${s}`);
    lines.push('');
  }

  return lines.join('\n').trim();
}

export function getInstallation() {
  return getDocs().installationText;
}
