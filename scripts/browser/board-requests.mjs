// Keep this independent of the dashboard's loaders. The health projections
// also disclose board state, even the root probes that only report hasData.
const boardReads = new Set([
  '/joe/state.json', '/joe/history.json', '/joe/history-continuity.json', '/joe/results.json',
  '/joe/fleet-config.json', '/joe/fleet-config/actions.json', '/joe/board-settings.json',
  '/joe/account-history.json', '/joe/data.json', '/joe/healthz', '/healthz', '/readyz',
]);

// CDP records attempts from the page and its workers before any response.
// Require the navigation itself as evidence that recording was active.
export function checkBoardPrivacy(check, requests, navigation, { gate, app, text }) {
  const copy = /Joe lives at home\./.test(text);
  const document = requests.some(r => !r.worker && r.method === 'GET' && r.url === navigation);
  let reads = 0, invalid = 0;
  for (const { url } of requests) {
    const parsed = URL.parse(url);
    if (!parsed) invalid++;
    else if (boardReads.has(parsed.pathname)) reads++;
  }
  check('privacy', 'non-canonical host shows the privacy stub and reads no data',
    gate && app && copy && document && !reads && !invalid, { gate, app, copy, document, reads, invalid });
}

export function checkBoardRequests(check, requests, { design = false } = {}) {
  const minimum = design ? 101 : 1;
  const nonGet = { page: 0, worker: 0 };
  for (const { method, worker } of requests) {
    if (method !== 'GET') nonGet[worker ? 'worker' : 'page']++;
  }
  check('AC-5', 'the board and its workers sent only GET requests',
    requests.length >= minimum && !nonGet.page && !nonGet.worker,
    { requests: requests.length, minimum, nonGet });
}
