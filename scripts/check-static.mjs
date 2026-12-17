// Share one Node startup for the checkout-only checks. Await each entry
// point to keep the original output order and stop at the first failure.
await import('./check-package.mjs');
await import('./check-joe-ui.mjs');
await import('./check-fleet-config.mjs');
await import('./check-position-contract.mjs');
