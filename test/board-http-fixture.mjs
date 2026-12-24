import { once } from 'node:events';
import { createJoeServer } from '../server.mjs';
import { scratch, discard } from '../scripts/browser/scratch.mjs';

// A restart can leave two listeners backed by the same private store.
// Register cleanup before setup can fail, and drain both before discarding it.
export function boardHttpFixture(t, prefix) {
  const dataDir = scratch(prefix);
  const servers = [];
  t.after(async () => {
    try {
      const errors = await Promise.all(servers.map(server => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      })));
      for (const error of errors) if (error) throw error;
    } finally {
      await discard(dataDir, 'board HTTP fixture');
    }
  });
  async function listen(options = {}) {
    const server = createJoeServer({ ...options, dataDir, inboxToken: 'synthetic-board-test-inbox' });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    servers.push(server);
    return { server, origin: `http://127.0.0.1:${server.address().port}` };
  }
  return { dataDir, listen };
}
