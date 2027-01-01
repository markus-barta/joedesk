import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { captureHeaderCrop } from '../scripts/browser/header-crop.mjs';
import { htmlDocument } from './fixtures/preview-dom.mjs';
import './browser-settings-crop.mjs';
import './board-status-details.mjs';

const marker = '[data-joedesk-header-crop]';
const ok = { html: '<b>Board OK</b>', label: 'Board OK', statusTone: 'ok' };
const fix = { html: '<b>Needs fix</b>', label: 'Needs fix', statusTone: 'bad' };

// Keep every appended node in document order so a first-match lookup can
// really see an earlier shot. Execute both expressions as sent to Chrome.
function phone() {
  const markup = '<header class="top" id="live"><button id="hdrHealth">Live</button></header>';
  const document = htmlDocument(markup);
  document.documentElement = { scrollHeight: 900 };
  const live = document.querySelector('header.top');
  live.getBoundingClientRect = () => ({ left: 0.5, width: 359.5 });
  const calls = [];
  const page = {
    evaluate(source) {
      calls.push('evaluate');
      return runInNewContext(source, { document, scrollX: 2 });
    },
  };
  live.cloneNode = deep => {
    assert.equal(deep, true);
    return htmlDocument(markup).querySelector('header.top');
  };
  document.append = copy => {
    calls.push('append');
    copy.parentElement = document;
    document.children.push(copy);
    const remove = copy.remove.bind(copy);
    copy.remove = () => {
      calls.push('remove');
      if (page.removeError) throw page.removeError;
      remove();
    };
  };
  const copies = () => document.querySelectorAll(marker);
  function capture(view, during) {
    return captureHeaderCrop(page, view, selector => {
      calls.push('capture');
      assert.equal(selector, marker);
      const copy = document.querySelector(selector);
      assert.equal(copies().length, 1);
      assert.equal(copy.querySelector('button').innerHTML, view.html);
      assert.equal(copy.querySelector('button').dataset.tone, view.statusTone);
      return during?.(copy);
    });
  }
  return { page, calls, document, live, copies, capture };
}

const sequence = ['evaluate', 'append', 'capture', 'evaluate', 'remove'];

test('phone crop rejects residue before a second mount or capture and leaves the next shot clean', async () => {
  const { page, calls, copies, capture } = phone();
  const cleanup = new Error('removal failed');
  page.removeError = cleanup;
  await assert.rejects(capture(ok), error => error === cleanup);
  assert.deepEqual(calls.splice(0), sequence);
  assert.deepEqual(copies().map(copy => copy.textContent), [ok.label]);

  delete page.removeError;
  await assert.rejects(capture(fix), /Header crop.*existing/i);
  assert.deepEqual(calls.splice(0), ['evaluate', 'evaluate', 'remove']);
  assert.deepEqual(copies(), []);
  await capture(fix);
  assert.deepEqual(calls, sequence);
  assert.deepEqual(copies(), []);
});

test('phone crop preserves capture or dirty mount errors ahead of a second cleanup failure', async () => {
  const { page, calls, copies, capture } = phone();
  const png = new Error('PNG failed'), cleanup = new Error('remove failed');
  page.removeError = cleanup;
  await assert.rejects(capture(ok, () => { throw png; }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [png, cleanup]);
    return true;
  });
  const [original] = copies();
  await assert.rejects(capture(fix), error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.errors[0].message, /Header crop.*existing/i);
    assert.deepEqual(error.errors.slice(1), [cleanup]);
    return true;
  });
  assert.deepEqual(calls, [...sequence, 'evaluate', 'evaluate', 'remove']);
  assert.deepEqual(copies(), [original]);
});

test('phone crop leaves misplaced markers on live elements untouched', async () => {
  const { calls, document, live, capture } = phone();
  const button = document.getElementById('hdrHealth');
  for (const node of [live, button]) node.setAttribute('data-joedesk-header-crop', '');
  await assert.rejects(capture(fix), error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.errors[0].message, /Header crop.*existing/i);
    assert.match(error.errors[1].message, /refuses to remove/);
    return true;
  });
  assert.deepEqual(calls, ['evaluate', 'evaluate']);
  assert.equal(document.getElementById('live'), live);
  assert.equal(document.getElementById('hdrHealth'), button);
  assert.deepEqual(document.querySelectorAll(marker), [live, button]);
});

test('phone crops protect the active page while another page captures and the live header updates', async () => {
  const { calls, document, live, copies, capture } = phone(), other = phone();
  const button = document.getElementById('hdrHealth');
  await capture(ok, async copy => {
    await assert.rejects(capture(fix), /already in progress/);
    await other.capture(fix);
    assert.deepEqual(other.calls, sequence);
    assert.deepEqual(other.copies(), []);
    assert.deepEqual(calls, ['evaluate', 'append', 'capture']);
    assert.equal(document.getElementById('live'), live);
    assert.equal(document.getElementById('hdrHealth'), button);
    assert.equal(copy.hasAttribute('id'), false);
    assert.deepEqual(copy.querySelectorAll('[id]'), []);
    assert.equal(copy.inert, true);
    assert.equal(copy.getAttribute('aria-hidden'), 'true');
    assert.deepEqual(copy.style, { position: 'absolute', left: '2.5px', top: '916px', width: '359.5px', pointerEvents: 'none' });
    button.textContent = 'Updated';
    assert.equal(copy.textContent, ok.label);
  });
  assert.deepEqual(calls, sequence);
  assert.deepEqual(copies(), []);
  assert.equal(document.getElementById('hdrHealth').textContent, 'Updated');
});
