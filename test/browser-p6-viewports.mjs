import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { refreshP6Status, runP6Viewports, waitForTouchConfirmation } from '../scripts/browser/p6-viewports.mjs';

const tags = ['1440-light', '1440-dark', '390-light', '390-dark'];
// Independent worker records. The small synthetic history can advance without
// copying the release ledger or importing the collector's expectations.
const about = 'About shows sequence 20, deployed sequences 19, 18 and 17, ' +
  'deployed and adopted sequences 16, 15, 14 and 13, superseded published sequence 12, ' +
  'deployed and adopted sequences 11, 10 and 9, published sequence 8, ' +
  'deployed sequences 7 through 1, and legacy history, without aborted publications';
function viewChecks(tag) {
  const phone = tag.startsWith('390-');
  const checks = [];
  const screens = ['desk', 'results', 'history', 'settings', 'system'];
  for (const screen of screens) {
    const prefix = `${tag} ${screen}: `;
    checks.push(
      prefix + 'one freshness status, no old strip or footer age',
      prefix + 'Details opens without navigation or movement',
      prefix + 'broker still explains itself on focus in Details',
      prefix + 'halt still explains itself on focus in Details',
      prefix + 'datafrom still explains itself on focus in Details',
      prefix + 'heartbeat still explains itself on focus in Details',
      prefix + 'Escape returns focus to the status button',
    );
  }
  const add = (...descriptions) => checks.push(...descriptions.map(text => `${tag}: ${text}`));
  add('age tick causes no status announcement or layout shift', 'halt snapshot accepted', 'halt announced once');
  for (const screen of screens) {
    checks.push(`${tag} ${screen}: emergency stop and action visible without opening Details, on one reserved line`);
  }
  add(
    'halt repeats on no navigation announcement', 'tone change moves nothing',
    'recovery accepted', 'recovery announced once',
    'six-segment shared Pretty with hidden seconds and no decorative v/tail',
    'exact canonical coordinate and human UTC in tooltip and accessible name', about,
    phone ? 'touch reveals and copies exact canonical .0.0 with English feedback'
      : 'keyboard reveals and copies exact canonical .0.0 with English feedback',
    'reduced motion has no reveal transition',
    phone ? 'touch returns to rest after confirmation' : 'hover uses the shared one-second ease transition',
    'SemVer displays the complete canonical coordinate', 'reduced display reuses shared canonical copy',
  );
  if (phone) {
    add('phone spaces before middle dots do not break', 'separator across inline markup also has a nonbreaking space');
  } else {
    add(
      'compact kept count',
      'strings stay on one line with accessible complete text and no extra tab stop',
      'clipped Saved text leaves keyboard focus on its field control',
      'accessibility tree exposes the complete Saved description on the input',
      'Saved text describes only the primary input or named wake-window group',
      'accessibility tree gives the wake-window group the complete Saved description',
      'discarding clears Saved descriptions from primary controls and groups',
    );
  }
  add('no horizontal overflow', 'no service worker');
  return checks;
}

const screenshots = tags => tags.flatMap(tag => {
  const sections = tag.startsWith('390-') ? ['phone-separators'] : ['saved-desks', 'saved-amy'];
  return ['version', 'version-revealed', 'version-semver', ...sections].map(s => `${tag}-${s}.png`);
});
const names = views => views.map(({ viewport, theme }) => `${viewport.name}-${theme}`);
const record = tags => ({ checks: tags.flatMap(viewChecks), shots: screenshots(tags), errors: [] });
const report = views => record(names(views));
const allChecks = [...tags.flatMap(viewChecks), 'no browser errors'];
const desktopBatch = [tags.slice(0, 2), 0];
const assignments = {
  2: [[tags, 0]],
  4: [desktopBatch, [tags.slice(2), 2]],
  6: [desktopBatch, [['390-light'], 2], [['390-dark'], 3]],
};

