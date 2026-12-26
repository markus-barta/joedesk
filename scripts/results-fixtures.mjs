import { isUtf8 } from 'node:buffer';
import { readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertAlreadyAnonymous, readResults, ResultsFixtureError } from './anonymize-results.mjs';

function* validatedFixtures(directory = fileURLToPath(new URL('../fixtures/results/real/', import.meta.url))) {
  let entries;
  try {
    if (directory instanceof URL) directory = fileURLToPath(directory);
    if (realpathSync.native(directory) !== resolve(directory)) throw new Error();
    entries = readdirSync(directory, { withFileTypes: true, encoding: 'buffer' });
  } catch {
    throw new ResultsFixtureError('real fixture directory read failed at $');
  }
  const files = [];
  for (const file of entries) {
    // A lossy filename decode can turn two different files into one path,
    // validating the replacement-character file twice and skipping the other.
    const name = file.isFile() && isUtf8(file.name) ? file.name.toString() : '';
    if (name === 'README.md') continue;
    if (!name.endsWith('.json')) throw new ResultsFixtureError('real fixture must be a regular JSON file at $');
    files.push(name);
  }
  // Keep the label-to-payload mapping identical across host locales.
  for (const [i, file] of files.sort().entries()) {
    const payload = readResults(join(directory, file));
    assertAlreadyAnonymous(payload);
    // Labels never expose a file name supplied with producer data.
    yield { name: `real-${i + 1}`, payload, now: payload.receivedAt ?? payload.generatedAt };
  }
}

export function realResultsFixtures(directory) {
  return [...validatedFixtures(directory)];
}

// The gate index needs every validation but only the anonymous labels.
// Release one payload before reading the next, even for large producer drops.
export function realResultsFixtureNames(directory) {
  return Array.from(validatedFixtures(directory), fixture => fixture.name);
}
