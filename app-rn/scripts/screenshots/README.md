# Play Store screenshot pipeline

Automated, repeatable marketing screenshots for the Hunger Counter app. It seeds
a curated dataset, drives the real UI on an emulator, captures each screen, and
frames the captures into branded, captioned, Play-Store-sized creatives.

## Usage

```bash
cd app-rn
npm install                 # once, pulls `sharp` (used for framing)
npm run screenshots:phone   # → screenshots/out/phone/*.png
npm run screenshots:tablet  # → screenshots/out/tablet/*.png
```

Outputs:
- `screenshots/raw/<device>/` — raw device captures
- `screenshots/out/<device>/` — framed creatives to upload to the Play Console
- `screenshots/metro-<device>.log` — the bundler log for that run

(Both `raw/` and `out/` are gitignored.)

## How it works

1. **Seed** — the run writes a temporary `.env.local` with
   `EXPO_PUBLIC_SCREENSHOT=1` (Expo only exposes `EXPO_PUBLIC_*` vars loaded from
   `.env` files, not ambient ones), which makes `App.tsx` call
   `src/dev/screenshotSeed.ts` on first render. That clears storage and inserts a
   fixed, good-looking 10-day dataset (today "on target"), sets the goal band,
   marks the onboarding tour as seen, and forces light mode. `DevTools` hides
   itself in this mode. The `.env.local` is restored/removed when the run ends
   (an existing one is backed up first).
2. **Metro** — a dedicated bundler starts on port **8082** (not 8081) with `-c`
   (clears the transform cache so the flag is picked up), and
   `adb reverse tcp:8081 tcp:8082` tunnels the device to it. Any Metro you
   already have on 8081 is left untouched.
3. **Drive** — `devices.mjs` finds views by their RN `testID` (exposed as Android
   `resource-id` via `uiautomator dump`) and taps their center with `adb shell
   input tap`. Scenes are defined in `scenes.mjs`.
4. **Capture** — `adb exec-out screencap` per scene, with SystemUI demo mode on
   for a clean status bar (09:00, full battery/signal, no notifications).
5. **Frame** — `frame.mjs` (sharp) composites each capture onto a green gradient
   with a headline and a rounded, shadowed screenshot, flattened to an opaque PNG
   on a Play-compliant canvas (phone 1200×2400, tablet 1600×2560).

## Notes

- The **phone** AVD (`Medium_Phone`) is reused if already running; the **tablet**
  AVD (`Medium_Tablet`) is booted and the debug APK installed on first run
  (built with `./gradlew assembleDebug` if no APK exists yet). Both are captured
  in portrait (the app is portrait-locked).
- If an AVD's GPU is unstable (documented API-37 issue on Linux+NVIDIA), launch
  with software rendering: `SCREENSHOT_GPU=swiftshader_indirect npm run screenshots:phone`.
- `SCREENSHOT_SKIP_FRAME=1` keeps only the raw captures (skips sharp).
- Adding languages later: set the app/device language in `prepDevice`/seed and add
  a caption map per locale in `scenes.mjs`, then re-run.
- Editing scenes/captions: `scenes.mjs`. Editing colors/layout: `frame.mjs`.
