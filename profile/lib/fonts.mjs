import fs from 'node:fs/promises';
import subsetFont from 'subset-font';
import { unescapeXml } from './util.mjs';

const FONT_DIR = new URL('../assets/fonts/', import.meta.url);
const fontBuffers = new Map();
const subsetCache = new Map();

async function loadFontBuffer(weight) {
  if (!fontBuffers.has(weight)) {
    const file = weight === 700 ? 'JetBrainsMono-Bold.ttf' : 'JetBrainsMono-Regular.ttf';
    fontBuffers.set(weight, await fs.readFile(new URL(file, FONT_DIR)));
  }
  return fontBuffers.get(weight);
}

/**
 * Collect every character that is actually painted on a card.
 * We pass only the card body markup (no <style> block), so this covers the
 * real glyphs of this card and nothing else.
 */
export function collectUsedCharacters(bodyMarkup) {
  const chars = new Set();
  const pattern = />([^<]+)</g;
  let match;
  while ((match = pattern.exec(bodyMarkup)) !== null) {
    const text = unescapeXml(match[1]);
    for (const ch of text) {
      if (ch === '\n' || ch === '\r' || ch === '\t') continue;
      chars.add(ch);
    }
  }
  // Space is needed even if a text node happens not to contain one.
  chars.add(' ');
  return [...chars].sort().join('');
}

async function subset(weight, text) {
  const key = `${weight}:${text}`;
  if (!subsetCache.has(key)) {
    const source = await loadFontBuffer(weight);
    const output = await subsetFont(source, text, {
      targetFormat: 'woff2',
      noHinting: true,
      keepFeatures: [],
    });
    subsetCache.set(key, output.toString('base64'));
  }
  return subsetCache.get(key);
}

/**
 * Build @font-face declarations with card-specific WOFF2 subsets embedded as
 * data URIs. No external font URLs are ever referenced.
 */
export async function buildEmbeddedFontCss(bodyMarkup) {
  const chars = collectUsedCharacters(bodyMarkup);
  const [regular, bold] = await Promise.all([subset(400, chars), subset(700, chars)]);
  return [
    `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:400;font-display:block;src:url(data:font/woff2;base64,${regular}) format('woff2');}`,
    `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:700;font-display:block;src:url(data:font/woff2;base64,${bold}) format('woff2');}`,
  ].join('\n');
}
