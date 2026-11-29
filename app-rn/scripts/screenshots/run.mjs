#!/usr/bin/env node
// Marketing-screenshot pipeline for one device.
//   node scripts/screenshots/run.mjs phone
//   node scripts/screenshots/run.mjs tablet
//
// Boots/reuses the emulator, serves a seeded JS bundle via a dedicated Metro,
// drives the real UI by testID, captures each scene, then frames the captures
// into branded, captioned, Play-Store-sized creatives.
//
// Env:
//   SCREENSHOT_GPU=swiftshader_indirect   // GPU mode when launching an AVD
//   SCREENSHOT_SKIP_FRAME=1               // capture raws only, skip framing

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROFILES,
  ensureBooted,
  isInstalled,
  installApk,
  reversePort,
  setDevServerHost,
  prepDevice,
  exitDemo,
  launchApp,
  tapById,
  waitForTestId,
  keyevent,
  screencap,
  sleep,
} from './devices.mjs';
import { SCENES, APP_READY_TESTID } from './scenes.mjs';
import { startMetro, pickPort } from './metro.mjs';
import { frameAll } from './frame.mjs';

const APP_RN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const APK_PATH = path.join(APP_RN_DIR, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const ENV_LOCAL = path.join(APP_RN_DIR, '.env.local');
const ENV_BAK = path.join(APP_RN_DIR, '.env.local.screenshot-bak');

/**
 * Expo only exposes EXPO_PUBLIC_* vars loaded from .env files (ambient env is
 * ignored), so to turn on the in-app screenshot seed we write a temporary
 * .env.local. Any existing one is backed up and restored. Returns a restore fn.
 */
function enableScreenshotEnv() {
  const hadExisting = existsSync(ENV_LOCAL);
  if (hadExisting) renameSync(ENV_LOCAL, ENV_BAK);
  writeFileSync(ENV_LOCAL, 'EXPO_PUBLIC_SCREENSHOT=1\n');
  return function restore() {
    try {
      if (existsSync(ENV_LOCAL)) unlinkSync(ENV_LOCAL);
      if (hadExisting && existsSync(ENV_BAK)) renameSync(ENV_BAK, ENV_LOCAL);
    } catch {
      /* best-effort */
    }
  };
}

function ensureApk() {
  if (existsSync(APK_PATH)) return APK_PATH;
  console.log('  debug APK not found — building with ./gradlew assembleDebug (this can take a few minutes) ...');
  execFileSync(path.join(APP_RN_DIR, 'android', 'gradlew'), ['assembleDebug'], {
    cwd: path.join(APP_RN_DIR, 'android'),
    stdio: 'inherit',
  });
  if (!existsSync(APK_PATH)) throw new Error('assembleDebug did not produce app-debug.apk');
  return APK_PATH;
}

async function runSteps(serial, steps = []) {
  for (const step of steps) {
    if (step.tap) await tapById(serial, step.tap);
    else if (step.sleep) await sleep(step.sleep);
    else if (step.key) keyevent(serial, step.key);
  }
}

async function main() {
  const deviceKey = process.argv[2];
  if (!PROFILES[deviceKey]) {
    console.error(`Usage: node run.mjs <phone|tablet>  (got "${deviceKey ?? ''}")`);
    process.exit(1);
  }
  const profile = PROFILES[deviceKey];
  const rawDir = path.join(APP_RN_DIR, 'screenshots', 'raw', deviceKey);
  const outDir = path.join(APP_RN_DIR, 'screenshots', 'out', deviceKey);
  rmSync(rawDir, { recursive: true, force: true });
  mkdirSync(rawDir, { recursive: true });

  console.log(`\n== Screenshots: ${deviceKey} (${profile.avd}) ==`);

  const serial = await ensureBooted(profile.avd, { gpu: process.env.SCREENSHOT_GPU });

  if (!isInstalled(serial)) installApk(serial, ensureApk());

  const restoreEnv = enableScreenshotEnv();
  let metro;
  try {
    const port = await pickPort();
    metro = await startMetro(port, path.join(APP_RN_DIR, 'screenshots', `metro-${deviceKey}.log`));
    reversePort(serial, 8081, port);
    // adb reverse is unreliable on some AVDs (the API-37 phone image here never
    // forwards), so also point the app straight at Metro via 10.0.2.2:<port>.
    setDevServerHost(serial, `10.0.2.2:${port}`);
    prepDevice(serial);

    console.log('  launching app (cold start → seeds + loads bundle) ...');
    launchApp(serial);
    await waitForTestId(serial, APP_READY_TESTID);
    await sleep(1500); // let first paint settle

    for (const scene of SCENES) {
      console.log(`  scene ${scene.id}`);
      await runSteps(serial, scene.steps);
      await sleep(400);
      const png = screencap(serial);
      writeFileSync(path.join(rawDir, `${scene.id}.png`), png);
      // Cleanup is best-effort: a leftover draft only affects the Add screen
      // (already captured), not the later Today/Report/More scenes. On taller
      // devices the cancel button can be below the fold.
      try {
        await runSteps(serial, scene.cleanup);
      } catch (e) {
        console.log(`    (cleanup skipped: ${e.message})`);
      }
    }

    exitDemo(serial);
    console.log(`  raw captures → ${rawDir}`);

    if (process.env.SCREENSHOT_SKIP_FRAME === '1') {
      console.log('  SCREENSHOT_SKIP_FRAME=1 → skipping framing');
    } else {
      console.log('  framing ...');
      await frameAll(deviceKey, { rawDir, outDir });
      console.log(`  framed creatives → ${outDir}`);
    }
  } finally {
    metro?.stop();
    restoreEnv();
  }

  console.log(`\nDone: ${deviceKey}. Upload the PNGs in ${outDir} to the Play Console.\n`);
}

main().catch((err) => {
  console.error('\nScreenshot run failed:', err.message);
  process.exit(1);
});
