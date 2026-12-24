#!/usr/bin/env node
/**
 * Run server-contract tests inside a disposable Docker container or Linux
 * user/mount/network namespace when needed.
 */
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync, readdirSync, mkdtempSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const DATA_DIR = "/var/lib/joe-board";
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const token = "joedesk-isolated-contract-fixture";
const testImage = JSON.parse(readFileSync(resolve(repoRoot, 'release/preparation.json')))?.runtime?.test_image;
if (typeof testImage !== "string" || !/^node:[\w.-]+@sha256:[a-f0-9]{64}$/.test(testImage)) {
  throw new Error("release/preparation.json: immutable runtime.test_image required");
}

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

// A signal sent just to this runner must reach both fixtures, including
// node --test's file process behind unshare. Wait for close so native
// scratch cleanup still runs. Never signal the caller's process group.
const children = new Set();
const grouped = process.platform !== "win32";
let interrupted = 0;
function interrupt(status) {
  interrupted ||= status;
  for (const child of children) {
    try {
      if (grouped) process.kill(-child.pid, "SIGTERM");
      else child.kill();
    } catch (error) {
      if (error.code !== "ESRCH") console.error(`server-contract: stopping child failed (${error.code})`);
    }
  }
}
process.on("SIGINT", () => interrupt(130));
process.on("SIGTERM", () => interrupt(143));

async function run(command, args, env = process.env) {
  if (interrupted) return { status: interrupted };
  const child = spawn(command, args, { cwd: repoRoot, stdio: "inherit", env, detached: grouped });
  if (child.pid) children.add(child);
  try {
    const [status, signal] = await once(child, "close");
    if (signal && !interrupted) console.error(`server-contract: ${command} terminated by ${signal}`);
    return { status };
  } catch (error) {
    return { error };
  } finally {
    children.delete(child);
  }
}

const testArgs = filters => ["--test", "--test-concurrency=2", ...filters, "test/server-contract.mjs"];
const fixtureEnv = { ...process.env, JOE_INBOX_TOKEN: token };
delete fixtureEnv.JOED_TEST_ROOT;
// This is a new test runner, even when invoked by another Node test.
delete fixtureEnv.NODE_TEST_CONTEXT;

async function runNative(args, env) {
  const result = await run(process.execPath, args, env);
  if (result.error) console.error(`server-contract: node failed to start (${result.error.code})`);
  return result.status ?? 1;
}

async function runIsolated(filters) {
  const args = testArgs(filters);
  // The factory injects every storage path and fixture credential. Each
  // native process must receive its own private, empty root.
  if (process.platform === "darwin") {
    const root = mkdtempSync(resolve(tmpdir(), "joedesk-contract-"));
    try {
      return await runNative(args, { ...fixtureEnv, JOED_TEST_ROOT: root });
    } finally {
      const cleanup = spawnSync("/usr/bin/trash", [root], { stdio: "inherit" });
      if (cleanup.status !== 0) console.error("Test scratch retained: trash cleanup failed");
    }
  }

  const result = await run("docker", [
    "run", "--rm", "--init", "--network", "none",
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
    'set -eu; mount -t tmpfs tmpfs /var/lib; mkdir -p /var/lib/joe-board; mount -t tmpfs tmpfs /var/lib/joe-board; ip link set lo up; exec "$@"',
    "server-contract", process.execPath, ...args,
  ], fixtureEnv);
  if (!isolated.error) {
    if (isolated.status !== 0 && !interrupted) console.error(`server-contract: Docker unavailable (${result.error.code}), unshare run failed`);
    return isolated.status ?? 1;
  }
  console.error(`docker run failed: ${result.error.message}`);
  console.error(`unshare failed: ${isolated.error.message}`);
  console.error(
    "Run manually with Docker:\n" +
    `  docker run --rm --init --network none --tmpfs /var/lib/joe-board ` +
    `-e JOE_INBOX_TOKEN='${token}' -v "$PWD:/repo:ro" -w /repo ${testImage} ` +
    "node --test --test-concurrency=2 test/server-contract.mjs",
  );
  return 1;
}

if (isDisposableJoeBoardEnv()) {
  // A caller-provided tmpfs is a single fixture. Never share it between tests.
  process.exitCode = await runNative(testArgs([]), fixtureEnv);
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
if (interrupted) process.exitCode = interrupted;
