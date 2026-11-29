// Device / emulator helpers built only on the Android SDK command-line tools
// (adb, emulator) — no Appium/Maestro. Elements are located by RN `testID`,
// which Android exposes as `resource-id` in `uiautomator dump`.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const SDK =
  process.env.ANDROID_SDK_ROOT ||
  process.env.ANDROID_HOME ||
  path.join(homedir(), 'Android', 'Sdk');

function tool(rel, fallback) {
  const p = path.join(SDK, rel);
  return existsSync(p) ? p : fallback;
}

export const ADB = tool(path.join('platform-tools', 'adb'), 'adb');
export const EMULATOR = tool(path.join('emulator', 'emulator'), 'emulator');

export const PKG = 'com.victoosesoftware.hungercounter';

// Framing canvas per device (Play Store: each side 320–3840px, long ≤ 2× short).
export const PROFILES = {
  phone: { avd: 'Medium_Phone', canvas: { w: 1200, h: 2400 } },
  tablet: { avd: 'Medium_Tablet', canvas: { w: 1600, h: 2560 } },
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function adb(args, opts = {}) {
  return execFileSync(ADB, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

/** adb addressed at a specific device serial. */
function adbS(serial, args, opts = {}) {
  return adb(['-s', serial, ...args], opts);
}

function runningEmulators() {
  const out = adb(['devices']);
  return out
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('emulator-') && l.endsWith('\tdevice'))
    .map((l) => l.split('\t')[0]);
}

function avdNameOf(serial) {
  try {
    return adbS(serial, ['emu', 'avd', 'name'])
      .split('\n')[0]
      .trim();
  } catch {
    return '';
  }
}

async function waitForBoot(serial, timeoutMs = 180000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (adbS(serial, ['shell', 'getprop', 'sys.boot_completed']).trim() === '1') return;
    } catch {
      /* device not ready yet */
    }
    await sleep(2000);
  }
  throw new Error(`Timed out waiting for ${serial} to boot`);
}

/**
 * Ensure the AVD is running; reuse a matching running emulator if present,
 * otherwise launch it. Returns the device serial.
 */
export async function ensureBooted(avd, { gpu } = {}) {
  for (const serial of runningEmulators()) {
    if (avdNameOf(serial) === avd) {
      console.log(`  reusing running emulator ${serial} (${avd})`);
      await waitForBoot(serial);
      return serial;
    }
  }

  console.log(`  launching emulator ${avd} ...`);
  const before = new Set(runningEmulators());
  const args = ['-avd', avd, '-no-snapshot', '-netdelay', 'none', '-netspeed', 'full'];
  if (gpu) args.push('-gpu', gpu); // e.g. 'swiftshader_indirect' for the API-37 GPU bug
  const child = spawn(EMULATOR, args, { detached: true, stdio: 'ignore' });
  child.unref();

  const start = Date.now();
  let serial = null;
  while (Date.now() - start < 120000) {
    const now = runningEmulators().filter((s) => !before.has(s));
    const match = now.find((s) => avdNameOf(s) === avd) || now[0];
    if (match) {
      serial = match;
      break;
    }
    await sleep(2000);
  }
  if (!serial) throw new Error(`Emulator ${avd} did not appear`);
  await waitForBoot(serial);
  return serial;
}

export function isInstalled(serial) {
  try {
    return adbS(serial, ['shell', 'pm', 'list', 'packages', PKG]).includes(PKG);
  } catch {
    return false;
  }
}

export function installApk(serial, apkPath) {
  console.log(`  installing ${path.basename(apkPath)} on ${serial} ...`);
  execFileSync(ADB, ['-s', serial, 'install', '-r', '-d', apkPath], { stdio: 'inherit' });
}

export function reversePort(serial, devicePort, hostPort) {
  adbS(serial, ['reverse', `tcp:${devicePort}`, `tcp:${hostPort}`]);
}

/**
 * Point the debug app straight at Metro via the emulator's host-loopback alias
 * (10.0.2.2:<metroPort>) by writing React Native's `debug_http_host` dev-setting
 * into the app's shared prefs. `adb reverse` is unreliable on some emulator
 * images (notably the API-37 phone AVD used here — it registers the tunnel but
 * never forwards), so we don't depend on it: 10.0.2.2 is QEMU's fixed alias for
 * the host's loopback and always works from an AVD. `run-as` is allowed because
 * the debug APK is debuggable. Call this after the app is installed and before
 * launching it; RN reads the setting on cold start.
 */
export function setDevServerHost(serial, hostPort) {
  const dir = `/data/data/${PKG}/shared_prefs`;
  const prefs = `${dir}/${PKG}_preferences.xml`;
  const xml =
    '<?xml version="1.0" encoding="utf-8" standalone="yes" ?>' +
    `<map><string name="debug_http_host">${hostPort}</string></map>`;
  // The redirection must run under run-as (writes into the app's data dir), so
  // the whole remote command goes to the device shell as ONE argument — adb
  // joins argv with spaces without re-quoting, which would otherwise split the
  // `;`/`>` out of the `sh -c` string. base64 keeps the XML free of shell
  // metacharacters (and nested quotes) end to end.
  const b64 = Buffer.from(xml, 'utf8').toString('base64');
  adbS(serial, ['shell', `run-as ${PKG} sh -c "mkdir -p ${dir}; echo ${b64} | base64 -d > ${prefs}"`]);
}

