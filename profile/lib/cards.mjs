import {
  adaptColorForTheme,
  addDays,
  clamp,
  escapeXml,
  formatBytes,
  formatDateRange,
  formatMonthDay,
  formatNumber,
  mixHex,
  mulberry32,
  round,
  shortHash,
  toISODate,
  truncate,
  wrapText,
} from './util.mjs';
import { DEFAULT_LANGUAGE_COLORS, DEFAULT_LANGUAGE_PALETTE, allocateLanguageCells } from './data.mjs';
import { renderIcon } from './icons.mjs';
import { AVATAR_SIZE, avatarCellColor } from './avatar.mjs';
import { cardBase } from './svg.mjs';

const TOTAL_CARDS = 9;
const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function txt(theme, x, y, content, options = {}) {
  const {
    size = 14,
    weight = 400,
    fill = theme.text,
    anchor = 'start',
    spacing = 0,
    opacity = 1,
    className = '',
    style = '',
  } = options;
  const attrs = [
    `x="${round(x)}"`,
    `y="${round(y)}"`,
    `font-size="${size}"`,
    `font-weight="${weight}"`,
    `fill="${fill}"`,
  ];
  if (anchor !== 'start') attrs.push(`text-anchor="${anchor}"`);
  if (spacing) attrs.push(`letter-spacing="${spacing}"`);
  if (opacity !== 1) attrs.push(`opacity="${opacity}"`);
  if (className) attrs.push(`class="${className}"`);
  if (style) attrs.push(`style="${style}"`);
  return `<text ${attrs.join(' ')}>${escapeXml(content)}</text>`;
}

/** Three tiny contribution squares used as the recurring section marker. */
function markerSquares(theme, x, y, size = 7, count = 3, gap = 1.6) {
  const colors = [theme.levels[2], theme.levels[3], theme.levels[4]];
  let out = '';
  for (let i = 0; i < count; i += 1) {
    out += `<rect x="${round(x + i * (size + gap))}" y="${round(y)}" width="${size}" height="${size}" rx="${round(size * 0.24)}" fill="${colors[i % colors.length]}"/>`;
  }
  return out;
}

function headerRow({ theme, width, label, index, left = 56, right = 56, y = 42, badge = false }) {
  const parts = [];
  parts.push(markerSquares(theme, left, y - 8.5, 7));
  parts.push(txt(theme, left + 27, y, label, { size: 12.2, weight: 700, fill: theme.muted, spacing: 2 }));
  parts.push(txt(theme, width - right, y, index, { size: 11.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1.2 }));
  if (badge) {
    const pillW = 108;
    const pillH = 22;
    const pillX = width - right - 66 - pillW;
    const pillY = y - pillH + 2;
    parts.push(`<rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="11" fill="${theme.levels[1]}" stroke="${theme.levels[3]}" stroke-width="1" stroke-opacity=".55"/>`);
    parts.push(`<rect x="${pillX + 11}" y="${pillY + 8.7}" width="4.6" height="4.6" rx="1.2" fill="${theme.levels[4]}"/>`);
    parts.push(txt(theme, pillX + 22, y, 'SAMPLE DATA', { size: 10, weight: 700, fill: theme.levels[4], spacing: 0.9 }));
  }
  return `<g>${parts.join('')}</g>`;
}

/* -------------------------------------------------------------------------- */
/* 01 · Header                                                                */
/* -------------------------------------------------------------------------- */

const PIXEL_FONT = {
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10101', '10011', '10001', '10001'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
};

function pixelWordColumns(word) {
  const chars = [...word].slice(0, 7);
  const cols = [];
  chars.forEach((ch, charIndex) => {
    const glyph = PIXEL_FONT[ch] || PIXEL_FONT['?'];
    for (let c = 0; c < 5; c += 1) {
      cols.push(glyph.map((row) => row[c] === '1'));
    }
    if (charIndex < chars.length - 1) cols.push([false, false, false, false, false, false, false]);
  });
  return cols;
}

