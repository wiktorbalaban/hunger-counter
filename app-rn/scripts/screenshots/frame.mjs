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

/** Build one creative. */
async function composeOne(sharp, rawPath, outPath, canvas, caption) {
  const base = sharp(rawPath);
  const meta = await base.metadata();
  const rawW = meta.width;
  const rawH = meta.height;

  const { w: W, h: H } = canvas;
  const fontSize = Math.round(W * 0.052);
  const captionTopY = Math.round(H * 0.07) + fontSize; // first baseline

  // Device area: below the caption band, with side + bottom margins.
  const sideMargin = Math.round(W * 0.08);
  const areaTop = Math.round(H * 0.15);
  const areaBottom = H - Math.round(H * 0.05);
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

  // Soft shadow (blurred rounded rect) placed slightly below the screenshot.
  const shadow = await sharp(shadowSvg(sw, sh, radius)).blur(22).png().toBuffer();

  await sharp(backgroundSvg(W, H))
    .composite([
      { input: shadow, left, top: top + Math.round(H * 0.008) },
      { input: rounded, left, top },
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
