// Composites each raw screenshot into a branded, captioned Play-Store creative:
// a green gradient background, a headline near the top, and the screenshot below
// with rounded corners + a soft shadow. Output is flattened (opaque, no alpha)
// and sized to a Play-compliant canvas (fixes the phone's >2:1 native ratio).
//
// Requires `sharp` (devDependency). If it's missing, run.mjs keeps the raw PNGs
// and prints how to install it.

import { readdirSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { PROFILES } from './devices.mjs';
import { SCENES } from './scenes.mjs';

// Brand palette (from theme/default-theme.ts `primary` #508c76).
const GRAD_TOP = '#5fa78d';
const GRAD_BOTTOM = '#39624f';
const CAPTION_COLOR = '#ffffff';

const esc = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Greedy word-wrap to at most `maxChars` per line. */
function wrap(text, maxChars) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > maxChars) {
      lines.push(line);
      line = w;
    } else {
      line = line ? line + ' ' + w : w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function backgroundSvg(w, h) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0.3" y2="1">
      <stop offset="0" stop-color="${GRAD_TOP}"/>
      <stop offset="1" stop-color="${GRAD_BOTTOM}"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#g)"/>
</svg>`);
}

function captionSvg(w, h, caption, fontSize, topY) {
  const maxChars = Math.floor((w * 0.86) / (fontSize * 0.55));
  const lines = wrap(caption, maxChars);
  const lineH = Math.round(fontSize * 1.18);
  const tspans = lines
    .map((ln, i) => `<tspan x="${w / 2}" y="${topY + i * lineH}">${esc(ln)}</tspan>`)
    .join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <text text-anchor="middle" font-family="sans-serif" font-weight="700"
        font-size="${fontSize}" fill="${CAPTION_COLOR}">${tspans}</text>
</svg>`);
}

function roundedMaskSvg(w, h, r) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <rect width="${w}" height="${h}" rx="${r}" ry="${r}" fill="#fff"/>
</svg>`);
}

function shadowSvg(w, h, r) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <rect width="${w}" height="${h}" rx="${r}" ry="${r}" fill="#000" fill-opacity="0.33"/>
</svg>`);
}

// Thin rounded outline drawn on top of the screenshot's edge. The app's header is
// green like the frame background, so without a crisp border the top of the
// screenshot melts into the gradient; this separates them on all four sides.
function borderSvg(w, h, r) {
  const sw = Math.max(2, Math.round(w * 0.005));
  const o = sw / 2; // inset by half the stroke so it stays inside the image bounds
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <rect x="${o}" y="${o}" width="${w - sw}" height="${h - sw}" rx="${Math.max(0, r - o)}" ry="${Math.max(0, r - o)}"
        fill="none" stroke="#000" stroke-opacity="0.22" stroke-width="${sw}"/>
</svg>`);
}

/** Build one creative. */
async function composeOne(sharp, rawPath, outPath, canvas, caption) {
  const base = sharp(rawPath);
  const meta = await base.metadata();
  const rawW = meta.width;
  const rawH = meta.height;

  const { w: W, h: H } = canvas;
  const fontSize = Math.round(W * 0.052);
  const captionTopY = Math.round(H * 0.07) + fontSize; // first baseline

  // Reserve a caption band sized to how many lines the caption actually wraps
  // to, so the device always starts below it with a real gap. A fixed top margin
  // overlaps the screenshot on near-square canvases (the tablet's raw aspect
  // ratio ≈ its canvas ratio, so a device scaled to the area is tall enough to
  // collide with the caption).
  const maxChars = Math.floor((W * 0.86) / (fontSize * 0.55));
  const captionLines = wrap(caption, maxChars).length;
  const lineH = Math.round(fontSize * 1.18);
  const captionBottom = captionTopY + (captionLines - 1) * lineH + Math.round(fontSize * 0.3);

  // Device area: below the caption band, with side + bottom margins. Margins are
  // kept tight so the screenshot is as wide as possible — the device is usually
  // height-limited (its aspect is taller than the canvas), so the extra vertical
  // room from smaller top/bottom margins is what actually widens it.
  const sideMargin = Math.round(W * 0.05);
  const areaTop = captionBottom + Math.round(H * 0.03); // guaranteed gap under the caption
  const areaBottom = H - Math.round(H * 0.03);
  const areaW = W - sideMargin * 2;
  const areaH = areaBottom - areaTop;

  const scale = Math.min(areaW / rawW, areaH / rawH);
  const sw = Math.round(rawW * scale);
  const sh = Math.round(rawH * scale);
  const left = Math.round((W - sw) / 2);
  const top = Math.round(areaTop + (areaH - sh) / 2);
  const radius = Math.round(sw * 0.055);

  // Round the screenshot's corners.
  const rounded = await sharp(rawPath)
    .resize(sw, sh)
    .composite([{ input: roundedMaskSvg(sw, sh, radius), blend: 'dest-in' }])
    .png()
    .toBuffer();

  // Soft, even shadow behind the screenshot. It is a touch SMALLER than the
  // screenshot and sits directly under it, so only its blurred halo shows as an
  // even glow on all four sides. A full-size shadow would be left exposed inside
  // each rounded corner (the screenshot rounds inward there), showing a dark
  // right-angle that reads as a square frame around a rounded screenshot.
  const shadowInset = Math.round(sw * 0.015);
  const shadow = await sharp(
    shadowSvg(sw - 2 * shadowInset, sh - 2 * shadowInset, Math.max(0, radius - shadowInset))
  )
    .blur(28)
    .png()
    .toBuffer();

  await sharp(backgroundSvg(W, H))
    .composite([
      { input: shadow, left: left + shadowInset, top: top + shadowInset },
      { input: rounded, left, top },
      { input: borderSvg(sw, sh, radius), left, top },
      { input: captionSvg(W, H, caption, fontSize, captionTopY), left: 0, top: 0 },
    ])
    .flatten({ background: GRAD_BOTTOM })
    .removeAlpha() // Play Store requires 24-bit PNG with no alpha channel
    .png()
    .toFile(outPath);
}

/** Frame every raw capture for a device into screenshots/out/<device>/. */
export async function frameAll(deviceKey, { rawDir, outDir }) {
  let sharp;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    throw new Error(
      'sharp is not installed. Run `npm install` in app-rn, or `npm i -D sharp`, then re-run framing.'
    );
  }

  const canvas = PROFILES[deviceKey].canvas;
  mkdirSync(outDir, { recursive: true });

  const captionById = new Map(SCENES.map((s) => [s.id, s.caption]));
  const raws = readdirSync(rawDir).filter((f) => f.endsWith('.png')).sort();

  for (const file of raws) {
    const id = file.replace(/\.png$/, '');
    const caption = captionById.get(id) ?? '';
    const outPath = path.join(outDir, file);
    await composeOne(sharp, path.join(rawDir, file), outPath, canvas, caption);
    console.log(`  framed ${file}`);
  }
}
