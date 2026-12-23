// Share one Node startup, preserve output order and stop at the first failure.
for (const check of ['check-package', 'check-joe-ui', 'check-fleet-config', 'check-position-contract']) {
  try { await import(`./${check}.mjs`); }
  catch (error) {
    console.error(`${check}: ${error.message}`);
    process.exitCode = 1;
  }
  if (process.exitCode) break;
}
