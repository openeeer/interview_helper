#!/usr/bin/env node

/** Cross-platform Next.js + Electron development launcher.
 *
 * Avoids POSIX-only `PORT=... command` syntax, which Windows cmd.exe treats
 * as an executable name. The children receive environment variables through
 * spawn(), so this works unchanged on Windows, macOS, and Linux.
 */

const { spawn, spawnSync } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const isDebug = process.argv.includes("--debug");
const bunExecutable = process.platform === "win32" ? "bun.exe" : "bun";
const electronExecutable = require("electron");

let nextProcess = null;
let electronProcess = null;
let shuttingDown = false;

function stopChildren(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const child of [electronProcess, nextProcess]) {
    if (!child?.pid) continue;
    if (process.platform === "win32") {
      // Bun and Electron both create child processes. Killing only their
      // immediate PID leaves Next's node.exe listening on port 3000.
      spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  }
  process.exitCode = exitCode;
}

async function waitForNext(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (nextProcess?.exitCode !== null) {
      throw new Error(`Next.js exited with code ${nextProcess?.exitCode}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    // Match Next.js, which binds to the IPv6 unspecified address (`::`) on
    // Windows. Checking only 127.0.0.1 misses an existing IPv6 listener.
    server.listen(port);
  });
}

async function pickDevPort() {
  for (const candidate of [3000, 3001]) {
    if (await isPortAvailable(candidate)) return String(candidate);
  }
  throw new Error("Ports 3000 and 3001 are both in use");
}

async function main() {
  const port = await pickDevPort();
  console.log(`Starting development server on http://localhost:${port}`);
  nextProcess = spawn(bunExecutable, ["run", "dev"], {
    cwd: projectRoot,
    env: { ...process.env, PORT: port },
    stdio: "inherit",
  });
  nextProcess.on("error", (error) => {
    console.error("Failed to start Next.js:", error.message);
    stopChildren(1);
  });

  await waitForNext(`http://localhost:${port}`);

  electronProcess = spawn(electronExecutable, [projectRoot], {
    cwd: projectRoot,
    env: {
      ...process.env,
      DEV_PORT: port,
      ...(isDebug ? { ELECTRON_DEBUG: "true" } : {}),
    },
    stdio: "inherit",
  });
  electronProcess.on("error", (error) => {
    console.error("Failed to start Electron:", error.message);
    stopChildren(1);
  });
  electronProcess.on("exit", (code) => stopChildren(code ?? 0));
  nextProcess.on("exit", (code) => stopChildren(code ?? 0));
}

process.on("SIGINT", () => stopChildren(0));
process.on("SIGTERM", () => stopChildren(0));

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  stopChildren(1);
});