function replay(cpus, change) {
  const batches = Object.fromEntries(assignments[cpus].map(([assigned, offset]) => [offset, record(assigned)]));
  change(batches);
  return runP6Viewports((views, offset) => batches[offset], cpus);
}

test('P6 accepts exactly one worker message and waits for exit even after a protocol failure', async () => {
  const script = readFileSync(new URL('../scripts/browser-p6.mjs', import.meta.url), 'utf8');
  const source = script.slice(script.indexOf('function dispatchBatch('), script.indexOf('if (parentPort)'));
  let child;
  const dispatch = runInNewContext(`${source.replace('import.meta.url', 'url')} dispatchBatch`, {
    URL, url: import.meta.url,
    Worker: class extends EventEmitter {
      constructor(url, { workerData }) {
        super();
        assert.equal(workerData.offset, 3);
        child = this;
      }
    },
  });
  const result = record(['390-dark']);
  for (const event of ['success', 'duplicate', 'messageerror', 'error', 'missing', 'exit failure']) {
    let finished = false;
    const pending = dispatch([], 3).finally(() => { finished = true; });
    const failure = new Error(event);
    if (event !== 'missing') child.emit('message', result);
    if (event === 'duplicate') child.emit('message', result);
    if (event === 'messageerror' || event === 'error') child.emit(event, failure);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(finished, false);
    child.emit('exit', event === 'exit failure' ? 1 : 0);
    if (event === 'success') assert.equal(await pending, result);
    else if (event === 'duplicate') await assert.rejects(pending, /batch at 3 sent duplicate reports/);
    else if (event === 'missing' || event === 'exit failure') await assert.rejects(pending, /batch at 3 exited .* without a complete report/);
    else await assert.rejects(pending, error => error === failure);
  }
});

test('P6 reserves two CPUs per browser and splits only the phone themes at six CPUs', async () => {
  assert.deepEqual(tags.map(tag => [viewChecks(tag).length, screenshots([tag]).length]), [[64, 5], [64, 5], [59, 4], [59, 4]]);
  assert.equal(allChecks.length, 247);
  assert.equal(new Set(allChecks).size, 247);
  const plans = [
    [[1, 2, 3], assignments[2]],
    [[4, 5], assignments[4]],
    [[6, 8, 64], assignments[6]],
  ];
  for (const [tier, expected] of plans) for (const cpus of tier) {
    const calls = [];
    const result = await runP6Viewports((views, offset) => {
      calls.push([names(views), offset]);
      return report(views);
    }, cpus);
    assert.deepEqual(calls, expected, `cpus=${cpus}`);
    assert.deepEqual(result, {
      browsers: calls.length,
      checks: allChecks,
      shots: screenshots(tags),
    });
  }
});

test('P6 rejects every single omission and equal-count duplicate in each browser plan', async () => {
  for (const cpus of [2, 4, 6]) for (const [assigned, offset] of assignments[cpus]) {
    const valid = record(assigned);
    for (const field of ['checks', 'shots']) for (const i of valid[field].keys()) {
      const location = `${cpus} CPUs, offset ${offset}, ${field}[${i}]`;
      await assert.rejects(replay(cpus, batches => {
        batches[offset][field].splice(i, 1);
      }), /missing P6/, location);
      await assert.rejects(replay(cpus, batches => {
        const entries = batches[offset][field];
        entries[i] = entries[i === 0 ? 1 : 0];
      }), /missing P6 checks|duplicate P6 screenshot/, location);
    }
  }
});

