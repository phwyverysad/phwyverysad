import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { clamp } from './util.mjs';

export const AVATAR_SIZE = 60; // 60x60 canvas grid; the 5:4 portrait fills 60x48 cells

const DEFAULT_AVATAR = {
  file: 'profile/avatar.jpg',
  // The full portrait crop (head, shoulders, phone and hand) as a fraction of
  // the source photo. Width : height is 5 : 4 so the whole picture fits the
  // 60x60 contribution grid (60x48 image cells + 6 empty rows top and bottom).
  crop: { x: 0.3382, y: 0.1737, width: 0.3601, height: 0.3778 },
  grid: AVATAR_SIZE,
};

/**
 * Map 0..1 luminance onto 7 shades. A gentle S-contrast curve plus gamma keeps
 * the dark wall/hair deep, the lit face/shirt bright and facial details crisp.
 */
function shadeForLuminance(lum) {
  const contrasted = clamp((clamp(lum, 0, 1) - 0.5) * 1.42 + 0.5, 0, 1);
  return Math.min(6, Math.max(0, Math.floor(contrasted ** 1.18 * 7)));
}

/** A symmetric, geometric fallback face used when profile/avatar.jpg is missing. */
export function buildFallbackAvatarShades(size = AVATAR_SIZE) {
  const baseSize = 40;
  const base = new Int8Array(baseSize * baseSize).fill(-1);
  const set = (r, c, shade) => {
    if (r >= 0 && r < baseSize && c >= 0 && c < baseSize) base[r * baseSize + c] = shade;
  };
  const get = (r, c) => (r >= 0 && r < baseSize && c >= 0 && c < baseSize ? base[r * baseSize + c] : -1);

  // Collar / neck below the chin.
  for (let r = 33; r < 39; r += 1) {
    for (let c = 15; c <= 24; c += 1) set(r, c, r === 38 ? 2 : 3);
  }

  // Hair cap with a swept fringe.
  for (let r = 2; r < 24; r += 1) {
    for (let c = 3; c < 37; c += 1) {
      const dx = Math.abs(c + 0.5 - 20) / 14.2;
      const dy = Math.abs(r + 0.5 - 15.5) / 13.2;
      const insideCap = dx ** 2.8 + dy ** 2.8 <= 1.0;
      const fringe = 16.4 + 2.8 * ((c - 10) / 22) + 1.5 * Math.sin((c - 8) * 0.78);
      const sideLock = (c <= 9 || c >= 33) && r >= 17 && r <= 27 && dx ** 2.8 + Math.abs(r + 0.5 - 20) ** 2.8 / 18.5 ** 2.8 <= 1.0;
      if ((insideCap && r + 0.5 <= fringe && r <= 21) || sideLock) {
        // Subtle highlight band across the crown.
        const highlight = ((c + 0.5 - 15.5) / 6.2) ** 2 + ((r + 0.5 - 9.4) / 2.0) ** 2;
        set(r, c, highlight <= 1 ? 2 : highlight <= 1.9 ? 1 : 0);
      }
    }
  }

  // Face oval.
  for (let r = 12; r < 36; r += 1) {
    for (let c = 7; c < 34; c += 1) {
      const dx = Math.abs(c + 0.5 - 20) / 11.4;
      const dy = Math.abs(r + 0.5 - 23.6) / 11.6;
      const e = dx ** 2.4 + dy ** 2.4;
      if (e > 1.0 || get(r, c) !== -1) continue;
      let shade = 4;
      if (e > 0.78) shade = 3;
      // Soft forehead / cheek highlights.
      if (e < 0.55 && r >= 17 && r <= 26 && c >= 12 && c <= 27) shade = 5;
      set(r, c, shade);
    }
  }

  // Brows and eyes.
  for (const c of [14, 15, 16, 17, 18]) set(20, c, 1);
  for (const c of [22, 23, 24, 25, 26]) set(20, c, 1);
  for (const c of [14, 15, 16, 17]) {
    set(22, c, 1);
    set(23, c, c === 15 || c === 16 ? 0 : 1);
  }
  for (const c of [23, 24, 25, 26]) {
    set(22, c, 1);
    set(23, c, c === 24 || c === 25 ? 0 : 1);
  }
  // Eye catch-lights.
  set(22, 15, 5);
  set(22, 24, 5);

  // Nose bridge + nostrils.
  for (let r = 23; r <= 27; r += 1) set(r, 19, 5);
  for (let r = 25; r <= 28; r += 1) set(r, 22, 3);
  set(28, 19, 2);
  set(28, 20, 3);
  set(28, 21, 2);
  set(28, 22, 2);
  set(28, 23, 1);

  // Mouth: relaxed half-smile.
  for (let c = 16; c <= 24; c += 1) set(30, c, c >= 18 && c <= 22 ? 1 : 2);
  for (const c of [15, 25]) set(29, c, 2);
  set(31, 19, 3);
  set(31, 20, 3);
  set(31, 21, 3);
  for (const c of [18, 19, 20, 21, 22]) set(32, c, 2);

  // Jaw / chin shading.
  for (let r = 32; r < 35; r += 1) {
    for (let c = 11; c <= 29; c += 1) {
      if (get(r, c) >= 3 && c >= 13 && c <= 27) set(r, c, r === 34 ? 2 : 3);
    }
  }

  if (size === baseSize) return base;
  const scaled = new Int8Array(size * size).fill(-1);
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const br = Math.min(baseSize - 1, Math.floor((r * baseSize) / size));
      const bc = Math.min(baseSize - 1, Math.floor((c * baseSize) / size));
      scaled[r * size + c] = base[br * baseSize + bc];
    }
  }
  return scaled;
}

