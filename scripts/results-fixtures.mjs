import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertAlreadyAnonymous, readResults, ResultsFixtureError } from './anonymize-results.mjs';

function* validatedFixtures(directory = fileURLToPath(new URL('../fixtures/results/real/', import.meta.url))) {
  const files = readdirSync(directory, { withFileTypes: true }).filter(f => f.name !== 'README.md');
  files.sort((a, b) => a.name.localeCompare(b.name));
  for (const [i, file] of files.entries()) {
    if (!file.isFile() || !file.name.endsWith('.json')) throw new ResultsFixtureError('real fixture must be a regular JSON file at $');
    const payload = readResults(join(directory, file.name));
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
