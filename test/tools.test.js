import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getData } from '../src/parser.js';
import {
  getComponent,
  getExamples,
  getInstallation,
  getVersion,
  listComponents,
  resolveName,
  searchComponents,
} from '../src/tools.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('bundled data', () => {
  const { docs, examples, meta } = getData();

  it('matches the checksums and counts in meta.json', () => {
    for (const [name, { sha256, bytes }] of Object.entries(meta.files)) {
      const content = readFileSync(new URL(`../data/${name}`, import.meta.url));
      assert.equal(createHash('sha256').update(content).digest('hex'), sha256, name);
      assert.equal(content.length, bytes, name);
    }
    assert.equal(docs.components.size, meta.components);
    assert.equal(docs.subComponents.size, meta.subComponents);
    assert.equal(Object.values(examples.components).flat().length, meta.examples);
    assert.equal(docs.version, meta.buefyVersion);
  });

  it('parses without warnings', () => {
    assert.deepEqual(docs.warnings, []);
  });

  it('is Buefy 3 documentation', () => {
    assert.match(docs.version, /^3\./);
  });

  it('includes recently added components', () => {
    for (const name of ['BBadge', 'BTree', 'BTable', 'BButton']) assert.ok(docs.components.has(name), name);
    for (const name of ['BTableColumn', 'BTabItem', 'BDropdownItem']) assert.ok(docs.subComponents.has(name), name);
  });
});

describe('buefy_list_components', () => {
  it('lists components with sub-components, sorted', () => {
    const { text, isError } = listComponents();
    assert.equal(isError, undefined);
    assert.match(text, /^Buefy 3\.\d+\.\d+ \(Vue 3\): \d+ components\./);
    assert.ok(text.indexOf('**BAutocomplete**') < text.indexOf('**BButton**'));
    assert.match(text, /\*\*BTable\*\* — .+\n {2}└ BTableColumn/);
  });
});

describe('component lookup', () => {
  it('finds exact names', () => {
    assert.equal(resolveName('BButton').component.name, 'BButton');
  });

  it('is case-insensitive and accepts names without the B prefix', () => {
    assert.equal(resolveName('bbutton').component.name, 'BButton');
    assert.equal(resolveName('button').component.name, 'BButton');
    assert.equal(resolveName('TABLE').component.name, 'BTable');
  });

  it('accepts kebab-case and tag syntax', () => {
    assert.equal(resolveName('b-table-column').sub.name, 'BTableColumn');
    assert.equal(resolveName('<b-tab-item>').sub.name, 'BTabItem');
  });

  it('prefers an exact component over partial matches', () => {
    // "table" is also part of BTableColumn
    assert.equal(resolveName('table').component.name, 'BTable');
    // "tag" is also part of BTaglist and BTaginput
    assert.equal(resolveName('tag').component.name, 'BTag');
  });

  it('accepts a unique partial name', () => {
    assert.equal(resolveName('autocompl').component.name, 'BAutocomplete');
  });

  it('reports ambiguous partial names with candidates', () => {
    const { error } = resolveName('item');
    assert.match(error, /matches several components: .*BDropdownItem.*BTabItem/);
  });

  it('reports unknown names', () => {
    assert.match(resolveName('BNotAThing').error, /No Buefy component named "BNotAThing"/);
  });
});