export function buildHeader({ config, theme, themeName, avatar }) {
  const width = 1280;
  const height = 420;
  const dur = 10.8;
  const header = config.header || {};
  const name = (String(header.name || 'WORANAT').toUpperCase().replace(/[^A-Z0-9 ]/g, '') || 'WORANAT').slice(0, 7);
  const role = String(header.role || '');
  const location = String(header.location || '');

  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height));

  // Avatar frame + 60x60 wave-rendered contribution grid (full image occupies 60x48).
  const grid = AVATAR_SIZE;
  const cellSize = 4.4;
  const cellGap = 0.9;
  const pitch = cellSize + cellGap;
  const cellRadius = 1.08;
  const ax = 56;
  const ay = 42;
  const gridW = grid * pitch - cellGap;
  const frameX = ax - 10;
  const frameY = ay - 10;
  const frameSize = gridW + 20;
  parts.push(`<rect x="${frameX}" y="${frameY}" width="${round(frameSize)}" height="${round(frameSize)}" rx="24" fill="${theme.background}" stroke="${theme.border}" stroke-width="1.5"/>`);

  const shades = avatar?.shades || new Int8Array(grid * grid).fill(-1);
  const waves = Array.from({ length: 16 }, () => []);
  for (let r = 0; r < grid; r += 1) {
    for (let c = 0; c < grid; c += 1) {
      const shade = shades[r * grid + c];
      const wave = Math.min(15, Math.floor(((c / (grid - 1)) * 0.72 + (r / (grid - 1)) * 0.28) * 16));
      waves[wave].push(
        `<rect x="${round(ax + c * pitch)}" y="${round(ay + r * pitch)}" width="${cellSize}" height="${cellSize}" rx="${cellRadius}" fill="${avatarCellColor(shade, theme)}"/>`,
      );
    }
  }
  waves.forEach((cells, waveIndex) => {
    parts.push(`<g class="wave" style="--d:${(waveIndex * 0.085).toFixed(3)}s">${cells.join('')}</g>`);
  });
  const caption = avatar?.fallback ? 'GEOMETRIC FALLBACK AVATAR' : 'FULL IMAGE · 7 SHADES';
  parts.push(txt(theme, frameX + frameSize / 2, 396, caption, {
    size: 10.2,
    weight: 700,
    fill: theme.muted,
    anchor: 'middle',
    spacing: 1.6,
  }));

  // Dotted divider between portrait and identity.
  parts.push(`<line x1="402" y1="40" x2="402" y2="366" stroke="${theme.border}" stroke-width="1.5" stroke-dasharray="3 7" stroke-linecap="round"/>`);

  // Right column: kicker + index.
  parts.push(headerRow({ theme, width, label: 'GITHUB PROFILE', index: `01 / ${pad2(TOTAL_CARDS)}`, left: 438, right: 56, y: 42 }));

  // Pixel title: 5x7 glyphs on a 41x7 grid of rounded squares.
  const cols = pixelWordColumns(name);
  const titleX = 438;
  const titleY = 64;
  const titlePitch = 17;
  const pixel = 13.5;
  const titleW = Math.max(0, cols.length - 1) * titlePitch + pixel;
  const titleH = 6 * titlePitch + pixel;
  const offCells = [];
  const onCells = [];
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < cols.length; c += 1) {
      const x = titleX + c * titlePitch;
      const y = titleY + r * titlePitch;
      if (!cols[c][r]) {
        offCells.push(`<rect x="${round(x)}" y="${round(y)}" width="${pixel}" height="${pixel}" rx="3.4" fill="${theme.levels[0]}"/>`);
        continue;
      }
      const variant = (c * 3 + r * 5 + ((c * r) % 7)) % 5;
      const fill = variant === 0 ? theme.levels[3] : theme.levels[4];
      const delay = 0.22 + c * 0.032 + r * 0.004;
      onCells.push(`<rect class="px" style="--d:${delay.toFixed(3)}s" x="${round(x)}" y="${round(y)}" width="${pixel}" height="${pixel}" rx="3.4" fill="${fill}"/>`);
    }
  }
  parts.push(offCells.join(''));

  // Deterministic "random contribution graph" noise that resolves into letters.
  const rand = mulberry32(0x570a4a7);
  const noise = [];
  for (let i = 0; i < 38; i += 1) {
    const c = Math.floor(rand() * cols.length);
    const r = Math.floor(rand() * 7);
    const shade = 1 + Math.floor(rand() * 3);
    const size = pixel * (0.82 + rand() * 0.28);
    const x = titleX + c * titlePitch + (pixel - size) / 2;
    const y = titleY + r * titlePitch + (pixel - size) / 2;
    noise.push(`<rect x="${round(x)}" y="${round(y)}" width="${round(size)}" height="${round(size)}" rx="3.2" fill="${theme.levels[shade]}" opacity="${(0.45 + rand() * 0.5).toFixed(2)}"/>`);
  }
  parts.push(onCells.join(''));
  parts.push(`<g class="noise">${noise.join('')}</g>`);

  // Soft light sweep clipped to the title block.
  parts.push(`<defs><clipPath id="title-clip"><rect x="${round(titleX - 4)}" y="${round(titleY - 4)}" width="${round(titleW + 8)}" height="${round(titleH + 8)}" rx="10"/></clipPath><linearGradient id="sweep-grad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#FFD1E4" stop-opacity="0"/><stop offset="0.5" stop-color="#FFD1E4" stop-opacity="0.62"/><stop offset="1" stop-color="#FFD1E4" stop-opacity="0"/></linearGradient></defs>`);
  parts.push(`<g clip-path="url(#title-clip)"><rect class="sweep" x="${round(titleX - 140)}" y="${round(titleY - 12)}" width="112" height="${round(titleH + 24)}" fill="url(#sweep-grad)"/></g>`);

  // Role copy, wrapped to two lines.
  const roleLines = wrapText(role, 64, 2);
  const roleBaselines = roleLines.map((_, i) => 246 + i * 30);
  const barTop = roleBaselines[0] - 22;
  const barHeight = roleLines.length > 1 ? 62 : 34;
  parts.push(`<rect class="rise" style="--d:.42s" x="438" y="${barTop}" width="3.5" height="${barHeight}" rx="1.75" fill="${theme.levels[3]}"/>`);
  roleLines.forEach((line, i) => {
    parts.push(txt(theme, 454, roleBaselines[i], line, {
      size: 19,
      weight: 400,
      fill: theme.text,
      className: 'rise',
      style: `--d:${(0.46 + i * 0.1).toFixed(2)}s`,
    }));
  });

  // Rule + location.
  parts.push(`<line x1="438" y1="310" x2="1224" y2="310" stroke="${theme.border}" stroke-width="1.5"/>`);
  parts.push(`<g class="rise" style="--d:.72s">`);
  parts.push(`<rect x="438" y="332" width="15" height="15" rx="4.2" fill="${theme.levels[3]}"/><rect x="443.2" y="337.2" width="4.6" height="4.6" rx="1.2" fill="${theme.background}"/>`);
  parts.push(txt(theme, 464, 346, location.toUpperCase(), {
    size: 12.2,
    weight: 700,
    fill: theme.muted,
    spacing: 2,
  }));
  parts.push('</g>');

  parts.push('</g>');

  const title = `${name} — GitHub profile header`;
  const ariaLabel = `GitHub profile header for ${name}. ${role} Location: ${location}`;
  return {
    key: 'header',
    baseName: 'header',
    width,
    height,
    body: parts.join('\n'),
    title,
    ariaLabel,
    alt: ariaLabel,
    href: null,
  };
}

/* -------------------------------------------------------------------------- */
/* 02 · About (git log --graph)                                               */
/* -------------------------------------------------------------------------- */