test('P6 rejects tags alone, foreign checks, wrong branches and surplus evidence', async () => {
  const phone = record(['390-dark']);
  const changes = [
    batch => { batch.checks[0] = '1440-light'; },
    batch => { batch.checks[0] = '1440-light desk: invented'; },
    batch => { batch.checks[0] = batch.checks[0].replace('1440-light', '1024-light'); },
    batch => { batch.checks[0] += ' extra'; },
    batch => { batch.checks = batch.checks.map(name => name.replace('keyboard reveals', 'touch reveals')); },
    batch => { batch.checks.push(phone.checks[0]); },
    batch => { batch.checks.push('390-darker: no service worker'); },
    batch => { batch.checks.push('no browser errors'); },
    batch => { batch.shots.push('1440-light-extra.png'); },
    batch => { batch.shots[0] = '1440-light-version.png.bak'; },
    batch => { batch.shots[4] = '1440-light-phone-separators.png'; },
  ];
  for (const cpus of [2, 4, 6]) {
    await assert.rejects(runP6Viewports(views => ({ ...report(views), checks: names(views) }), cpus), /missing P6 checks/);
    for (const change of changes) await assert.rejects(replay(cpus, batches => change(batches[0])), /P6/);
  }
});

test('P6 rejects swapped checks and captures within a view and between views in one batch', async () => {
  for (const cpus of [2, 4, 6]) for (const [assigned, offset] of assignments[cpus]) {
    const first = record([assigned[0]]);
    for (const field of ['checks', 'shots']) {
      for (const i of assigned.length > 1 ? [1, first[field].length] : [1]) {
        await assert.rejects(replay(cpus, batches => {
          const entries = batches[offset][field];
          [entries[0], entries[i]] = [entries[i], entries[0]];
        }), /missing P6/);
      }
    }
  }
});

test('P6 checks each owner even if the combined evidence would be identical', async () => {
  for (const [cpus, first, second] of [[4, 0, 2], [6, 0, 2], [6, 2, 3]]) {
    for (const field of ['checks', 'shots']) {
      await assert.rejects(replay(cpus, batches => {
        batches[first][field].push(batches[second][field].shift());
      }), /P6/);
      await assert.rejects(replay(cpus, batches => {
        const a = batches[first][field], b = batches[second][field];
        [a[0], b[0]] = [b[0], a[0]];
      }), /missing P6/);
    }
    await assert.rejects(replay(cpus, batches => {
      [batches[first], batches[second]] = [batches[second], batches[first]];
    }), /missing P6/);
  }
});

test('P6 preserves the full About report across sequence bumps and rejects lookalikes', async () => {
  const next = about.replace('20, deployed sequences ', '21, deployed sequences 20, ');
  const advance = name => name.replace(about, next);
  const result = await replay(6, batches => {
    for (const batch of Object.values(batches)) batch.checks = batch.checks.map(advance);
  });
  assert.deepEqual(result.checks, allChecks.map(advance));
  for (const fake of ['About shows sequence 20', about + ' extra', about.replace('18', 'invented'),
    about.replace('without aborted publications', 'with aborted publications')]) {
    await assert.rejects(replay(6, batches => {
      batches[3].checks = batches[3].checks.map(name => name.replace(about, fake));
    }), /missing P6 checks for 390-dark/);
  }
});

test('P6 overlaps both phone confirmations and preserves report order when dark finishes first', async () => {
  const started = [], light = Promise.withResolvers();
  const result = runP6Viewports(async (views, offset) => {
    started.push(offset);
    if (offset === 2) await light.promise;
    return report(views);
  }, 6);
  assert.deepEqual(started, [0, 2, 3]);
  light.resolve();
  assert.deepEqual(await result, {
    browsers: 3, checks: allChecks, shots: screenshots(tags),
  });
});

test('P6 overlaps the browsers but writes the desktop report first even when the phone finishes first', async () => {
  const started = [], desktop = Promise.withResolvers();
  const result = runP6Viewports((views, offset) => {
    started.push(offset);
    return offset ? report(views) : desktop.promise.then(() => report(views));
  }, 4);
  assert.deepEqual(started, [0, 2]);
  desktop.resolve();
  assert.deepEqual((await result).checks, allChecks);
  assert.deepEqual((await result).shots, screenshots(tags));
});