describe('buefy_get_component', () => {
  it('returns all sections of a component and its sub-components', () => {
    const { text, isError } = getComponent({ component_name: 'table' });
    assert.equal(isError, undefined);
    assert.match(text, /^## BTable\n/);
    for (const heading of ['### Props', '### Events', '### Slots', '### Methods', '### BTableColumn']) {
      assert.ok(text.includes(heading), heading);
    }
  });

  it('returns a sub-component on its own', () => {
    const { text } = getComponent({ component_name: 'BTableColumn' });
    assert.match(text, /^## BTableColumn\n\nSub-component of BTable/);
    assert.doesNotMatch(text, /## BTable\n/);
  });

  it('filters sections', () => {
    const { text } = getComponent({ component_name: 'BTable', sections: ['events'] });
    assert.ok(text.includes('### Events'));
    assert.ok(!text.includes('### Props'));
    assert.ok(text.length < getComponent({ component_name: 'BTable' }).text.length / 2);
  });

  it('re-escapes pipes so tables stay well-formed', () => {
    const { text } = getComponent({ component_name: 'BDatepicker' });
    assert.match(text, /Date\[\] \\\| null/);
    // Every row has as many unescaped pipes as the header of its table.
    let expected = 0;
    for (const line of text.split('\n')) {
      if (!line.startsWith('|')) continue;
      const pipes = line.split(/(?<!\\)\|/).length;
      if (/^\|---/.test(line)) continue;
      if (/^\| (Prop|Event|Slot|Method) \|/.test(line)) expected = pipes;
      else assert.equal(pipes, expected, `row has an unexpected number of cells: ${line}`);
    }
  });

  it('rejects empty and oversized names', () => {
    assert.equal(getComponent({ component_name: '   ' }).isError, true);
    assert.equal(getComponent({ component_name: 'x'.repeat(101) }).isError, true);
    assert.equal(getComponent({}).isError, true);
  });

  it('reports unknown and ambiguous names as errors', () => {
    assert.equal(getComponent({ component_name: 'nothing-here' }).isError, true);
    assert.equal(getComponent({ component_name: 'item' }).isError, true);
  });
});

describe('buefy_search', () => {
  const top = query => searchComponents({ query }).text.match(/\*\*(B\w+)\*\*/g).map(s => s.slice(2, -2));

  it('ranks the named component first', () => {
    assert.equal(top('table')[0], 'BTable');
    assert.equal(top('upload')[0], 'BUpload');
    assert.equal(top('autocomplete')[0], 'BAutocomplete');
  });

  it('finds components by prop names', () => {
    assert.ok(top('date range').slice(0, 3).includes('BDatepicker'));
    assert.match(searchComponents({ query: 'date range' }).text, /prop `range`/);
  });

  it('matches all terms before some terms', () => {
    assert.equal(top('file upload')[0], 'BUpload');
  });

  it('is deterministic', () => {
    assert.equal(searchComponents({ query: 'v-model' }).text, searchComponents({ query: 'v-model' }).text);
  });

  it('limits results', () => {
    const { text } = searchComponents({ query: 'v-model' });
    assert.ok(top('v-model').length <= 10);
    assert.match(text, /showing the top 10/);
  });

  it('rejects empty and oversized queries', () => {
    assert.equal(searchComponents({ query: '  ' }).isError, true);
    assert.equal(searchComponents({ query: 'a'.repeat(201) }).isError, true);
  });

  it('reports no results without an error', () => {
    const result = searchComponents({ query: 'zzqqxxnotaword' });
    assert.equal(result.isError, undefined);
    assert.match(result.text, /No Buefy components match/);
  });
});

describe('buefy_get_installation', () => {
  it('returns the installation section with the correct stylesheet path', () => {
    const { text } = getInstallation();
    assert.match(text, /npm install buefy/);
    assert.match(text, /buefy\/dist\/css\/buefy\.css/);
  });
});

describe('buefy_get_version', () => {
  it('reports server and documentation versions', () => {
    const { meta } = getData();
    const { text } = getVersion();
    assert.ok(text.includes(`buefy-mcp server: ${pkg.version}`));
    assert.ok(text.includes(`Bundled Buefy documentation: ${meta.buefyVersion}`));
    assert.ok(text.includes(meta.commit));
    assert.ok(text.includes(meta.files['mcp.txt'].sha256));
    assert.match(text, /Vue 2 is not covered/);
  });
});

describe('buefy_get_examples', () => {
  it('lists examples for a component', () => {
    const { text } = getExamples({ component_name: 'button' });
    assert.match(text, /^BButton examples from the Buefy 3\.\d+\.\d+ docs:/);
    assert.match(text, /Sizes \(`sizes`\)/);
  });

  it('returns an example by id or title', () => {
    const byId = getExamples({ component_name: 'BButton', example: 'sizes' });
    const byTitle = getExamples({ component_name: 'BButton', example: 'Sizes' });
    assert.equal(byId.text, byTitle.text);
    assert.match(byId.text, /```vue\n<template>/);
    const { meta } = getData();
    assert.ok(byId.text.includes(`: ${meta.repository}/blob/${meta.commit}/packages/docs/`), 'links the source at the bundled commit');
  });

  it('returns the verbatim source', () => {
    const { examples } = getData();
    const source = examples.components.BButton.find(e => e.id === 'sizes').code.trimEnd();
    assert.ok(getExamples({ component_name: 'BButton', example: 'sizes' }).text.includes(source));
  });

  it('uses the parent examples for a sub-component', () => {
    assert.match(getExamples({ component_name: 'BTableColumn' }).text, /BTable examples .*\(BTableColumn is documented with BTable\)/);
  });

  it('reports unknown examples with the available ids', () => {
    const result = getExamples({ component_name: 'BButton', example: 'nope' });
    assert.equal(result.isError, true);
    assert.match(result.text, /Available: simple, /);
  });
});
