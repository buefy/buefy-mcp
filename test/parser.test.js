import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DocsError, parseDocs, splitRow, validateExamples } from '../src/parser.js';

const sample = readFileSync(new URL('./fixtures/sample.txt', import.meta.url), 'utf8');

describe('splitRow', () => {
  it('splits on pipes and trims cells', () => {
    assert.deepEqual(splitRow('| a | b |c|'), ['a', 'b', 'c']);
  });

  it('keeps escaped pipes inside a cell', () => {
    assert.deepEqual(splitRow('| value | `Date \\| null` | x |'), ['value', '`Date | null`', 'x']);
  });

  it('unescapes backslashes, including one at the end of a cell', () => {
    assert.deepEqual(splitRow('| a\\\\b | ends with \\\\ |'), ['a\\b', 'ends with \\']);
    assert.deepEqual(splitRow('| path\\\\ | \\\\\\| |'), ['path\\', '\\|']);
  });

  it('keeps empty cells', () => {
    assert.deepEqual(splitRow('| a |  | c |'), ['a', '', 'c']);
  });
});

describe('parseDocs', () => {
  const docs = parseDocs(sample);

  it('reads the version from the front matter', () => {
    assert.equal(docs.version, '9.8.7');
  });

  it('keeps the installation text without the front matter', () => {
    assert.match(docs.installationText, /^# Buefy 3/);
    assert.match(docs.installationText, /npm install buefy/);
    assert.doesNotMatch(docs.installationText, /version: 9\.8\.7/);
  });

  it('finds components and sub-components', () => {
    assert.deepEqual([...docs.components.keys()], ['BAlpha', 'BBeta']);
    assert.deepEqual([...docs.subComponents.keys()], ['BAlphaItem']);
    assert.equal(docs.subComponents.get('BAlphaItem').parent, 'BAlpha');
    assert.equal(docs.components.get('BAlpha').description, 'The first component.');
  });

  it('reads table columns from the header row', () => {
    const props = docs.components.get('BAlpha').sections.props;
    assert.deepEqual(props.columns, ['Prop', 'Type', 'Values', 'Default', 'Description']);
  });

  it('keeps API rows named like header words', () => {
    const names = docs.components.get('BAlpha').sections.props.rows.map(r => r[0]);
    assert.deepEqual(names, ['type', 'default', 'value']);
  });

  it('unescapes pipes in union types', () => {
    const rows = docs.components.get('BAlpha').sections.props.rows;
    assert.equal(rows[1][1], 'String | Number');
    assert.equal(rows[2][1], '`Date | Date[] | null`');
    assert.equal(docs.components.get('BAlpha').sections.events.rows[0][1], '`value: String|Number`');
  });

  it('attaches sections to the right sub-component', () => {
    const sub = docs.subComponents.get('BAlphaItem');
    assert.deepEqual(sub.sections.props.rows, [['label', 'String', '—', '—', 'Item label']]);
    assert.deepEqual(sub.sections.slots.rows, [['default', '—', 'Item content']]);
    assert.equal(docs.components.get('BAlpha').sections.slots, undefined);
  });

  it('parses methods', () => {
    assert.deepEqual(docs.components.get('BBeta').sections.methods.rows, [['focus', '—', '—', 'Focus the control']]);
  });

  it('produces no warnings for a well-formed document', () => {
    assert.deepEqual(docs.warnings, []);
  });

  it('handles CRLF line endings identically', () => {
    const crlf = parseDocs(sample.replace(/\n/g, '\r\n'));
    assert.equal(crlf.version, docs.version);
    assert.deepEqual([...crlf.components.keys()], [...docs.components.keys()]);
    assert.deepEqual(crlf.components.get('BAlpha').sections, docs.components.get('BAlpha').sections);
  });
});

describe('parseDocs on malformed documents', () => {
  it('rejects an empty document', () => {
    assert.throws(() => parseDocs(''), DocsError);
  });

  it('rejects a missing version', () => {
    assert.throws(() => parseDocs(sample.replace('version: 9.8.7\n', '')), /missing "version:"/);
  });

  it('rejects an invalid version', () => {
    assert.throws(() => parseDocs(sample.replace('version: 9.8.7', 'version: latest')), /invalid version/);
  });

  it('rejects a missing components section', () => {
    assert.throws(() => parseDocs(sample.replace('## Components', '## Parts')), /missing "## Components"/);
  });

  it('rejects a document without components', () => {
    const head = sample.slice(0, sample.indexOf('## Components') + '## Components'.length);
    assert.throws(() => parseDocs(head + '\n'), /no components found/);
  });

  it('rejects duplicate components', () => {
    assert.throws(() => parseDocs(sample + '\n### BBeta\nAgain.\n'), /duplicate component BBeta/);
  });

  it('rejects duplicate sub-components', () => {
    assert.throws(() => parseDocs(sample + '\n### BGamma\nX.\n\n#### BAlphaItem\n'), /duplicate sub-component BAlphaItem/);
  });

  it('rejects a duplicate section', () => {
    const doubled = sample.replace('#### Methods', '#### Methods\n| Method | Parameters | Return | Description |\n|---|---|---|---|\n| blur | — | — | Blur |\n\n#### Methods');
    assert.throws(() => parseDocs(doubled), /duplicate Methods section/);
  });

  it('repairs rows with the wrong number of cells and reports them', () => {
    const broken = sample.replace('| focus | — | — | Focus the control |', '| focus | — | Focus the control |\n| blur | a | b | c | d |');
    const docs = parseDocs(broken);
    const rows = docs.components.get('BBeta').sections.methods.rows;
    assert.deepEqual(rows[0], ['focus', '—', 'Focus the control', '—']);
    assert.deepEqual(rows[1], ['blur', 'a', 'b', 'c | d']);
    assert.equal(docs.warnings.length, 2);
  });

  it('reports a missing description', () => {
    const docs = parseDocs(sample.replace('The second component.\n', ''));
    assert.ok(docs.warnings.includes('BBeta: no description'));
  });
});

describe('validateExamples', () => {
  const docs = parseDocs(sample);
  const valid = () => ({
    version: '9.8.7',
    components: { BAlpha: [{ id: 'simple', title: null, file: 'a/ExSimple.vue', code: '<template />\n' }] },
  });

  it('accepts a valid document', () => {
    assert.equal(validateExamples(valid(), docs).components.BAlpha.length, 1);
  });

  it('rejects a version mismatch', () => {
    assert.throws(() => validateExamples({ ...valid(), version: '1.0.0' }, docs), /does not match/);
  });

  it('rejects unknown components', () => {
    const data = valid();
    data.components.BNope = data.components.BAlpha;
    assert.throws(() => validateExamples(data, docs), /unknown component BNope/);
  });

  it('rejects duplicate example ids', () => {
    const data = valid();
    data.components.BAlpha.push({ ...data.components.BAlpha[0] });
    assert.throws(() => validateExamples(data, docs), /duplicate example/);
  });

  it('rejects examples without source', () => {
    const data = valid();
    data.components.BAlpha[0].code = '  ';
    assert.throws(() => validateExamples(data, docs), /has no source/);
  });
});