test('P6 waits for sibling teardown and preserves the original failures in plan order', async () => {
  const desktop = new Error('desktop failed'), phone = new Error('phone failed');
  let closed = false;
  await assert.rejects(runP6Viewports(async (views, offset) => {
    if (!offset) throw desktop;
    await new Promise(resolve => setImmediate(resolve));
    closed = true;
    return report(views);
  }, 4), error => error === desktop);
  assert.ok(closed);
  await assert.rejects(runP6Viewports((views, offset) => {
    throw offset ? phone : desktop;
  }, 4), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [desktop, phone]);
    return true;
  });
});

test('P6 waits for both phone browsers on failure and keeps their errors in theme order', async () => {
  const light = new Error('light'), dark = new Error('dark');
  await assert.rejects(runP6Viewports(async (views, offset) => {
    if (offset === 3) throw dark;
    if (offset === 2) {
      await new Promise(resolve => setImmediate(resolve));
      throw light;
    }
    return report(views);
  }, 6), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [light, dark]);
    return true;
  });
});

test('P6 waits for both siblings on an incomplete report and preserves worker failures', async () => {
  const failure = new Error('phone worker failed');
  for (const fails of [false, true]) {
    const closed = [];
    await assert.rejects(runP6Viewports(async (views, offset) => {
      const result = report(views);
      if (!offset) result.checks.pop();
      else {
        await new Promise(resolve => setImmediate(resolve));
        closed.push(offset);
        if (fails && offset === 2) throw failure;
      }
      return result;
    }, 6), fails ? error => error === failure : /missing P6 checks for 1440-dark/);
    assert.deepEqual(closed, [2, 3]);
  }
});

test('P6 rejects browser errors from any page and duplicate screenshot names', async () => {
  for (const [cpus, failed] of [[2, 0], [4, 0], [4, 2], [6, 0], [6, 2], [6, 3]]) {
    await assert.rejects(runP6Viewports((views, offset) => ({
      ...report(views), errors: offset === failed ? ['page error'] : [],
    }), cpus), error => error.message.includes('no browser errors') &&
      error.message.includes(tags[failed]) && error.message.includes('page error'));
  }
  await assert.rejects(runP6Viewports(views => ({
    ...report(views), shots: ['same.png'],
  }), 4), /duplicate P6 screenshot/);
});

test('P6 diagnostics identify the offset without echoing report values', async () => {
  const detail = 'untrusted-report-value'.repeat(100);
  for (const field of ['checks', 'shots', 'errors']) {
    for (const value of [undefined, null, detail, [' '], [detail], [{ detail }]]) {
      await assert.rejects(replay(6, batches => { batches[3][field] = value; }), error => {
        assert.match(error.message, /P6 .*offset 3/);
        assert.doesNotMatch(error.message, /untrusted-report-value/);
        assert.ok(error.message.length < 150);
        return true;
      });
    }
  }
});

test('P6 refresh awaits the state render and both frames in a single browser call', async () => {
  const events = [];
  await refreshP6Status({ evaluate(source) {
    events.push('evaluate');
    return runInNewContext(source, {
      window: { __joedesk: { async refresh(kind) { await Promise.resolve(); events.push(kind); } } },
      requestAnimationFrame(fn) { events.push('frame'); fn(); },
      setTimeout(fn) { fn(); },
    });
  } });
  assert.deepEqual(events, ['evaluate', 'state', 'frame', 'frame']);
});

