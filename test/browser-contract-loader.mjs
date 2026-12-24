const browserRoot = new URL('../public/joe/', import.meta.url).href;
const browserContract = new URL('../public/joe/contracts/index.mjs', import.meta.url).href;
const nodeContract = new URL('../contracts/index.mjs', import.meta.url).href;

// The server maps the browser's /joe/contracts/index.mjs URL to the repository
// contracts package. Mirror only that entry point when plain Node loads UI
// modules in tests; imports inside the real package then resolve normally.
export function resolve(specifier, context, nextResolve) {
  // URL resolution would also interpret a bare package name as a relative
  // path. Leave those and unrelated imports to Node without parsing a URL.
  if (context.parentURL?.startsWith(browserRoot) && specifier.endsWith('index.mjs') &&
      /^(?:\.{1,2}\/|\/|file:)/.test(specifier)) {
    const requested = new URL(specifier, context.parentURL).href;
    if (requested === browserContract) return nextResolve(nodeContract, context);
  }
  return nextResolve(specifier, context);
}
