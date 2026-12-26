#!/usr/bin/env node
/**
 * Run server-contract tests inside a disposable Docker container or Linux
 * user/mount/network namespace when needed.
 */
import { spawn, spawnSync } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import { readFileSync, readdirSync, mkdtempSync, lstatSync, realpathSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const DATA_DIR = "/var/lib/joe-board";
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const token = "joedesk-isolated-contract-fixture";

// A new listener may get the same port before fetch has noticed the old
// connection closing. Drain only the loopback clients of this fixture, so
// the next POST cannot end up on a stale pooled socket.
export async function listenFixture(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const sockets = new Set();
  const connected = channel("undici:client:connected");
  const track = ({ socket }) => {
    if (socket.remoteAddress !== "127.0.0.1" || socket.remotePort !== port) return;
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  };
  connected.subscribe(track);
  async function stop() {
    connected.unsubscribe(track);
    const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    // Undici may report the peer shutdown as a socket error before close.
    const peers = Array.from(sockets, socket => new Promise(resolve => {
      socket.once("close", resolve);
      socket.destroy();
    }));
    await Promise.all([closed, ...peers]);
  }
  let closing;
  return { base: `http://127.0.0.1:${port}`, close: () => closing ??= stop() };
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
let interrupted = 0, escalation;
function stopChildren(signal) {
  for (const child of children) {
    try {
      if (grouped) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (error) {
      if (error.code !== "ESRCH") console.error(`server-contract: stopping child failed (${error.code})`);
    }
  }
}
function interrupt(status) {
  interrupted ||= status;
  stopChildren("SIGTERM");
  escalation ??= setTimeout(() => stopChildren("SIGKILL"), 5000).unref();
}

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

async function runIsolated(filters, testImage) {
  const args = testArgs(filters);
  // The factory injects every storage path and fixture credential. Each
  // native process must receive its own private, empty root.
  if (process.platform === "darwin") {
    const root = mkdtempSync(resolve(tmpdir(), "joedesk-contract-"));
    const owned = lstatSync(root, { bigint: true });
    try {
      return await runNative(args, { ...fixtureEnv, JOED_TEST_ROOT: root });
    } finally {
      const current = lstatSync(root, { bigint: true });
      if (!current.isDirectory() || current.dev !== owned.dev || current.ino !== owned.ino) {
        throw new Error("server-contract: scratch directory changed before cleanup");
      }
      const cleanup = spawnSync("/usr/bin/trash", [root], { stdio: "inherit" });
      if (cleanup.status !== 0) throw new Error(`server-contract: trash failed (${cleanup.error?.code ?? cleanup.signal ?? cleanup.status}), retained ${root}`);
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

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const testImage = JSON.parse(readFileSync(resolve(repoRoot, 'release/preparation.json')))?.runtime?.test_image;
  if (typeof testImage !== "string" || !/^node:[\w.-]+@sha256:[a-f0-9]{64}$/.test(testImage)) {
    throw new Error("release/preparation.json: immutable runtime.test_image required");
  }

  process.on("SIGINT", () => interrupt(130));
  process.on("SIGTERM", () => interrupt(143));
  if (isDisposableJoeBoardEnv()) {
    // A caller-provided tmpfs is a single fixture. Never share it between tests.
    process.exitCode = await runNative(testArgs([]), fixtureEnv);
  } else {
    // Keep the 8 MiB and 32 MiB fixtures sequential to bound peak memory.
    // Their combined time is close to the replay plus all other cases.
    // Complementary filters keep new and renamed tests covered.
    const limits = "^(?:P2 hard cap:|JOED-27 results: exact 8 MiB )";
    const groups = availableParallelism() > 1
      ? [[`--test-name-pattern=${limits}`], [`--test-skip-pattern=${limits}`]]
      : [[]];
    const statuses = await Promise.all(groups.map(async filters => {
      const label = filters[0] ?? "all cases";
      try {
        const status = await runIsolated(filters, testImage);
        if (status && !interrupted) console.error(`server-contract: ${label} exited ${status}`);
        return status;
      } catch (error) {
        console.error(`server-contract: ${label} failed`, error);
        return 1;
      }
    }));
    process.exitCode = statuses.find(status => status !== 0) ?? 0;
  }
  clearTimeout(escalation);
  if (interrupted) process.exitCode = interrupted;
}