test('P6 waits for the real touch feedback mutation without polling and always disconnects', async () => {
  for (const outcome of ['already clear', 'delayed', 'stuck', 'removed', 'replaced', 'observe failed']) {
    const version = { dataset: outcome === 'already clear' ? {} : { copyState: 'copied' } };
    const root = {}, observed = [];
    let current = version;
    let reads = 0, frames = 0, notify, expire, disconnected = 0, cancelled = false;
    const page = { evaluate(source) {
      reads++;
      return runInNewContext(source, {
        document: { documentElement: root, getElementById(id) { assert.equal(id, 'appVersion'); return current; } },
        MutationObserver: class {
          constructor(callback) { notify = callback; }
          observe(target, options) {
            observed.push(target);
            if (target === root) {
              assert.deepEqual(structuredClone(options), { childList: true, subtree: true });
              if (outcome === 'observe failed') throw new Error('observe failed');
            } else {
              assert.equal(target, version);
              assert.deepEqual(structuredClone(options), { attributes: true, attributeFilter: ['data-copy-state'] });
            }
          }
          disconnect() { disconnected++; }
        },
        requestAnimationFrame(fn) { frames++; fn(); },
        setTimeout(fn, ms) {
          if (ms === 30) return fn();
          assert.equal(ms, 2150);
          expire = fn;
          return 123;
        },
        clearTimeout(id) { assert.equal(id, 123); cancelled = true; },
      });
    } };
    const pending = waitForTouchConfirmation(page, { mobile: true });
    if (outcome !== 'already clear') assert.deepEqual(observed, [version, root]);
    if (outcome === 'observe failed') {
      await assert.rejects(pending, /observe failed/);
      assert.deepEqual([reads, disconnected, frames, expire, cancelled], [1, 1, 0, undefined, false]);
      continue;
    }
    if (outcome === 'removed' || outcome === 'replaced') {
      current = outcome === 'removed' ? null : { dataset: {} };
      notify();
      await assert.rejects(pending, /Missing or replaced #appVersion/);
      assert.deepEqual([reads, disconnected, frames, cancelled], [1, 1, 0, true]);
      continue;
    }
    if (outcome === 'stuck') {
      expire();
      await assert.rejects(pending, /timed out waiting/);
      assert.deepEqual([reads, disconnected, frames], [1, 1, 0]);
      assert.ok(cancelled);
      continue;
    }
    if (outcome === 'delayed') {
      notify();
      assert.equal(disconnected, 0);
      assert.equal(frames, 0);
      delete version.dataset.copyState;
      notify();
      assert.ok(cancelled);
      assert.equal(disconnected, 1);
    } else assert.equal(notify, undefined);
    await pending;
    assert.deepEqual([reads, frames], [1, 2]);
  }
});

test('P6 rejects a missing version even when no confirmation is outstanding', async () => {
  const page = { evaluate: source => runInNewContext(source, { document: { getElementById: () => null } }) };
  await assert.rejects(waitForTouchConfirmation(page, { mobile: true }), /Missing #appVersion/);
});

test('P6 rejects missing and malformed worker reports at their assigned offset', async () => {
  for (const bad of [null, { checks: '390-dark' }, { shots: [null] }, { checks: ['390-dark', 42] }, { checks: ['390-dark', , '390-dark: valid'] }]) {
    await assert.rejects(runP6Viewports((views, offset) => {
      const result = report(views);
      if (offset !== 3) return result;
      return bad && { ...result, ...bad };
    }, 6), /invalid P6 (checks|shots) at offset 3/);
  }
});

test('P6 requires all 18 captures by name and rejects misleading check prefixes', async () => {
  assert.equal(screenshots(tags).length, 18);
  for (const missing of screenshots(tags)) {
    await assert.rejects(runP6Viewports(views => {
      const result = report(views);
      result.shots = result.shots.filter(file => file !== missing);
      return result;
    }, 6), error => error.message.includes('missing P6 screenshots') && error.message.includes(missing));
  }
  await assert.rejects(runP6Viewports(views => {
    const result = report(views);
    result.checks = result.checks.map(name => name.replace('390-dark', '390-darker'));
    return result;
  }, 4), /missing P6 checks for 390-dark/);
});

test('P6 refuses a clean worker exit missing checks or screenshots for one assigned theme', async () => {
  for (const cpus of [2, 4, 6]) for (const field of ['checks', 'shots']) {
    await assert.rejects(runP6Viewports(views => {
      const result = report(views);
      result[field] = result[field].filter(name => !name.startsWith('390-dark'));
      return result;
    }, cpus), /missing P6 .* for 390-dark/);
  }
});
