#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CARDS_DIR = fileURLToPath(new URL('./cards/', import.meta.url));

const NAME_START = /[A-Za-z_:]/;
const NAME_CHAR = /[A-Za-z0-9_.:-]/;
const ENTITY = /^&(amp|lt|gt|quot|apos|#\d+|#x[0-9A-Fa-f]+);/;

/**
 * Small strict XML well-formedness checker (enough for the SVG subset we emit).
 * Returns { root, elements } or throws with line/column details.
 */
export function checkWellFormedXml(source) {
  const len = source.length;
  let i = 0;
  let line = 1;
  let col = 1;
  const stack = [];
  const elements = [];
  let root = null;
  let roots = 0;

  const fail = (message, atLine = line, atCol = col) => {
    const error = new Error(`${message} (line ${atLine}, col ${atCol})`);
    error.xml = true;
    throw error;
  };
  const advance = (n = 1) => {
    for (let k = 0; k < n; k += 1) {
      if (source[i] === '\n') {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
      i += 1;
    }
  };
  const checkEntities = (text, where) => {
    let pos = 0;
    while (pos < text.length) {
      const amp = text.indexOf('&', pos);
      if (amp === -1) break;
      const match = ENTITY.exec(text.slice(amp));
      if (!match) fail(`Unescaped or invalid entity in ${where}: "${text.slice(amp, amp + 16)}"`);
      pos = amp + match[0].length;
    }
  };

  while (i < len) {
    if (source[i] !== '<') {
      const next = source.indexOf('<', i);
      const end = next === -1 ? len : next;
      const text = source.slice(i, end);
      checkEntities(text, 'text');
      advance(end - i);
      continue;
    }

    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      if (end === -1) fail('Unterminated XML comment');
      if (source.slice(i + 4, end).includes('--')) fail('Invalid "--" inside XML comment');
      advance(end + 3 - i);
      continue;
    }
    if (source.startsWith('<?', i)) {
      const end = source.indexOf('?>', i + 2);
      if (end === -1) fail('Unterminated processing instruction');
      advance(end + 2 - i);
      continue;
    }
    if (source.startsWith('<![CDATA[', i)) {
      const end = source.indexOf(']]>', i + 9);
      if (end === -1) fail('Unterminated CDATA section');
      advance(end + 3 - i);
      continue;
    }
    if (source.startsWith('<!DOCTYPE', i) || source.startsWith('<!ENTITY', i)) {
      fail('DOCTYPE/ENTITY declarations are not allowed in generated cards');
    }
    if (source.startsWith('<!', i)) fail('Unexpected declaration');

    if (source.startsWith('</', i)) {
      advance(2);
      const start = i;
      while (i < len && NAME_CHAR.test(source[i])) advance();
      const name = source.slice(start, i);
      while (i < len && /\s/.test(source[i])) advance();
      if (source[i] !== '>') fail(`Malformed closing tag </${name}`);
      advance();
      if (!stack.length) fail(`Unexpected closing tag </${name}>`);
      const expected = stack.pop();
      if (expected !== name) fail(`Mismatched closing tag: expected </${expected}>, got </${name}>`);
      continue;
    }

    // Opening tag.
    advance(); // <
    if (i >= len || !NAME_START.test(source[i])) fail('Invalid element name');
    const nameStart = i;
    while (i < len && NAME_CHAR.test(source[i])) advance();
    const name = source.slice(nameStart, i);
    const attrs = new Map();
    let selfClosing = false;

    while (true) {
      while (i < len && /\s/.test(source[i])) advance();
      if (i >= len) fail(`Unterminated opening tag <${name}>`);
      if (source[i] === '>') {
        advance();
        break;
      }
      if (source.startsWith('/>', i)) {
        selfClosing = true;
        advance(2);
        break;
      }
      if (!NAME_START.test(source[i])) fail(`Invalid attribute in <${name}> near "${source.slice(i, i + 20)}"`);
      const attrStart = i;
      while (i < len && NAME_CHAR.test(source[i])) advance();
      const attrName = source.slice(attrStart, i);
      if (attrs.has(attrName)) fail(`Duplicate attribute "${attrName}" on <${name}>`);
      while (i < len && /\s/.test(source[i])) advance();
      if (source[i] !== '=') fail(`Attribute "${attrName}" on <${name}> is missing "="`);
      advance();
      while (i < len && /\s/.test(source[i])) advance();
      const quote = source[i];
      if (quote !== '"' && quote !== "'") fail(`Attribute "${attrName}" on <${name}> is not quoted`);
      advance();
      const valueStart = i;
      const valueEnd = source.indexOf(quote, i);
      if (valueEnd === -1) fail(`Unterminated attribute "${attrName}" on <${name}>`);
      const value = source.slice(valueStart, valueEnd);
      if (value.includes('<')) fail(`Raw "<" inside attribute "${attrName}" on <${name}>`);
      checkEntities(value, `attribute ${attrName}`);
      advance(valueEnd + 1 - i);
      attrs.set(attrName, value);
    }

    if (!stack.length) {
      roots += 1;
      if (roots > 1) fail(`Multiple root elements (second root <${name}>)`);
      root = { name, attrs };
    }
    elements.push({ name, attrs, parent: stack[stack.length - 1] || null });
    if (!selfClosing) stack.push(name);
  }

  if (stack.length) fail(`Unclosed element <${stack[stack.length - 1]}>`);
  if (roots !== 1) fail('Document must contain exactly one root element');
  return { root, elements };
}

function scanCssUrls(source) {
  const urls = [];
  const regex = /url\(\s*(['"]?)(.*?)\1\s*\)/g;
  let match;
  while ((match = regex.exec(source)) !== null) urls.push(match[2]);
  return urls;
}

/** Validate one SVG file against the README-card rules. Returns { ok, errors, info }. */
export async function validateSvgFile(file, { displayName } = {}) {
  const name = displayName || path.basename(file);
  const errors = [];
  const info = { name, bytes: 0, fontCount: 0, fontBytes: 0, animationDurations: [] };
  let source;
  try {
    source = await fs.readFile(file, 'utf8');
  } catch (error) {
    return { ok: false, errors: [`cannot read file: ${error.message}`], info };
  }
  info.bytes = Buffer.byteLength(source);

  // 1. XML well-formedness (also rejects raw &, < and mismatched tags).
  let parsed = null;
  try {
    parsed = checkWellFormedXml(source);
  } catch (error) {
    errors.push(`XML not well-formed: ${error.message}`);
  }
  if (parsed) {
    const { name: rootName, attrs } = parsed.root;
    if (rootName !== 'svg') errors.push(`root element must be <svg>, got <${rootName}>`);
    if (attrs.get('xmlns') !== 'http://www.w3.org/2000/svg') errors.push('missing SVG xmlns declaration');
    if (!attrs.get('width') || !attrs.get('height') || !attrs.get('viewBox')) errors.push('missing width/height/viewBox on root <svg>');
    for (const el of parsed.elements) {
      if (['script', 'foreignObject', 'iframe', 'object', 'embed', 'image', 'audio', 'video', 'a'].includes(el.name)) {
        errors.push(`forbidden element <${el.name}>`);
      }
      for (const attr of el.attrs.keys()) {
        if (/^on/i.test(attr)) errors.push(`event handler attribute "${attr}" is not allowed`);
        if (attr === 'href' || attr === 'xlink:href' || attr === 'src') errors.push(`external/resource attribute "${attr}" is not allowed`);
      }
    }
  }

  // 2. No external references (the only http:// allowed is the SVG namespace).
  const withoutNamespace = source.replaceAll('xmlns="http://www.w3.org/2000/svg"', '');
  const externalMatches = withoutNamespace.match(/https?:\/\/[^\s"'<>)]+/gi) || [];
  if (externalMatches.length) errors.push(`external URL reference(s): ${[...new Set(externalMatches)].slice(0, 3).join(', ')}`);
  for (const url of scanCssUrls(source)) {
    if (url.startsWith('#') || url.startsWith('data:font/woff2;base64,')) continue;
    errors.push(`disallowed css url(): ${url.slice(0, 60)}`);
  }
  if (/@import\b/i.test(source)) errors.push('@import is not allowed');
  if (/<script\b/i.test(source)) errors.push('<script> is not allowed');
  if (/:(?:hover|active|focus(?:-visible|-within)?)\b/i.test(source)) errors.push('hover/active/focus CSS states are not allowed');

  // 3. Embedded WOFF2 fonts: must exist, decode as base64 and carry a wOF2 signature.
  const fontRegex = /data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g;
  let fontMatch;
  while ((fontMatch = fontRegex.exec(source)) !== null) {
    const b64 = fontMatch[1];
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) {
      errors.push('font base64 payload has invalid characters or padding');
      continue;
    }
    const buffer = Buffer.from(b64, 'base64');
    info.fontCount += 1;
    info.fontBytes += buffer.length;
    const signature = buffer.subarray(0, 4).toString('ascii');
    if (signature !== 'wOF2') errors.push(`embedded font ${info.fontCount} is not WOFF2 (signature "${signature}")`);
    if (buffer.length < 200) errors.push(`embedded font ${info.fontCount} is suspiciously small (${buffer.length} bytes)`);
  }
  if (info.fontCount === 0) errors.push('no embedded WOFF2 font found');
  if (!/@font-face\b/.test(source)) errors.push('missing @font-face declaration');

  // 4. Animation contract.
  if (!/@keyframes\s+[A-Za-z_-]+\s*\{/.test(source)) errors.push('missing CSS @keyframes animation');
  if (!/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/.test(source)) errors.push('missing prefers-reduced-motion rule');
  if (!/animation\s*:/.test(source)) errors.push('missing CSS animation declaration');
  const durMatches = [...source.matchAll(/--dur\s*:\s*([0-9.]+)s/g)];
  info.animationDurations = [...new Set(durMatches.map((m) => Number(m[1])))];
  for (const d of info.animationDurations) {
    if (!(d >= 10 && d <= 14)) errors.push(`animation duration ${d}s is outside the required 10–14s loop window`);
  }
  if (!info.animationDurations.length) errors.push('no --dur cycle length found');

  return { ok: errors.length === 0, errors, info };
}

/** Validate every SVG in profile/cards (or a supplied directory). */
export async function validateAllCards(dir = CARDS_DIR) {
  let names;
  try {
    names = (await fs.readdir(dir)).filter((n) => n.toLowerCase().endsWith('.svg')).sort();
  } catch (error) {
    return { ok: false, errors: [`cannot read cards directory: ${error.message}`], files: [], totals: { files: 0, bytes: 0, fontBytes: 0 } };
  }
  if (!names.length) {
    return { ok: false, errors: [`no SVG files found in ${dir}`], files: [], totals: { files: 0, bytes: 0, fontBytes: 0 } };
  }
  const files = [];
  const errors = [];
  for (const name of names) {
    const result = await validateSvgFile(path.join(dir, name), { displayName: name });
    files.push(result);
    for (const error of result.errors) errors.push(`${name}: ${error}`);
  }
  const totals = {
    files: files.length,
    bytes: files.reduce((sum, f) => sum + f.info.bytes, 0),
    fontBytes: files.reduce((sum, f) => sum + f.info.fontBytes, 0),
  };
  return { ok: errors.length === 0, errors, files, totals };
}

const isDirectRun = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  const dir = process.argv[2] ? path.resolve(process.argv[2]) : CARDS_DIR;
  const result = await validateAllCards(dir);
  if (!result.ok) {
    console.error(`[validate] FAILED (${result.errors.length} error${result.errors.length === 1 ? '' : 's'})`);
    for (const error of result.errors) console.error(`  - ${error}`);
    process.exitCode = 1;
  } else {
    console.log(
      `[validate] OK — ${result.totals.files} SVG files, ${(result.totals.bytes / 1024).toFixed(1)} KB total, ` +
        `${(result.totals.fontBytes / 1024).toFixed(1)} KB embedded WOFF2 fonts, 0 external references.`,
    );
    for (const file of result.files) {
      console.log(
        `  ${file.info.name.padEnd(38)} ${String(file.info.bytes).padStart(7)} B  fonts:${file.info.fontCount} ` +
          `(${file.info.fontBytes} B)  cycle:${file.info.animationDurations.join('/')}s`,
      );
    }
  }
}