export function buildAbout({ config, theme }) {
  const width = 1280;
  const height = 376;
  const dur = 10.8;
  const commits = (config.about || []).slice(0, 4).map((commit) => ({
    message: String(commit.message || ''),
    date: String(commit.date || ''),
  }));
  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height));
  parts.push(headerRow({ theme, width, label: 'ABOUT', index: `02 / ${pad2(TOTAL_CARDS)}` }));

  // Panel.
  parts.push(`<rect x="56" y="64" width="1168" height="276" rx="20" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.5"/>`);
  parts.push(`<g class="rise" style="--d:.06s">`);
  parts.push(`<text x="84" y="94" font-size="13.2" font-weight="400" fill="${theme.muted}"><tspan fill="${theme.levels[3]}" font-weight="700">$</tspan><tspan dx="10">git log --graph --oneline --decorate</tspan></text>`);
  parts.push('</g>');
  parts.push(`<line x1="80" y1="108" x2="1200" y2="108" stroke="${theme.border}" stroke-width="1.2"/>`);

  if (commits.length) {
    const centers = commits.map((_, i) => 133 + i * 54);
    const firstY = centers[0];
    const lastY = centers[centers.length - 1];
    const mainX = 106;
    const branchX = 144;

    // Commits branch rail: start on HEAD and run down through every shown row.
    parts.push(`<path class="draw" style="--d:.14s" d="M${mainX} ${firstY}V${lastY}" pathLength="1" fill="none" stroke="${theme.levels[2]}" stroke-width="2.6" stroke-linecap="round"/>`);
    if (commits.length > 1) {
      const d = `M${mainX} ${firstY} C${mainX + 22} ${firstY} ${branchX} ${firstY + 10} ${branchX} ${firstY + 24} V${lastY - 22} C${branchX} ${lastY - 6} ${mainX + 24} ${lastY} ${mainX} ${lastY}`;
      parts.push(`<path class="draw" style="--d:.34s" d="${d}" pathLength="1" fill="none" stroke="${theme.levels[2]}" stroke-width="2.2" stroke-linecap="round"/>`);
      // Small square waypoint on the branch.
      const midY = (firstY + lastY) / 2;
      parts.push(`<rect class="pop" style="--d:.62s" x="${branchX - 4}" y="${round(midY - 4)}" width="8" height="8" rx="2.2" fill="${theme.levels[1]}" stroke="${theme.levels[2]}" stroke-width="1.4"/>`);
    }

    commits.forEach((commit, i) => {
      const cy = centers[i];
      const isHead = i === 0;
      const hash = shortHash(commit.message, commit.date);
      const badge = isHead ? '(HEAD -> main)' : '';
      const badgeW = 138;
      const dateStr = commit.date;
      const dateW = dateStr.length * 9.3;
      const dateStart = 1198 - dateW;
      const messageX = 268;
      const reservedRight = (isHead ? badgeW + 28 : 0) + 18;
      const available = Math.max(220, dateStart - messageX - reservedRight);
      const msgSize = Math.min(18, Math.max(11.5, available / (Math.max(1, commit.message.length) * 0.6)));
      const msgW = commit.message.length * msgSize * 0.6;
      const badgeX = messageX + msgW + 14;

      parts.push(`<g class="pop" style="--d:${(0.16 + i * 0.12).toFixed(2)}s">`);
      if (isHead) parts.push(`<rect x="${mainX - 13}" y="${cy - 13}" width="26" height="26" rx="8" fill="none" stroke="${theme.levels[3]}" stroke-width="1.5" opacity=".5"/>`);
      parts.push(`<rect x="${mainX - 7}" y="${cy - 7}" width="14" height="14" rx="4.2" fill="${isHead ? theme.levels[4] : theme.levels[3]}"/>`);
      parts.push('</g>');

      parts.push(`<g class="rise" style="--d:${(0.2 + i * 0.12).toFixed(2)}s">`);
      parts.push(txt(theme, 184, cy + 5, hash, { size: 15, weight: 700, fill: theme.levels[4], spacing: 0.3 }));
      parts.push(txt(theme, messageX, cy + 5, commit.message, { size: msgSize, weight: 400, fill: theme.text }));
      if (isHead) {
        parts.push(`<rect x="${round(badgeX)}" y="${cy - 14}" width="${badgeW}" height="28" rx="8" fill="${theme.levels[4]}"/>`);
        parts.push(txt(theme, badgeX + badgeW / 2, cy + 5, badge, { size: 14, weight: 700, fill: theme.background, anchor: 'middle' }));
      }
      parts.push(txt(theme, 1198, cy + 5, dateStr, { size: 15.5, weight: 400, fill: theme.muted, anchor: 'end' }));
      parts.push('</g>');
    });
  } else {
    parts.push(txt(theme, 640, 210, 'NO COMMITS CONFIGURED', { size: 14, weight: 700, fill: theme.muted, anchor: 'middle', spacing: 2 }));
  }

  parts.push('</g>');
  const title = 'About — recent commits';
  const ariaLabel = commits.length
    ? `Git log for ${config.header?.name || config.username}: ${commits.map((c, i) => `${c.message}${i === 0 ? ' (HEAD -> main)' : ''}, ${c.date}`).join('; ')}.`
    : 'Git log with no commits configured.';
  return { key: 'about', baseName: 'about', width, height, body: parts.join('\n'), title, ariaLabel, alt: ariaLabel, href: null };
}

/* -------------------------------------------------------------------------- */
/* 03 · Stack                                                                 */
/* -------------------------------------------------------------------------- */

export function buildStack({ config, theme }) {
  const width = 1280;
  const height = 360;
  const dur = 10.8;
  const tools = (config.stack || []).slice(0, 16);
  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height));
  parts.push(headerRow({ theme, width, label: 'STACK', index: `03 / ${pad2(TOTAL_CARDS)}` }));

  const cols = 8;
  const gapX = 12;
  const gapY = 14;
  const tileW = (1168 - gapX * (cols - 1)) / cols;
  const tileH = 116;
  const startX = 56;
  const startY = 72;
  const iconColor = theme.levels[4];

  tools.forEach((tool, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = startX + col * (tileW + gapX);
    const y = startY + row * (tileH + gapY);
    const cx = x + tileW / 2;
    const delay = 0.08 + i * 0.07;

    // Static socket underneath the flipping front face.
    parts.push(`<rect x="${round(x)}" y="${round(y)}" width="${round(tileW)}" height="${tileH}" rx="16" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.5" stroke-dasharray="4 5" opacity=".75"/>`);

    parts.push(`<g class="flip" style="--d:${delay.toFixed(2)}s">`);
    parts.push(`<rect x="${round(x)}" y="${round(y)}" width="${round(tileW)}" height="${tileH}" rx="16" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.5"/>`);
    parts.push(txt(theme, x + 12, y + 19, pad2(i + 1), { size: 9.6, weight: 700, fill: theme.muted, spacing: 0.8 }));
    parts.push(`<rect x="${round(x + tileW - 20)}" y="${round(y + 13)}" width="5" height="5" rx="1.4" fill="${theme.levels[2]}"/><rect x="${round(x + tileW - 13)}" y="${round(y + 13)}" width="5" height="5" rx="1.4" fill="${theme.levels[4]}"/>`);
    parts.push(renderIcon(tool.icon || tool.name, { x: cx - 18, y: y + 17, size: 36, color: iconColor }));
    parts.push(txt(theme, cx, y + 91, tool.name, { size: 13.4, weight: 700, fill: theme.text, anchor: 'middle' }));
    parts.push('</g>');
  });

  parts.push('</g>');
  const names = tools.map((t) => t.name).join(', ');
  const ariaLabel = `Technology stack with ${tools.length} tools: ${names}.`;
  return { key: 'stack', baseName: 'stack', width, height, body: parts.join('\n'), title: 'Stack', ariaLabel, alt: ariaLabel, href: null };
}

/* -------------------------------------------------------------------------- */
/* 04 · Stats (half width)                                                    */
/* -------------------------------------------------------------------------- */

