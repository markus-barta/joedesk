import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import valid from '../fixtures/valid.json' with { type: 'json' };

// Settings selectors only need the response fixtures and a fixed clock.
// Load the server (and its storage dependencies) only for loopback tests.
export const at = (base, seconds) => new Date(Date.parse(base) + seconds * 1000).toISOString();
export const now = valid.data.receivedAt;
const feeds = Object.fromEntries(['data', 'history', 'results', 'fleet-config']
  .map(key => [key, { value: valid[key], reason: null }]));
feeds['fleet-config'].receivedAt = at(now, -3 * 86400);
export const boardFeeds = () => structuredClone(feeds);

// Synchronous store tests get private directories but share one cleanup
// (and one trip to the workstation Trash) per suite.
export function boardStoreFactory(prefix) {
  let root;
  after(() => root && discard(root, 'board unit stores'));
  return () => {
    root ??= scratch(prefix);
    return mkdtempSync(join(root, 'store-'));
  };
}

// A restart can leave two listeners backed by the same private store.
// Register cleanup before setup can fail, and drain both before discarding it.
export function boardHttpFixture(t, prefix) {
  const dataDir = scratch(prefix);
  const starts = [];
  t.after(async () => {
    try {
      // Teardown can race a sibling listener still loading or binding after
      // another setup failed. Wait for every start before taking inventory.
      const started = await Promise.allSettled(starts);
      const servers = started.filter(s => s.status === 'fulfilled').map(s => s.value.server);
      const errors = await Promise.all(servers.map(server => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      })));
      for (const error of errors) if (error) throw error;
    } finally {
      await discard(dataDir, 'board HTTP fixture');
    }
  });
  async function start(options) {
    const { createJoeServer } = await import('../server.mjs');
    const server = createJoeServer({ ...options, dataDir, inboxToken: 'synthetic-board-test-inbox' });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    return { server, origin: `http://127.0.0.1:${server.address().port}` };
  }
  function listen(options = {}) {
    const opening = start(options);
    starts.push(opening);
    return opening;
  }
  return { dataDir, listen };
}
