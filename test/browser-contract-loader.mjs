const browserRoot = new URL('../public/joe/', import.meta.url).href;

// Mirror only the browser contract URLs imported by transport.js.
// Imports inside the repository package resolve normally.
const entries = ['index.mjs', 'read.mjs', 'schema-validator.mjs'].map(name => ({
  name,
  browser: new URL(`contracts/${name}`, browserRoot).href,
  node: new URL(`../contracts/${name}`, import.meta.url).href,
}));

export function resolve(specifier, context, nextResolve) {
  // URL resolution would also interpret a bare package name as a relative
  // path. Leave those and unrelated imports to Node without parsing a URL.
  if (context.parentURL?.startsWith(browserRoot) && specifier.endsWith('.mjs') &&
      /^(?:\.{1,2}\/|\/|file:)/.test(specifier)) {
    const entry = entries.find(({ name }) => specifier.endsWith(name));
    if (entry && new URL(specifier, context.parentURL).href === entry.browser) {
      return nextResolve(entry.node, context);
    }
  }
  return nextResolve(specifier, context);
}