export function buildStats({ data, theme, isSample }) {
  const width = 630;
  const height = 440;
  const dur = 10.8;
  const stats = data.stats;
  const items = [
    { key: 'commits', label: 'COMMITS', value: stats.commits },
    { key: 'pullRequests', label: 'PULL REQUESTS', value: stats.pullRequests },
    { key: 'issues', label: 'ISSUES', value: stats.issues },
    { key: 'stars', label: 'STARS', value: stats.stars },
    { key: 'repos', label: 'REPOS', value: stats.repos },
  ];
  const maxValue = Math.max(...items.map((item) => item.value), 0);
  const blocksFor = (value) => {
    if (value <= 0 || maxValue <= 0) return 0;
    const scaled = Math.ceil((5 * Math.log10(1 + value)) / Math.log10(1 + maxValue));
    return clamp(scaled, 1, 5);
  };

  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height));
  parts.push(headerRow({ theme, width, label: 'STATS', index: `04 / ${pad2(TOTAL_CARDS)}`, left: 44, right: 44, y: 42, badge: isSample }));

  parts.push('<defs><clipPath id="stats-clip"><rect x="24" y="80" width="582" height="288"/></clipPath></defs>');
  parts.push(`<line x1="44" y1="356" x2="586" y2="356" stroke="${theme.border}" stroke-width="1.5"/>`);

  const centers = [95, 205, 315, 425, 535];
  const baseline = 356;
  const block = 34;
  const gap = 6;
  const pitch = block + gap;

  parts.push('<g clip-path="url(#stats-clip)">');
  items.forEach((item, ti) => {
    const cx = centers[ti];
    const count = blocksFor(item.value);
    const baseDelay = 0.14 + ti * 0.09;
    const towerTop = count > 0
      ? baseline - ((count - 1) * pitch + block)
      : baseline - block;

    if (count === 0) {
      parts.push(`<rect x="${cx - block / 2}" y="${towerTop}" width="${block}" height="${block}" rx="8" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.5" stroke-dasharray="4 4"/>`);
    } else {
      for (let bi = 0; bi < count; bi += 1) {
        const y = baseline - bi * pitch - block;
        const fill = bi >= 4 ? theme.levels[4] : bi >= 2 ? theme.levels[3] : theme.levels[2];
        const delay = baseDelay + bi * 0.085;
        parts.push(`<g class="drop" style="--d:${delay.toFixed(3)}s"><rect x="${cx - block / 2}" y="${y}" width="${block}" height="${block}" rx="8" fill="${fill}"/></g>`);
      }
    }

    const valueStr = formatNumber(item.value);
    const numSize = Math.max(16, Math.min(28, 92 / (valueStr.length * 0.6)));
    const numDelay = baseDelay + Math.max(1, count) * 0.085;
    parts.push(txt(theme, cx, towerTop - 12, valueStr, {
      size: numSize,
      weight: 700,
      fill: item.value > 0 ? theme.text : theme.muted,
      anchor: 'middle',
      className: 'rise',
      style: `--d:${numDelay.toFixed(3)}s`,
    }));
  });
  parts.push('</g>');

  items.forEach((item, ti) => {
    parts.push(txt(theme, centers[ti], 384, item.label, {
      size: 11.2,
      weight: 700,
      fill: theme.muted,
      anchor: 'middle',
      spacing: 0.8,
    }));
  });

  // Footer line.
  parts.push(txt(theme, 44, 418, 'LOG SCALE · 5 STEPS MAX', { size: 10.2, weight: 700, fill: theme.muted, spacing: 1.3 }));
  if (!isSample && data.fetchedAt) {
    const updated = formatMonthDay(new Date(data.fetchedAt)).toUpperCase();
    parts.push(txt(theme, 586, 418, `UPDATED ${updated}`, { size: 10.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1.3 }));
  }

  parts.push('</g>');
  const ariaLabel = `GitHub statistics: ${formatNumber(stats.commits)} commits, ${formatNumber(stats.pullRequests)} pull requests, ${formatNumber(stats.issues)} issues, ${formatNumber(stats.stars)} stars, ${formatNumber(stats.repos)} repositories.${isSample ? ' Sample data.' : ''}`;
  return { key: 'stats', baseName: 'stats', width, height, body: parts.join('\n'), title: 'GitHub stats', ariaLabel, alt: ariaLabel, href: null };
}

/* -------------------------------------------------------------------------- */
/* 05 · Languages (half width)                                                */
/* -------------------------------------------------------------------------- */

export function buildLanguages({ config, data, theme, themeName, isSample }) {
  const width = 630;
  const height = 440;
  const dur = 10.8;
  const entries = allocateLanguageCells(data.languages, { maxEntries: 7, cells: 100 });
  const otherColor = theme.muted;
  const languagePalette = config.languagePalette?.length ? config.languagePalette : DEFAULT_LANGUAGE_PALETTE;
  const colorFor = (entry, index) => {
    if (entry.other) return otherColor;
    const raw = languagePalette[index % languagePalette.length] || DEFAULT_LANGUAGE_COLORS[entry.name] || theme.levels[3];
    return adaptColorForTheme(raw, themeName, theme);
  };

  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height));
  parts.push(headerRow({ theme, width, label: 'LANGUAGES', index: `05 / ${pad2(TOTAL_CARDS)}`, left: 44, right: 44, y: 42, badge: isSample }));

  const gridX = 44;
  const gridY = 90;
  const cell = 22;
  const gap = 4;
  const pitch = cell + gap;

  // 100 empty sockets (10x10 = 1% per cell).
  for (let i = 0; i < 100; i += 1) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    parts.push(`<rect x="${gridX + col * pitch}" y="${gridY + row * pitch}" width="${cell}" height="${cell}" rx="5" fill="${theme.levels[0]}"/>`);
  }

  // Filled cells appear one by one in reading order.
  let cellIndex = 0;
  entries.forEach((entry, entryIndex) => {
    const fill = colorFor(entry, entryIndex);
    for (let k = 0; k < entry.cells; k += 1) {
      const col = cellIndex % 10;
      const row = Math.floor(cellIndex / 10);
      const delay = 0.16 + cellIndex * 0.012;
      parts.push(`<rect class="pop" style="--d:${delay.toFixed(3)}s" x="${gridX + col * pitch}" y="${gridY + row * pitch}" width="${cell}" height="${cell}" rx="5" fill="${fill}"/>`);
      cellIndex += 1;
    }
  });

  // Legend (up to 6 languages + Other).
  if (entries.length) {
    entries.forEach((entry, i) => {
      const baseline = 110 + i * 35;
      const fill = colorFor(entry, i);
      const name = truncate(entry.name, 21);
      const nameX = 346;
      const pct = `${entry.cells}%`;
      const nameW = name.length * 8.1;
      const pctW = pct.length * 8.1;
      const leaderStart = nameX + nameW + 9;
      const leaderEnd = 586 - pctW - 9;
      parts.push(`<g class="rise" style="--d:${(0.1 + i * 0.07).toFixed(2)}s">`);
      parts.push(`<rect x="326" y="${baseline - 11.5}" width="12" height="12" rx="3.4" fill="${fill}"/>`);
      parts.push(txt(theme, nameX, baseline, name, { size: 13.5, weight: 700, fill: theme.text }));
      if (leaderEnd - leaderStart > 10) {
        parts.push(`<line x1="${round(leaderStart)}" y1="${baseline - 4.5}" x2="${round(leaderEnd)}" y2="${baseline - 4.5}" stroke="${theme.border}" stroke-width="1.4" stroke-dasharray="1 5" stroke-linecap="round"/>`);
      }
      parts.push(txt(theme, 586, baseline, pct, { size: 13.5, weight: 700, fill: theme.text, anchor: 'end' }));
      parts.push('</g>');
    });
  } else {
    parts.push(txt(theme, 456, 210, 'NO LANGUAGE DATA', { size: 13, weight: 700, fill: theme.muted, anchor: 'middle', spacing: 1.4 }));
  }

  parts.push(txt(theme, 44, 418, '10 × 10 GRID · 1 CELL = 1%', { size: 10.2, weight: 700, fill: theme.muted, spacing: 1.2 }));
  if (data.totalBytes > 0) {
    parts.push(txt(theme, 586, 418, `${formatBytes(data.totalBytes)} OF CODE`, { size: 10.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1.2 }));
  }

  parts.push('</g>');
  const summary = entries.length
    ? entries.map((e) => `${e.name} ${e.cells}%`).join(', ')
    : 'no language data';
  const ariaLabel = `Most-used programming languages by code size: ${summary}.${isSample ? ' Sample data.' : ''}`;
  return { key: 'languages', baseName: 'languages', width, height, body: parts.join('\n'), title: 'Languages', ariaLabel, alt: ariaLabel, href: null };
}