/** Lock portrait + clean marketing status bar via SystemUI demo mode. */
export function prepDevice(serial) {
  const shell = (parts) => {
    try {
      return adbS(serial, ['shell', ...parts]);
    } catch {
      return ''; /* best-effort */
    }
  };
  shell(['settings', 'put', 'system', 'accelerometer_rotation', '0']);
  // Tablets letterbox fixed-orientation apps between black bars instead of
  // rotating the display (and their natural rotation 0 is landscape). Disabling
  // the orientation-request override makes the portrait-locked app rotate the
  // display to portrait, so screencap returns a clean full-portrait frame.
  //
  // This MUST actually take: on a freshly booted emulator the window service is
  // often not ready when we first ask, the set silently no-ops, and the tablet
  // captures land in landscape (app letterboxed between black bars). So retry
  // until it reads back false. `get-ignore-orientation-request` returns e.g.
  // "ignoreOrientationRequest false for displayId=0"; an empty/unknown reply
  // (older images) means we can't verify, so we stop after setting it once.
  for (let i = 0; i < 8; i++) {
    shell(['cmd', 'window', 'set-ignore-orientation-request', 'false']);
    const state = shell(['cmd', 'window', 'get-ignore-orientation-request']);
    if (!state.trim() || /\bfalse\b/.test(state)) break;
    shell(['sleep', '1']);
  }

  // Force the OS to light mode. tailwind.config.js uses darkMode:'media', so the
  // app's dark: classes follow the system setting, not any in-app toggle. Light
  // mode also makes the Report goal-band fill visible.
  shell(['cmd', 'uimode', 'night', 'no']);

  shell(['settings', 'put', 'global', 'sysui_demo_allowed', '1']);
  const demo = (extra) =>
    shell(['am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', ...extra]);
  demo(['enter']);
  demo(['clock', '-e', 'hhmm', '0900']);
  demo(['battery', '-e', 'level', '100', '-e', 'plugged', 'false']);
  demo(['network', '-e', 'wifi', 'show', '-e', 'level', '4']);
  demo(['network', '-e', 'mobile', 'show', '-e', 'datatype', 'none', '-e', 'level', '4']);
  demo(['notifications', '-e', 'visible', 'false']);
}

export function exitDemo(serial) {
  try {
    adbS(serial, ['shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'exit']);
  } catch {
    /* best-effort */
  }
}

export function launchApp(serial) {
  adbS(serial, ['shell', 'am', 'force-stop', PKG]);
  // Launch via the LAUNCHER intent (monkey) rather than a fixed alias: the
  // dynamic-icon feature enables/disables .MainActivityFull vs .MainActivityYinYang
  // based on app state, so the enabled launcher component changes at runtime.
  adbS(serial, ['shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1']);
}

export function keyevent(serial, key) {
  adbS(serial, ['shell', 'input', 'keyevent', key]);
}

/** Parse `bounds="[x1,y1][x2,y2]"` → tap target center. */
function boundsCenter(boundsStr) {
  const m = boundsStr.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!m) return null;
  const [, x1, y1, x2, y2] = m.map(Number);
  return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
}

function dumpUi(serial) {
  // Dump to a device file then read it back (more reliable than piping /dev/tty).
  adbS(serial, ['shell', 'uiautomator', 'dump', '/sdcard/screenshot_ui.xml']);
  return adbS(serial, ['shell', 'cat', '/sdcard/screenshot_ui.xml']);
}

function findNodeBounds(xml, testId) {
  // Match a <node ...> whose resource-id equals the testID (RN exposes testID as
  // resource-id with no package prefix). Fall back to endsWith for safety.
  const nodes = xml.split('<node');
  const exact = nodes.find((n) => n.includes(`resource-id="${testId}"`));
  const chunk =
    exact ||
    nodes.find((n) => /resource-id="([^"]*)"/.exec(n)?.[1]?.endsWith(testId));
  if (!chunk) return null;
  const b = chunk.match(/bounds="([^"]+)"/);
  return b ? boundsCenter(b[1]) : null;
}

/** Tap a view by testID, retrying while RN mounts it. */
export async function tapById(serial, testId, { retries = 15, waitMs = 600 } = {}) {
  for (let i = 0; i < retries; i++) {
    try {
      const xml = dumpUi(serial);
      const center = findNodeBounds(xml, testId);
      if (center) {
        adbS(serial, ['shell', 'input', 'tap', String(center.x), String(center.y)]);
        return true;
      }
    } catch {
      /* dump can race with transitions; retry */
    }
    await sleep(waitMs);
  }
  throw new Error(`testID "${testId}" not found on ${serial} after ${retries} tries`);
}

/** Wait until a given testID exists (app finished cold-starting). */
export async function waitForTestId(serial, testId, { timeoutMs = 90000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (findNodeBounds(dumpUi(serial), testId)) return;
    } catch {
      /* ignore */
    }
    await sleep(1500);
  }
  throw new Error(`App not ready: "${testId}" never appeared on ${serial}`);
}

/** Capture the screen as PNG bytes. */
export function screencap(serial) {
  return execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap', '-p'], {
    maxBuffer: 128 * 1024 * 1024,
  });
}
