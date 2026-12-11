const browserRoot = new URL('../public/joe/', import.meta.url).href;
const browserContract = new URL('../public/joe/contracts/index.mjs', import.meta.url).href;
const nodeContract = new URL('../contracts/index.mjs', import.meta.url).href;

// The server maps the browser's /joe/contracts/index.mjs URL to the repository
// contracts package. Mirror only that entry point when plain Node loads UI
// modules in tests; imports inside the real package then resolve normally.
export function resolve(specifier, context, nextResolve) {
  if (context.parentURL?.startsWith(browserRoot)) {
    const requested = new URL(specifier, context.parentURL).href;
    if (requested === browserContract) return nextResolve(nodeContract, context);
  }
  return nextResolve(specifier, context);
}
