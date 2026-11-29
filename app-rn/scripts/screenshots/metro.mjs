// Starts a Metro bundler with EXPO_PUBLIC_SCREENSHOT=1 so the served JS bundle
// seeds the screenshot data. It runs on a DEDICATED port (default 8082) and we
// `adb reverse tcp:8081 tcp:<port>` per device, so the device still talks to
// :8081 while we never disturb any Metro the developer already has on :8081.

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { openSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep } from './devices.mjs';

const APP_RN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function portFree(port) {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

export async function pickPort(start = 8082) {
  for (let p = start; p < start + 20; p++) {
    if (await portFree(p)) return p;
  }
  throw new Error('No free port for the screenshot Metro bundler');
}

async function metroReady(port, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/status`);
      const text = await res.text();
      if (text.includes('packager-status:running')) return true;
    } catch {
      /* not up yet */
    }
    await sleep(1500);
  }
  throw new Error(`Metro did not become ready on port ${port}`);
}

/** Launch Metro; returns { port, stop() }. */
export async function startMetro(port, logFile) {
  console.log(`  starting Metro (EXPO_PUBLIC_SCREENSHOT=1) on port ${port} ...`);
  const out = openSync(logFile, 'a');
  // `-c` clears the Metro transform cache so the EXPO_PUBLIC_SCREENSHOT value from
  // the .env.local that run.mjs writes is picked up (Expo only exposes EXPO_PUBLIC_*
  // vars loaded from .env files, not ambient ones — a cached transform would miss it).
  const child = spawn('npx', ['expo', 'start', '-c', '--port', String(port)], {
    cwd: APP_RN_DIR,
    env: { ...process.env, CI: '1' },
    stdio: ['ignore', out, out],
    detached: true,
  });
  child.unref();
  await metroReady(port);
  console.log('  Metro ready');
  return {
    port,
    stop() {
      try {
        process.kill(-child.pid); // kill the whole process group
      } catch {
        try {
          child.kill('SIGTERM');
        } catch {
          /* already gone */
        }
      }
    },
  };
}