/* -------------------------------------------------------------------------- */
/* 06 · Contribution streak (full width)                                      */
/* -------------------------------------------------------------------------- */

export function buildStreak({ data, theme, isSample }) {
  const width = 1280;
  const height = 336;
  const dur = 10.8;
  const weeks = data.contributions.weeks || [];
  const hasCalendar = weeks.length > 0;
  const nWeeks = hasCalendar ? Math.max(weeks.length, 1) : 53;

  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height));
  parts.push(headerRow({ theme, width, label: 'CONTRIBUTION STREAK', index: `06 / ${pad2(TOTAL_CARDS)}`, left: 56, right: 56, y: 42, badge: isSample }));

  // Graph geometry: fit the available 793px width.
  const graphX = 56;
  const graphY = 96;
  const maxGraphW = 793;
  const pitch = Math.max(9, Math.floor((maxGraphW + 2) / nWeeks));
  const cell = pitch - 2;
  const radius = round(cell * 0.24, 2);
  const graphW = nWeeks * pitch - 2;
  const graphH = 7 * pitch - 2;

  const positions = new Map();
  const weekDays = [];
  let activeDays = 0;
  let totalDays = 0;
  weeks.forEach((week, col) => {
    for (const day of week.days || []) {
      positions.set(day.date, { col, row: clamp(Number(day.weekday) || 0, 0, 6) });
      weekDays.push({ ...day, col });
      totalDays += 1;
      if (day.count > 0) activeDays += 1;
    }
  });

  // Month labels above the calendar.
  if (hasCalendar) {
    // Prefer the week containing the 1st of each month. The leading partial
    // month gets a label only when it will not collide with the first full month.
    const labels = [];
    weeks.forEach((week, col) => {
      const days = week.days || [];
      const dayOne = days.find((d) => d.date.endsWith('-01'));
      if (dayOne) {
        const month = Number(dayOne.date.slice(5, 7)) - 1;
        labels.push({ col, label: MONTHS_SHORT[clamp(month, 0, 11)] });
      }
    });
    if (!labels.length || labels[0].col > 2) {
      const firstDay = weeks.find((week) => (week.days || []).length)?.days?.[0];
      if (firstDay) {
        const month = Number(firstDay.date.slice(5, 7)) - 1;
        labels.unshift({ col: 0, label: MONTHS_SHORT[clamp(month, 0, 11)] });
      }
    }
    for (const { col, label } of labels) {
      const nearEnd = col >= nWeeks - 2;
      const x = nearEnd ? graphX + graphW : graphX + col * pitch + cell / 2;
      parts.push(txt(theme, x, 86, label, {
        size: 10.2,
        weight: 700,
        fill: theme.muted,
        anchor: nearEnd ? 'end' : 'middle',
        spacing: 1,
      }));
    }
  }

  // Muted heat colours keep the longest-streak highlight dominant.
  const heat = [
    theme.levels[0],
    theme.levels[1],
    mixHex(theme.levels[1], theme.levels[2], 0.55),
    theme.levels[2],
    mixHex(theme.levels[2], theme.levels[3], 0.55),
  ];

  // Base calendar cells in left-to-right waves.
  const waveCount = 12;
  const waves = Array.from({ length: waveCount }, () => []);
  if (hasCalendar) {
    weeks.forEach((week, col) => {
      for (const day of week.days || []) {
        const row = clamp(Number(day.weekday) || 0, 0, 6);
        const wave = Math.min(waveCount - 1, Math.floor(((col / Math.max(1, nWeeks - 1)) * 0.78 + (row / 6) * 0.22) * waveCount));
        const fill = heat[clamp(Number(day.level) || 0, 0, 4)];
        waves[wave].push(`<rect x="${graphX + col * pitch}" y="${graphY + row * pitch}" width="${cell}" height="${cell}" rx="${radius}" fill="${fill}"/>`);
      }
    });
  } else {
    for (let col = 0; col < nWeeks; col += 1) {
      for (let row = 0; row < 7; row += 1) {
        const wave = Math.min(waveCount - 1, Math.floor(((col / Math.max(1, nWeeks - 1)) * 0.78 + (row / 6) * 0.22) * waveCount));
        waves[wave].push(`<rect x="${graphX + col * pitch}" y="${graphY + row * pitch}" width="${cell}" height="${cell}" rx="${radius}" fill="${theme.levels[0]}"/>`);
      }
    }
  }
  waves.forEach((cells, waveIndex) => {
    parts.push(`<g class="wave" style="--d:${(waveIndex * 0.06).toFixed(3)}s">${cells.join('')}</g>`);
  });

  // Longest streak: overlay bright squares one day at a time.
  const longest = data.streak?.longest || { length: 0, start: null, end: null };
  if (hasCalendar && longest.length > 0 && longest.start && longest.end) {
    const step = longest.length > 1 ? Math.min(0.045, 1.0 / (longest.length - 1)) : 0;
    let cursor = parseDateUTC(longest.start);
    for (let i = 0; i < longest.length; i += 1) {
      const iso = toISODate(cursor);
      const pos = positions.get(iso);
      if (pos) {
        const delay = 0.78 + i * step;
        parts.push(`<g class="hl" style="--d:${delay.toFixed(3)}s"><rect x="${graphX + pos.col * pitch}" y="${graphY + pos.row * pitch}" width="${cell}" height="${cell}" rx="${radius}" fill="${theme.levels[4]}"/></g>`);
      }
      cursor = addDays(cursor, 1);
    }
  }

  // Highlight caption + activity legend.
  const legendY = 236;
  parts.push(`<rect class="pop" style="--d:.25s" x="56" y="${legendY - 11}" width="10" height="10" rx="2.8" fill="${theme.levels[4]}"/>`);
  parts.push(txt(theme, 74, legendY, 'LONGEST STREAK HIGHLIGHTED DAY BY DAY', { size: 10.2, weight: 700, fill: theme.muted, spacing: 1.25 }));
  {
    const right = graphX + graphW;
    const wordW = 4 * 7.1;
    let cursor = right;
    parts.push(txt(theme, cursor, legendY, 'MORE', { size: 10.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1 }));
    cursor -= wordW + 8;
    for (let i = 4; i >= 0; i -= 1) {
      cursor -= 10;
      parts.push(`<rect x="${round(cursor)}" y="${legendY - 11}" width="10" height="10" rx="2.8" fill="${heat[i]}"/>`);
      cursor -= 4;
    }
    cursor -= 4;
    parts.push(txt(theme, cursor, legendY, 'LESS', { size: 10.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1 }));
  }

  // Three compact summary tiles under the calendar.
  const currentTotal = data.contributions.total || 0;
  const avg = totalDays > 0 ? currentTotal / totalDays : 0;
  const best = data.contributions.bestDay;
  const summary = [
    { label: 'ACTIVE DAYS', value: `${formatNumber(activeDays)} / ${formatNumber(totalDays || 365)} DAYS` },
    { label: 'PEAK DAY', value: best ? `${formatNumber(best.count)} CONTRIBUTIONS · ${formatMonthDay(best.date).toUpperCase()}` : 'NO ACTIVITY' },
    { label: 'DAILY AVERAGE', value: `${avg.toFixed(1)} CONTRIBUTIONS / DAY` },
  ];
  summary.forEach((item, i) => {
    const x = 56 + i * 268.5;
    const y = 254;
    const w = 256;
    const h = 58;
    parts.push(`<rect x="${round(x)}" y="${y}" width="${w}" height="${h}" rx="12" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.2"/>`);
    parts.push(`<g class="rise" style="--d:${(0.5 + i * 0.08).toFixed(2)}s">`);
    parts.push(txt(theme, x + 14, y + 20, item.label, { size: 9.8, weight: 700, fill: theme.muted, spacing: 1.2 }));
    parts.push(txt(theme, x + 14, y + 42, item.value, { size: 13.2, weight: 700, fill: theme.text }));
    parts.push('</g>');
  });

  // Side panel: total, current streak, longest streak.
  const tileX = 884;
  const tileW = 340;
  const tileH = 74;
  const totalTileY = 72;
  const currentTileY = 155;
  const longestTileY = 238;

  // Total contributions.
  parts.push(`<rect x="${tileX}" y="${totalTileY}" width="${tileW}" height="${tileH}" rx="16" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.4"/>`);
  parts.push(`<g class="rise" style="--d:.12s">`);
  parts.push(txt(theme, tileX + 18, totalTileY + 23, 'TOTAL CONTRIBUTIONS', { size: 10.2, weight: 700, fill: theme.muted, spacing: 1.3 }));
  parts.push(txt(theme, tileX + 18, totalTileY + 57, formatNumber(currentTotal), { size: 32, weight: 700, fill: theme.text }));
  parts.push(txt(theme, tileX + tileW - 18, totalTileY + 57, 'LAST 12 MONTHS', { size: 10.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1 }));
  parts.push('</g>');

  // Current streak.
  const current = data.streak?.current || { length: 0, start: null, end: null };
  parts.push(`<rect x="${tileX}" y="${currentTileY}" width="${tileW}" height="${tileH}" rx="16" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.4"/>`);
  parts.push(`<g class="rise" style="--d:.27s">`);
  parts.push(txt(theme, tileX + 18, currentTileY + 23, 'CURRENT STREAK', { size: 10.2, weight: 700, fill: theme.muted, spacing: 1.3 }));
  const currentNum = formatNumber(current.length);
  parts.push(txt(theme, tileX + 18, currentTileY + 57, currentNum, { size: 26, weight: 700, fill: current.length > 0 ? theme.text : theme.muted }));
  parts.push(txt(theme, tileX + 18 + currentNum.length * 15.6 + 8, currentTileY + 57, current.length === 1 ? 'DAY' : 'DAYS', { size: 12.2, weight: 700, fill: theme.muted, spacing: 0.6 }));
  parts.push(txt(theme, tileX + tileW - 18, currentTileY + 57, current.length > 0 ? formatDateRange(current.start, current.end) : 'NO ACTIVE STREAK', { size: 10.2, weight: 400, fill: theme.muted, anchor: 'end' }));
  parts.push('</g>');

  // Longest streak (highlight tile).
  parts.push(`<rect x="${tileX}" y="${longestTileY}" width="${tileW}" height="${tileH}" rx="16" fill="${theme.levels[0]}" stroke="${theme.levels[3]}" stroke-width="1.5" stroke-opacity=".7"/>`);
  parts.push(`<g class="rise" style="--d:.42s">`);
  parts.push(txt(theme, tileX + 18, longestTileY + 23, 'LONGEST STREAK', { size: 10.2, weight: 700, fill: theme.levels[4], spacing: 1.3 }));
  const longestNum = formatNumber(longest.length);
  parts.push(txt(theme, tileX + 18, longestTileY + 57, longestNum, { size: 26, weight: 700, fill: theme.levels[4] }));
  parts.push(txt(theme, tileX + 18 + longestNum.length * 15.6 + 8, longestTileY + 57, longest.length === 1 ? 'DAY' : 'DAYS', { size: 12.2, weight: 700, fill: theme.levels[4], spacing: 0.6, opacity: 0.85 }));
  parts.push(txt(theme, tileX + tileW - 18, longestTileY + 57, longest.length > 0 ? formatDateRange(longest.start, longest.end) : 'NO ACTIVE STREAK', { size: 10.2, weight: 400, fill: theme.muted, anchor: 'end' }));
  parts.push('</g>');

  parts.push('</g>');

  const ariaLabel = `Contribution calendar for the last year: ${formatNumber(currentTotal)} contributions across ${formatNumber(activeDays)} active days, current streak ${formatNumber(current.length)} days, longest streak ${formatNumber(longest.length)} days.${isSample ? ' Sample data.' : ''}`;
  return { key: 'streak', baseName: 'streak', width, height, body: parts.join('\n'), title: 'Contribution streak', ariaLabel, alt: ariaLabel, href: null };
}

