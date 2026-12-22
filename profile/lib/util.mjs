import crypto from 'node:crypto';

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function unescapeXml(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

/** Deterministic 7-character "short hash" for a commit-like row. */
export function shortHash(...parts) {
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 7);
}

export function formatNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('en-US').format(Math.round(n));
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 ** 3) return `${round(n / 1024 ** 3, 1)} GB`;
  if (n >= 1024 ** 2) return `${round(n / 1024 ** 2, 1)} MB`;
  if (n >= 1024) return `${round(n / 1024, 1)} KB`;
  return `${Math.round(n)} B`;
}

export function parseISODate(value) {
  const [y, m, d] = String(value).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function toISODate(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(date, days) {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function startOfUTCDay(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonthDay(date) {
  const iso = typeof date === 'string' ? parseISODate(date) : date;
  return `${MONTHS_SHORT[iso.getUTCMonth()]} ${String(iso.getUTCDate()).padStart(2, '0')}`;
}

export function formatFullDate(date) {
  const iso = typeof date === 'string' ? parseISODate(date) : date;
  return `${MONTHS_SHORT[iso.getUTCMonth()]} ${String(iso.getUTCDate()).padStart(2, '0')}, ${iso.getUTCFullYear()}`;
}

/** "Mar 02 – Apr 18, 2026" or "Dec 28, 2025 – Jan 09, 2026" */
export function formatDateRange(start, end) {
  if (!start || !end) return '';
  const a = typeof start === 'string' ? parseISODate(start) : start;
  const b = typeof end === 'string' ? parseISODate(end) : end;
  if (a.getUTCFullYear() === b.getUTCFullYear()) {
    return `${formatMonthDay(a)} – ${formatMonthDay(b)}, ${b.getUTCFullYear()}`;
  }
  return `${formatFullDate(a)} – ${formatFullDate(b)}`;
}

/** Word-wrap into at most maxLines lines; overflow gets an ellipsis. */
export function wrapText(text, maxChars, maxLines = 2) {
  const words = String(text).trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && current) lines.push(current);

  // If there are still words left, fold the remainder into the last line with an ellipsis.
  const consumed = lines.join(' ').length;
  const rest = String(text).trim().slice(consumed).trim();
  if (rest && lines.length) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && `${last}…`.length > maxChars) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = `${last.replace(/[\s,.;:–-]+$/, '')}…`;
  }
  return lines.slice(0, maxLines);
}

export function truncate(text, maxChars) {
  const s = String(text ?? '');
  if (s.length <= maxChars) return s;
  if (maxChars <= 1) return '…';
  return `${s.slice(0, maxChars - 1).trimEnd()}…`;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hexToRgb(hex) {
  const raw = String(hex ?? '').replace('#', '').trim();
  const expanded = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  if (!/^[0-9a-f]{6}$/i.test(expanded)) return { r: 128, g: 128, b: 128 };
  return {
    r: Number.parseInt(expanded.slice(0, 2), 16),
    g: Number.parseInt(expanded.slice(2, 4), 16),
    b: Number.parseInt(expanded.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }) {
  const part = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

export function mixHex(a, b, t) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const k = clamp(t, 0, 1);
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * k,
    g: ca.g + (cb.g - ca.g) * k,
    b: ca.b + (cb.b - ca.b) * k,
  });
}

export function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * Keep text colour contrast readable on both card themes while preserving the
 * hue that identifies a programming language.
 */
export function adaptColorForTheme(hex, themeName, theme) {
  if (!/^#[0-9a-f]{6}$/i.test(String(hex ?? ''))) return theme.levels[3];
  const lum = relativeLuminance(hex);
  if (themeName === 'dark') {
    if (lum < 0.12) return mixHex(hex, theme.text, 0.42);
    if (lum > 0.62) return mixHex(hex, theme.levels[3], 0.18);
    return hex.toUpperCase();
  }
  if (lum > 0.72) return mixHex(hex, theme.levels[3], 0.22);
  if (lum < 0.05) return mixHex(hex, theme.text, 0.25);
  return hex.toUpperCase();
}
