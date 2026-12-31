import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fleetSettingsControls } from '../scripts/browser/settings-checks.mjs';
import { designActions, designFleet, NOW } from '../scripts/browser/settings-fixtures.mjs';
import { builders, htmlDocument } from './fixtures/preview-dom.mjs';

const M = await import('../public/joe/settings-model.js');
const text = el => el.textContent.replace(/\s+/g, ' ').trim();

test('One home per setting counts and names the complete, initially closed source table', async () => {
  const { sourceSection } = await builders('settings.js', ['sourceSection']);
  const section = htmlDocument(sourceSection()).querySelector('#set-source');
  const heading = section.querySelector('h2'), facts = section.querySelector('#srcFacts');
  const details = section.querySelector('details'), summary = details.firstElementChild;
  const sources = Object.entries(M.SOURCES);
  assert.equal(heading.id, section.getAttribute('aria-labelledby'));
  assert.equal(heading.getAttribute('tabindex'), '-1');
  assert.equal(text(heading), 'Where this is defined');
  assert.equal(text(section.querySelector('.sec-head p')), 'The file and version JoeDesk reads.');
  assert.deepEqual(section.children.filter(el => el.tagName && el.tagName !== 'style'), [heading.closest('.sec-head'), facts, details]);
  assert.equal(section.querySelectorAll('details').length, 1);
  assert.equal(details.hasAttribute('open'), false);
  assert.equal(summary.tagName, 'summary');
  assert.equal(text(summary), `One home per setting (${sources.length})`);
  assert.equal(section.querySelectorAll('table').length, 1);
  const table = details.querySelector('table'), note = details.querySelector('p');
  assert.equal(table.getAttribute('aria-labelledby'), summary.querySelector('h3').id);
  assert.equal(table.getAttribute('aria-describedby'), note.id);
  assert.equal(text(note), 'Each setting comes from one key. The last column is for reference only.');
  assert.deepEqual(table.querySelectorAll('thead th').map(text), ['Setting', 'Read from', 'Not an input']);
  assert.deepEqual(fleetSettingsControls(section), []);
  assert.equal(details.querySelector('button, form, [contenteditable]'), null);

  // Keep the exact soft break positions, including after the file name.
  const breaks = el => el.children.map(node => node.tagName ? `<${node.tagName}>` : node).join('');
  const rows = table.querySelectorAll('tbody tr');
  assert.equal(rows.length, sources.length);
  for (const [i, [key, reference]] of sources.entries()) {
    const path = `fleet-config.json#${key}`, cells = rows[i].querySelectorAll('td');
    assert.deepEqual(cells.map(cell => cell.textContent), [M.FIELD[key].label, path, reference]);
    assert.equal(breaks(cells[1].querySelector('code')), path.replace(/[.#/]/g, '$&<wbr>'));
    assert.equal(breaks(cells[2]), reference.replaceAll('/', '/<wbr>'));
  }
});

test('System refreshes all seven facts and warnings outside the same open reference', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const doc = htmlDocument('<nav id="setNav"></nav><main id="setMain"></main><nav id="systemNav"></nav><main id="systemMain"></main>');
  doc.body = { dataset: {} };
  doc.documentElement = { dataset: {} };
  globalThis.document = doc;
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'document', previous); else delete globalThis.document; });
  const page = await builders('settings.js', ['buildSkeleton', 'holdDraft'], 'system-source',
    "addTerms(M.FIELD_TERMS); function holdDraft() { state = M.edit(state, 'desks.maxBusyDesks', '8'); }");
  page.buildSkeleton();
  const system = doc.querySelector('#systemMain'), details = system.querySelector('#set-source details');
  const table = details.querySelector('table'), facts = system.querySelector('#srcFacts');
  const config = designFleet(), file = { kind: 'stored', path: '/paper/fleet-config.json' };
  const log = { entries: designActions().reverse() };
  function read(value, reason = null, actions = log) {
    page.renderSettings({ feeds: { 'fleet-config': { value, reason } }, states: {}, now: NOW, fleetSource: value && file, actions }, 'system');
    assert.deepEqual(fleetSettingsControls(system), []);
    assert.equal(system.querySelector('#set-source details'), details);
    assert.equal(details.querySelector('table'), table);
    const lastGood = value && reason;
    assert.deepEqual(facts.querySelectorAll('dt').map(text), ['State', 'Format', 'Format name',
      lastGood ? 'Last good version' : 'Saved version', lastGood ? 'Last good saved at' : 'Saved at', 'File the board reads', 'Last sent']);
    const values = facts.querySelectorAll('dd').map(text);
    assert.equal(values.length, 7);
    return values;
  }
  const unavailable = read(null, 'refresh_failed', { entries: null, reason: 'refresh_failed' });
  assert.equal(unavailable[0], 'Not available');
  assert.deepEqual(unavailable.slice(5), ['Not reported', 'Unknown · the change log is unavailable']);
  assert.equal(details.hasAttribute('open'), false);
  const current = read(config);
  assert.deepEqual(current, ['Current · stays current until replaced', `${config.$schema} $schema`, `${config.schema} schema`,
    'Version 12 · fc-000012 rev', '9 Oct 2026, 20:12:44 Vienna updatedAt', `${file.path} · the shared file`, 'Sent · 9 Oct, 20:12 Vienna · version 12']);
  details.setAttribute('open', '');
  assert.deepEqual(read(config, 'refresh_failed'), ['Unavailable · showing last good', ...current.slice(1)]);
  assert.deepEqual(read(config), current);
  page.holdDraft();
  assert.deepEqual(read({ ...config, rev: 'fc-000013' }), ['Replaced · version 13 is now saved', ...current.slice(1)]);
  assert.ok(details.hasAttribute('open'));
});