function parseDateUTC(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

/* -------------------------------------------------------------------------- */
/* 07 · Projects heading + project cards                                      */
/* -------------------------------------------------------------------------- */

export function buildProjectsHeading({ config, theme }) {
  const width = 1280;
  const height = 128;
  const dur = 10.8;
  const count = (config.projects || []).length;
  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height, 26));

  // 2x2 contribution block cluster.
  const sq = 22;
  const sx = 56;
  const sy = 42;
  const colors = [theme.levels[1], theme.levels[2], theme.levels[3], theme.levels[4]];
  let idx = 0;
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 2; c += 1) {
      parts.push(`<rect class="pop" style="--d:${(0.05 + idx * 0.07).toFixed(2)}s" x="${sx + c * (sq + 4)}" y="${sy + r * (sq + 4)}" width="${sq}" height="${sq}" rx="6" fill="${colors[idx]}"/>`);
      idx += 1;
    }
  }

  parts.push(txt(theme, 120, 36, 'OPEN SOURCE', { size: 11.4, weight: 700, fill: theme.muted, spacing: 2 }));
  parts.push(txt(theme, 1224, 36, `07 / ${pad2(TOTAL_CARDS)}`, { size: 11.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1.2 }));
  parts.push(txt(theme, 120, 86, 'PROJECTS', {
    size: 34,
    weight: 700,
    fill: theme.text,
    spacing: 2.4,
    className: 'rise',
    style: '--d:.12s',
  }));
  parts.push(txt(theme, 326, 84, `${count === 1 ? 'ONE' : count === 2 ? 'TWO' : count === 3 ? 'THREE' : count === 4 ? 'FOUR' : String(count)} SELECTED ${count === 1 ? 'BUILD' : 'BUILDS'}`, {
    size: 12.4,
    weight: 700,
    fill: theme.muted,
    spacing: 1.8,
    className: 'rise',
    style: '--d:.22s',
  }));

  parts.push('</g>');
  const ariaLabel = `Projects — ${count} selected ${count === 1 ? 'build' : 'builds'}.`;
  return { key: 'projects-heading', baseName: 'projects-heading', width, height, body: parts.join('\n'), title: 'Projects', ariaLabel, alt: ariaLabel, href: null };
}

