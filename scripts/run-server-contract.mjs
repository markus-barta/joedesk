#!/usr/bin/env node
/**
 * Run server-contract tests inside a disposable Docker container or Linux
 * user/mount/network namespace when needed.
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, readdirSync, mkdtempSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const DATA_DIR = "/var/lib/joe-board";
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const token = "joedesk-isolated-contract-fixture";
const testImage = JSON.parse(readFileSync(resolve(repoRoot, 'release/preparation.json'))).runtime.test_image;

function isDisposableJoeBoardEnv() {
  if (process.platform !== "linux") return false;
  try {
    const mountinfo = readFileSync("/proc/self/mountinfo", "utf8");
    let tmpfsMount = false;
    for (const line of mountinfo.split("\n")) {
      if (!line) continue;
      const split = line.split(" - ");
      if (split.length < 2) continue;
      const left = split[0].split(" ");
      const mountPoint = left[4];
      const fsType = split[1].split(" ")[0];
      if (mountPoint === DATA_DIR && fsType === "tmpfs") tmpfsMount = true;
    }
    if (!tmpfsMount) return false;
    return readdirSync(DATA_DIR).length === 0;
  } catch {
    return false;
  }
}

function run(command, args, env = process.env) {
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd: repoRoot, stdio: "inherit", env });
    child.once("error", error => resolve({ error }));
    child.once("close", status => resolve({ status }));
  });
}

const testArgs = filters => ["--test", "--test-concurrency=2", ...filters, "test/server-contract.mjs"];
const fixtureEnv = { ...process.env, JOE_INBOX_TOKEN: token };

async function runIsolated(filters) {
  const args = testArgs(filters);
  // The factory injects every storage path and fixture credential. Each
  // native process must receive its own private, empty root.
  if (process.platform === "darwin") {
    const root = mkdtempSync(resolve(tmpdir(), "joedesk-contract-"));
    try {
      const native = await run(process.execPath, args, { ...process.env, JOED_TEST_ROOT: root });
      return native.status ?? 1;
    } finally {
      const cleanup = spawnSync("/usr/bin/trash", [root], { stdio: "inherit" });
      if (cleanup.status !== 0) console.error("Test scratch retained: trash cleanup failed");
    }
  }

  const result = await run("docker", [
    "run", "--rm", "--network", "none",
    "--tmpfs", DATA_DIR,
    "-e", `JOE_INBOX_TOKEN=${token}`,
    "-v", `${repoRoot}:/repo:ro`,
    "-w", "/repo",
    testImage, "node", ...args,
  ]);
  if (!result.error) return result.status ?? 1;

  const isolated = await run("unshare", [
    "--user", "--map-root-user", "--mount", "--net", "--fork",
    "sh", "-c",
    'set -eu; mount -t tmpfs tmpfs /var/lib; mkdir -p /var/lib/joe-board; mount -t tmpfs tmpfs /var/lib/joe-board; ip link set lo up; exec node "$@"',
    "server-contract", ...args,
  ], fixtureEnv);
  if (!isolated.error) return isolated.status ?? 1;
  console.error(`docker run failed: ${result.error.message}`);
  console.error(`unshare failed: ${isolated.error.message}`);
  console.error(
    "Run manually with Docker:\n" +
    `  docker run --rm --network none --tmpfs /var/lib/joe-board ` +
    `-e JOE_INBOX_TOKEN='${token}' -v "$PWD:/repo:ro" -w /repo ${testImage} ` +
    "node --test --test-concurrency=2 test/server-contract.mjs",
  );
  return 1;
}

if (isDisposableJoeBoardEnv()) {
  // A caller-provided tmpfs is a single fixture. Never share it between tests.
  const result = await run("node", testArgs([]), fixtureEnv);
  process.exitCode = result.status ?? 1;
} else {
  // File concurrency cannot overlap the 16-day replay with the other cases
  // in this file. Complementary filters keep new and renamed tests covered.
  const replay = "^P2 history cadence:";
  const groups = availableParallelism() > 1
    ? [[`--test-name-pattern=${replay}`], [`--test-skip-pattern=${replay}`]]
    : [[]];
  const statuses = await Promise.all(groups.map(runIsolated));
  process.exitCode = statuses.find(status => status !== 0) ?? 0;
}