/**
 * Load profile/avatar.jpg with sharp, take the full configured portrait crop,
 * downsample it into a 60-column grid (48 rows for the 5:4 crop) and map its
 * luminance onto 7 shade indices. The portrait is centred vertically inside
 * the 60x60 grid; cells outside it stay -1 (empty contribution cells).
 */
export async function loadAvatarShades(config, { repoRoot, quiet = false } = {}) {
  const settings = { ...DEFAULT_AVATAR, ...(config.avatar || {}) };
  const cropConfig = { ...DEFAULT_AVATAR.crop, ...(settings.crop || {}) };
  const avatarFile = path.resolve(repoRoot || process.cwd(), settings.file);
  try {
    await fs.access(avatarFile);
  } catch {
    if (!quiet) console.warn(`[render] ${settings.file} not found; using the geometric fallback avatar`);
    return {
      shades: buildFallbackAvatarShades(),
      fallback: true,
      file: settings.file,
      cols: AVATAR_SIZE,
      rows: AVATAR_SIZE,
      offsetCol: 0,
      offsetRow: 0,
    };
  }

  try {
    const image = sharp(avatarFile, { failOn: 'none' });
    const meta = await image.metadata();
    if (!meta.width || !meta.height) throw new Error('image has no dimensions');

    const left = clamp(Math.round(Number(cropConfig.x) * meta.width), 0, meta.width - 8);
    const top = clamp(Math.round(Number(cropConfig.y) * meta.height), 0, meta.height - 8);
    const cropW = clamp(Math.round(Number(cropConfig.width) * meta.width), 8, meta.width - left);
    const cropH = clamp(Math.round(Number(cropConfig.height) * meta.height), 8, meta.height - top);

    const cols = AVATAR_SIZE;
    const rows = clamp(Math.round((cols * cropH) / cropW), 8, AVATAR_SIZE);
    const offsetCol = Math.floor((AVATAR_SIZE - cols) / 2);
    const offsetRow = Math.floor((AVATAR_SIZE - rows) / 2);

    const { data, info } = await sharp(avatarFile, { failOn: 'none' })
      .extract({ left, top, width: cropW, height: cropH })
      .grayscale()
      .resize(cols, rows, { fit: 'fill', kernel: 'lanczos3' })
      .normalise()
      .sharpen({ sigma: 0.7, m1: 0.5, m2: 1.1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 1 || data.length !== cols * rows) throw new Error('unexpected decoded pixel layout');

    const shades = new Int8Array(AVATAR_SIZE * AVATAR_SIZE).fill(-1);
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const lum = data[r * cols + c] / 255;
        shades[(r + offsetRow) * AVATAR_SIZE + (c + offsetCol)] = shadeForLuminance(lum);
      }
    }
    return {
      shades,
      fallback: false,
      file: settings.file,
      crop: { left, top, width: cropW, height: cropH },
      cols,
      rows,
      offsetCol,
      offsetRow,
    };
  } catch (error) {
    console.warn(`[render] could not process ${settings.file} (${error.message}); using the geometric fallback avatar`);
    return {
      shades: buildFallbackAvatarShades(),
      fallback: true,
      file: settings.file,
      cols: AVATAR_SIZE,
      rows: AVATAR_SIZE,
      offsetCol: 0,
      offsetRow: 0,
    };
  }
}

/** Colour for one avatar cell (-1 = empty) in a given theme. */
export function avatarCellColor(shade, theme) {
  if (shade < 0) return theme.levels[0];
  const ramp = theme.avatarRamp?.length >= 7
    ? theme.avatarRamp
    : [theme.levels[4], theme.levels[4], theme.levels[3], theme.levels[3], theme.levels[2], theme.levels[1], theme.levels[0]];
  return ramp[clamp(shade, 0, 6)];
}