export function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';
}

export function buildProject({ project, index, total, config, theme, themeName }) {
  const width = 630;
  const height = 224;
  const dur = 10.8;
  const pad = 36;
  const rightEdge = width - pad;
  const name = String(project.name || 'Untitled project');
  const description = String(project.description || '');
  const language = String(project.language || '');
  const tags = (project.tags || []).map((t) => String(t)).filter(Boolean).slice(0, 5);

  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height, 26));

  // Kicker + index.
  parts.push(markerSquares(theme, pad, 26.5, 6, 3, 1.4));
  parts.push(txt(theme, pad + 23, 34, 'REPOSITORY', { size: 10.2, weight: 700, fill: theme.muted, spacing: 1.5 }));
  parts.push(txt(theme, rightEdge, 34, `REPO ${pad2(index + 1)} / ${pad2(total)}`, { size: 10.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1.3 }));

  // Repo name + tiny external-link tile.
  const nameSize = Math.max(14, Math.min(23, (rightEdge - pad - 34) / (Math.max(1, name.length) * 0.6)));
  parts.push(txt(theme, pad, 78, name, {
    size: nameSize,
    weight: 700,
    fill: theme.text,
    className: 'rise',
    style: '--d:.06s',
  }));
  parts.push(`<g class="pop" style="--d:.32s"><rect x="${rightEdge - 22}" y="54" width="22" height="22" rx="7" fill="${theme.levels[1]}"/><path d="M${rightEdge - 16} 69l9-9M${rightEdge - 13} 60h6v6" fill="none" stroke="${theme.levels[4]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`);

  // Description (1 sentence, wrapped to two lines max).
  const lines = wrapText(description, 58, 2);
  lines.forEach((line, i) => {
    parts.push(txt(theme, pad, 112 + i * 20, line, {
      size: 15,
      weight: 400,
      fill: theme.muted,
      className: 'rise',
      style: `--d:${(0.16 + i * 0.06).toFixed(2)}s`,
    }));
  });

  // Divider draws across the card.
  parts.push(`<path class="draw" style="--d:.26s" d="M${pad} 158H${rightEdge}" pathLength="1" fill="none" stroke="${theme.border}" stroke-width="1.5" stroke-linecap="round"/>`);

  // Main language dot + label.
  const rawLangColor = config.languageColors?.[language] || DEFAULT_LANGUAGE_COLORS[language] || theme.levels[3];
  const langColor = adaptColorForTheme(rawLangColor, themeName, theme);
  parts.push(`<g class="pop" style="--d:.44s"><rect x="${pad}" y="186" width="11" height="11" rx="3.2" fill="${langColor}"/></g>`);
  parts.push(txt(theme, pad + 19, 196, language, { size: 13.4, weight: 700, fill: theme.text, className: 'pop', style: '--d:.46s' }));

  // Tag pills, right aligned on the bottom row.
  const tagSize = 11.4;
  const charW = tagSize * 0.6 + 0.5;
  const pillH = 25;
  const pillGap = 7;
  const pillPadX = 9;
  const tagBudget = rightEdge - pad - Math.max(72, language.length * 8.2 + 30);
  const visibleTags = [];
  let usedTagWidth = 0;
  for (const tag of tags) {
    const width = round(tag.length * charW + pillPadX * 2, 1);
    const extra = visibleTags.length ? pillGap + width : width;
    if (usedTagWidth + extra > tagBudget && visibleTags.length) break;
    visibleTags.push(tag);
    usedTagWidth += extra;
  }
  const pillWs = visibleTags.map((tag) => round(tag.length * charW + pillPadX * 2, 1));
  const totalPills = pillWs.reduce((sum, w) => sum + w, 0) + Math.max(0, visibleTags.length - 1) * pillGap;
  let pillX = rightEdge - totalPills;
  visibleTags.forEach((tag, i) => {
    const w = pillWs[i];
    const delay = 0.5 + i * 0.07;
    parts.push(`<g class="pop" style="--d:${delay.toFixed(2)}s">`);
    parts.push(`<rect x="${round(pillX)}" y="179.5" width="${w}" height="${pillH}" rx="8" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.2"/>`);
    parts.push(txt(theme, pillX + w / 2, 196, tag, { size: tagSize, weight: 700, fill: theme.text, anchor: 'middle', spacing: 0.5 }));
    parts.push('</g>');
    pillX += w + pillGap;
  });

  parts.push('</g>');

  const baseName = `project-${pad2(index + 1)}-${slugify(name)}`;
  const ariaLabel = `${name} — ${description}. Main language ${language}.${tags.length ? ` Tags: ${tags.join(', ')}.` : ''}`;
  return {
    key: `project-${index + 1}`,
    baseName,
    width,
    height,
    body: parts.join('\n'),
    title: `${name} — project card`,
    ariaLabel,
    alt: ariaLabel,
    href: project.url || null,
  };
}

/* -------------------------------------------------------------------------- */
/* 08 · Link buttons                                                          */
/* -------------------------------------------------------------------------- */

export function deriveLinkHandle(link) {
  const explicit = String(link.handle || '').trim();
  if (explicit) return explicit;
  const url = String(link.url || '').trim();
  if (url.toLowerCase().startsWith('mailto:')) return url.slice(7).split('?')[0];
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${host}${path}` || host;
  } catch {
    return url.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
  }
}

export function buildLink({ link, index, total, theme, ordinal }) {
  const width = 360;
  const height = 156;
  const dur = 10.8;
  const label = String(link.label || link.id || 'Link');
  const handle = truncate(deriveLinkHandle(link), 22);
  const icon = link.icon || link.id || label;
  const iconColor = theme.levels[4];

  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height, 24));

  // Kicker markers + small index.
  const markerX = 28;
  const markerY = 22;
  [theme.levels[2], theme.levels[3], theme.levels[4]].forEach((fill, i) => {
    parts.push(`<rect x="${markerX + i * 8}" y="${markerY}" width="6.2" height="6.2" rx="1.6" fill="${fill}"/>`);
  });
  parts.push(txt(theme, width - 28, 29, `08.${ordinal}`, { size: 10.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1.2 }));

  // Icon tile.
  parts.push(`<g class="pop" style="--d:.05s">`);
  parts.push(`<rect x="28" y="42" width="68" height="68" rx="18" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.5"/>`);
  parts.push(renderIcon(icon, { x: 44, y: 58, size: 36, color: iconColor }));
  parts.push('</g>');

  // Label + handle.
  parts.push(txt(theme, 116, 78, label, {
    size: 26,
    weight: 700,
    fill: theme.text,
    className: 'rise',
    style: '--d:.14s',
  }));
  parts.push(txt(theme, 116, 102, handle, {
    size: 12.2,
    weight: 400,
    fill: theme.muted,
    className: 'rise',
    style: '--d:.24s',
  }));

  // External-link arrow tile.
  parts.push(`<g class="pop" style="--d:.34s">`);
  parts.push(`<rect x="310" y="66" width="24" height="24" rx="8" fill="${theme.levels[0]}" stroke="${theme.border}" stroke-width="1.2"/>`);
  parts.push(`<path d="M317 82l10-10M319 72h8v8" fill="none" stroke="${iconColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
  parts.push('</g>');

  parts.push('</g>');
  const baseName = `link-${slugify(link.id || label)}`;
  const ariaLabel = `${label} link — ${handle}.`;
  return {
    key: `link-${link.id || label}`,
    baseName,
    width,
    height,
    body: parts.join('\n'),
    title: `${label} — link card`,
    ariaLabel,
    alt: ariaLabel,
    href: link.url,
    linkLabel: label,
    linkHandle: handle,
  };
}

/* -------------------------------------------------------------------------- */
/* 09 · Footer                                                                */
/* -------------------------------------------------------------------------- */

export function buildFooter({ theme }) {
  const width = 1280;
  const height = 224;
  const dur = 10.8;
  const parts = [];
  parts.push(`<g style="--dur:${dur}s">`);
  parts.push(cardBase(theme, width, height));

  // Kicker row.
  parts.push(headerRow({ theme, width, label: 'TERMINAL', index: `09 / ${pad2(TOTAL_CARDS)}` }));

  // Command.
  parts.push(`<g class="rise" style="--d:.05s">`);
  parts.push(txt(theme, 56, 98, '$', { size: 30, weight: 700, fill: theme.levels[3] }));
  parts.push(txt(theme, 86, 98, 'git push origin main', { size: 30, weight: 700, fill: theme.text }));
  parts.push('</g>');
  parts.push(txt(theme, 1224, 96, 'BRANCH · MAIN', { size: 11.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1.5, className: 'fade', style: '--d:.25s' }));

  // Square progress strip: 60 sockets + 60 sequential fills.
  const barCount = 60;
  const barX = 56;
  const barY = 122;
  const barW = 1168;
  const barGap = 4;
  const barCell = (barW - barGap * (barCount - 1)) / barCount;
  for (let i = 0; i < barCount; i += 1) {
    const x = barX + i * (barCell + barGap);
    parts.push(`<rect x="${round(x)}" y="${barY}" width="${round(barCell)}" height="${round(barCell)}" rx="4" fill="${theme.levels[0]}"/>`);
  }
  for (let i = 0; i < barCount; i += 1) {
    const x = barX + i * (barCell + barGap);
    const delay = 0.28 + i * 0.012;
    parts.push(`<rect class="barfill" style="--d:${delay.toFixed(3)}s" x="${round(x)}" y="${barY}" width="${round(barCell)}" height="${round(barCell)}" rx="4" fill="${theme.levels[4]}"/>`);
  }

  // Status line, arriving after the bar is complete.
  parts.push(`<g class="rise" style="--d:1.32s">`);
  parts.push(`<rect x="56" y="170" width="24" height="24" rx="8" fill="${theme.levels[4]}"/>`);
  parts.push(`<path d="M62 182.5l3.6 3.6 7.4-8.2" fill="none" stroke="${theme.background}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`);
  parts.push(txt(theme, 92, 190, 'Everything up-to-date', { size: 22, weight: 700, fill: theme.text }));
  parts.push('</g>');
  parts.push(txt(theme, 1224, 189, 'WORKING TREE CLEAN', { size: 11.2, weight: 700, fill: theme.muted, anchor: 'end', spacing: 1.4, className: 'fade', style: '--d:1.44s' }));

  parts.push('</g>');
  const ariaLabel = 'Terminal footer: git push origin main, the square progress bar fills completely, then reports Everything up-to-date.';
  return { key: 'footer', baseName: 'footer', width, height, body: parts.join('\n'), title: 'git push origin main — up to date', ariaLabel, alt: ariaLabel, href: null };
}
