#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig, loadProfileData } from './lib/data.mjs';
import { loadAvatarShades } from './lib/avatar.mjs';
import { buildSvgDocument } from './lib/svg.mjs';
import {
  buildAbout,
  buildFooter,
  buildHeader,
  buildLanguages,
  buildLink,
  buildProject,
  buildProjectsHeading,
  buildStack,
  buildStats,
  buildStreak,
} from './lib/cards.mjs';
import { validateAllCards } from './validate.mjs';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(MODULE_DIR, '..');
export const CARDS_DIR = path.join(MODULE_DIR, 'cards');
export const README_FILE = path.join(REPO_ROOT, 'README.md');
export const PREVIEW_FILE = path.join(MODULE_DIR, 'preview.html');
const THEME_NAMES = ['light', 'dark'];

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function isSafeHref(url) {
  const value = String(url ?? '').trim();
  if (!value) return false;
  if (/^mailto:[^\s]+@[^\s]+$/i.test(value)) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Width percentage for link buttons depends on how many links are actually enabled. */
export function linkWidthPercent(activeCount) {
  if (activeCount >= 4) return 23;
  if (activeCount === 3) return 31;
  if (activeCount === 2) return 49;
  return 100;
}

export function activeLinksFromConfig(config, logger = console) {
  const active = [];
  for (const link of config.links || []) {
    const url = String(link?.url ?? '').trim();
    if (!url) continue; // Empty URL = disabled; the link card is skipped entirely.
    if (!isSafeHref(url)) {
      logger.warn?.(`[render] Skipping link "${link.label || link.id}": only http(s) and mailto URLs are supported`);
      continue;
    }
    active.push({ ...link, url });
  }
  if (active.length > 4) {
    logger.warn?.(`[render] ${active.length} active links configured; only the first 4 are rendered (max 4)`);
    return active.slice(0, 4);
  }
  return active;
}

/** Build every card body in memory for both themes. */
export function buildAllCardBodies({ config, data, avatar, isSample, links, logger = console }) {
  const bundles = {};
  for (const themeName of THEME_NAMES) {
    const theme = config.palette[themeName];
    if (!theme) throw new Error(`palette.${themeName} is missing in profile/config.json`);
    const bundle = {};
    bundle['header'] = buildHeader({ config, theme, themeName, avatar });
    bundle['about'] = buildAbout({ config, theme });
    bundle['stack'] = buildStack({ config, theme });
    bundle['stats'] = buildStats({ data, theme, isSample });
    bundle['languages'] = buildLanguages({ config, data, theme, themeName, isSample });
    bundle['streak'] = buildStreak({ data, theme, isSample });
    bundle['projects-heading'] = buildProjectsHeading({ config, theme });
    const projects = config.projects || [];
    bundle.projects = projects.map((project, index) =>
      buildProject({ project, index, total: projects.length, config, theme, themeName }),
    );
    bundle.links = links.map((link, index) =>
      buildLink({ link, index, total: links.length, theme, ordinal: index + 1 }),
    );
    bundle['footer'] = buildFooter({ theme });
    bundles[themeName] = bundle;
  }

  // Sanity: both themes must agree on file names and layout metadata.
  for (const key of ['header', 'about', 'stack', 'stats', 'languages', 'streak', 'projects-heading', 'footer']) {
    for (const field of ['baseName', 'width', 'height', 'alt', 'href']) {
      if (bundles.light[key][field] !== bundles.dark[key][field]) {
        throw new Error(`Card metadata mismatch between themes for ${key}.${field}`);
      }
    }
  }
  for (const group of ['projects', 'links']) {
    if (bundles.light[group].length !== bundles.dark[group].length) throw new Error(`Card count mismatch for ${group}`);
    bundles.light[group].forEach((card, i) => {
      if (card.baseName !== bundles.dark[group][i].baseName) throw new Error(`Card baseName mismatch in ${group}[${i}]`);
    });
  }
  return bundles;
}

async function writeCards(bundles, { logger = console } = {}) {
  const docs = [];
  for (const themeName of THEME_NAMES) {
    const bundle = bundles[themeName];
    const ordered = [
      bundle.header,
      bundle.about,
      bundle.stack,
      bundle.stats,
      bundle.languages,
      bundle.streak,
      bundle['projects-heading'],
      ...bundle.projects,
      ...bundle.links,
      bundle.footer,
    ];
    for (const card of ordered) {
      const svg = await buildSvgDocument({
        width: card.width,
        height: card.height,
        ariaLabel: card.ariaLabel,
        title: card.title,
        body: card.body,
      });
      docs.push({ filename: `${card.baseName}-${themeName}.svg`, svg });
    }
  }

  await fs.mkdir(CARDS_DIR, { recursive: true });
  const existing = await fs.readdir(CARDS_DIR);
  for (const name of existing) {
    if (name.toLowerCase().endsWith('.svg')) await fs.unlink(path.join(CARDS_DIR, name));
  }
  for (const { filename, svg } of docs) {
    await fs.writeFile(path.join(CARDS_DIR, filename), svg, 'utf8');
  }
  logger.log?.(`[render] Wrote ${docs.length} self-contained SVGs to profile/cards/ (${THEME_NAMES.length} themes)`);
  return docs;
}

/* -------------------------------------------------------------------------- */
/* README.md                                                                  */
/* -------------------------------------------------------------------------- */

function pictureMarkup(card, widthPct, pad = '') {
  return [
    `${pad}<picture>`,
    `${pad}  <source media="(prefers-color-scheme: dark)" srcset="profile/cards/${card.baseName}-dark.svg">`,
    `${pad}  <source media="(prefers-color-scheme: light)" srcset="profile/cards/${card.baseName}-light.svg">`,
    `${pad}  <img src="profile/cards/${card.baseName}-light.svg" alt="${escapeHtml(card.alt)}" width="${widthPct}%">`,
    `${pad}</picture>`,
  ].join('\n');
}

function readmeItem(card, widthPct, pad = '') {
  if (!card.href) return pictureMarkup(card, widthPct, pad);
  return [
    `${pad}<a href="${escapeHtml(card.href)}">`,
    pictureMarkup(card, widthPct, `${pad}  `),
    `${pad}</a>`,
  ].join('\n');
}

function readmeRow(cards, widths) {
  return [
    '<p align="center">',
    cards.map((card, i) => readmeItem(card, widths[i], '  ')).join('\n'),
    '</p>',
  ].join('\n');
}

function layoutModel(light) {
  const links = light.links || [];
  const linkWidth = linkWidthPercent(links.length);
  return {
    header: light.header,
    about: light.about,
    stack: light.stack,
    halves: [light.stats, light.languages],
    streak: light.streak,
    heading: light['projects-heading'],
    projectRows: chunk(light.projects, 2),
    linkCards: links,
    linkWidth,
    footer: light.footer,
  };
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function buildReadme(light) {
  const model = layoutModel(light);
  const blocks = [];
  blocks.push(pictureMarkup(model.header, 100));
  blocks.push(pictureMarkup(model.about, 100));
  blocks.push(pictureMarkup(model.stack, 100));
  blocks.push(readmeRow(model.halves, [49, 49]));
  blocks.push(pictureMarkup(model.streak, 100));
  blocks.push(pictureMarkup(model.heading, 100));
  for (const row of model.projectRows) {
    blocks.push(readmeRow(row, row.map(() => (row.length === 1 ? 100 : 49))));
  }
  if (model.linkCards.length) {
    blocks.push(readmeRow(model.linkCards, model.linkCards.map(() => model.linkWidth)));
  }
  blocks.push(pictureMarkup(model.footer, 100));
  return `${blocks.join('\n\n')}\n`;
}

/* -------------------------------------------------------------------------- */
/* profile/preview.html                                                       */
/* -------------------------------------------------------------------------- */

function previewImage(card, themeName, widthPct, pad = '') {
  return `${pad}<img src="cards/${card.baseName}-${themeName}.svg" alt="${escapeHtml(card.alt)}" width="${widthPct}%">`;
}

function previewItem(card, themeName, widthPct, pad = '') {
  if (!card.href) return previewImage(card, themeName, widthPct, pad);
  return [
    `${pad}<a href="${escapeHtml(card.href)}">`,
    previewImage(card, themeName, widthPct, `${pad}  `),
    `${pad}</a>`,
  ].join('\n');
}

function previewFull(card, themeName) {
  return `<div class="full">\n${previewItem(card, themeName, 100, '  ')}\n</div>`;
}

function previewRow(cards, widths, themeName) {
  return [
    '<div class="row">',
    cards.map((card, i) => previewItem(card, themeName, widths[i], '  ')).join('\n'),
    '</div>',
  ].join('\n');
}

function previewReadme(light, themeName) {
  const model = layoutModel(light);
  const blocks = [];
  blocks.push(previewFull(model.header, themeName));
  blocks.push(previewFull(model.about, themeName));
  blocks.push(previewFull(model.stack, themeName));
  blocks.push(previewRow(model.halves, [49, 49], themeName));
  blocks.push(previewFull(model.streak, themeName));
  blocks.push(previewFull(model.heading, themeName));
  for (const row of model.projectRows) {
    blocks.push(previewRow(row, row.map(() => (row.length === 1 ? 100 : 49)), themeName));
  }
  if (model.linkCards.length) {
    blocks.push(previewRow(model.linkCards, model.linkCards.map(() => model.linkWidth), themeName));
  }
  blocks.push(previewFull(model.footer, themeName));
  return blocks.join('\n');
}

export function buildPreviewHtml({ light, isSample, svgCount }) {
  const model = layoutModel(light);
  const sample = isSample;
  const sourceText = sample
    ? 'Sample data — profile/data/github.json not found (cards using data are badged “Sample data”).'
    : 'Live public GitHub data from profile/data/github.json.';
  const linkNote = model.linkCards.length
    ? `${model.linkCards.length} active link card${model.linkCards.length === 1 ? '' : 's'} at width="${model.linkWidth}%" (empty URLs are skipped automatically; 4 links → 23%).`
    : 'No active links configured.';
  const panels = THEME_NAMES.map((themeName) => {
    const label = themeName === 'dark' ? 'DARK' : 'LIGHT';
    return `<section class="theme-panel ${themeName}" data-theme="${themeName}" id="${themeName}">
  <div class="panel-label"><span class="panel-dot"></span>${label} · prefers-color-scheme: ${themeName}</div>
  <div class="readme">
${previewReadme(light, themeName)}
  </div>
</section>`;
  }).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WORANAT · profile cards preview</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html { background: #130b11; }
  body {
    margin: 0;
    color: #fff0f6;
    background:
      radial-gradient(1100px 520px at 12% -10%, rgba(242, 160, 192, .20), transparent 60%),
      radial-gradient(900px 500px at 95% 0%, rgba(255, 166, 200, .12), transparent 55%),
      #130b11;
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  a { color: inherit; }
  .wrap { max-width: 1880px; margin: 0 auto; padding: 28px 20px 64px; }
  .hero {
    display: flex;
    flex-wrap: wrap;
    gap: 20px 36px;
    align-items: flex-end;
    justify-content: space-between;
    margin-bottom: 26px;
  }
  .eyebrow {
    margin: 0 0 10px;
    color: #ffafd0;
    font: 700 12px/1.4 ui-monospace, "Cascadia Code", Consolas, monospace;
    letter-spacing: .18em;
    text-transform: uppercase;
  }
  h1 { margin: 0 0 10px; font-size: clamp(28px, 3.4vw, 46px); line-height: 1.05; letter-spacing: -.02em; }
  .lede { margin: 0; max-width: 850px; color: #cfacbe; font-size: 15px; line-height: 1.65; }
  .pills { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
  .pill {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 7px 11px; border-radius: 999px;
    border: 1px solid #432b3c; background: #21151f;
    color: #f3dbe7; font: 600 12px/1.2 ui-monospace, "Cascadia Code", Consolas, monospace;
  }
  .pill b { color: #ffb3d2; font-weight: 700; }
  .jump { display: flex; gap: 10px; flex-wrap: wrap; }
  .jump a {
    text-decoration: none; padding: 10px 15px; border-radius: 10px;
    border: 1px solid #482e40; background: #20141e;
    font: 700 12px/1 ui-monospace, "Cascadia Code", Consolas, monospace; letter-spacing: .08em;
  }
  .jump a:hover { border-color: #ffa6c8; }
  pre.commands {
    margin: 0 0 24px; padding: 16px 18px; overflow-x: auto;
    background: #1b1119; border: 1px solid #3a2434; border-radius: 14px;
    color: #f8e3ee; font: 13px/1.75 ui-monospace, "Cascadia Code", Consolas, monospace;
  }
  pre.commands .c { color: #b08c9f; }
  pre.commands .k { color: #ffa6c8; }
  .panels { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; justify-content: center; }
  .theme-panel { padding: 18px 20px 26px; border-radius: 18px; max-width: 100%; }
  .theme-panel.light { background: #ffffff; color: #4a2438; border: 1px solid #f4d8e3; }
  .theme-panel.dark { background: #140b12; color: #fff0f6; border: 1px solid #3a2232; }
  .panel-label {
    display: flex; align-items: center; gap: 9px; margin: 0 0 14px;
    font: 700 12px/1.2 ui-monospace, "Cascadia Code", Consolas, monospace; letter-spacing: .12em;
  }
  .panel-dot { width: 9px; height: 9px; border-radius: 3px; background: #e5729f; display: inline-block; }
  .theme-panel.light .panel-label { color: #8f5872; }
  .theme-panel.dark .panel-label { color: #c59bb0; }
  .readme { width: 860px; max-width: 100%; margin: 0 auto; }
  .readme .full { margin: 0 0 14px; }
  .readme .full img { display: block; width: 100%; height: auto; }
  .readme .full > a { display: block; }
  .readme .row { display: flex; flex-wrap: nowrap; justify-content: center; align-items: flex-start; gap: 4px; margin: 0 0 14px; }
  .readme .row > a { display: contents; }
  .readme .row img { display: block; height: auto; flex: 0 1 auto; min-width: 0; }
  .readme > :last-child { margin-bottom: 0; }
  footer.note { margin-top: 26px; color: #b28fa3; font-size: 12.5px; line-height: 1.7; text-align: center; }
  footer.note code { color: #f8d6e5; }
  @media (max-width: 960px) { .readme { width: 100%; } }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div>
      <p class="eyebrow">Local preview · GitHub README column = 860 px</p>
      <h1>WORANAT / profile cards</h1>
      <p class="lede">Every card in both themes, laid out at the width GitHub renders a profile README. The SVGs contain no JavaScript, no hover states and no external assets — only embedded WOFF2 subsets and CSS <code>@keyframes</code>.</p>
      <div class="pills">
        <span class="pill"><b>${svgCount}</b> SVG files</span>
        <span class="pill"><b>2</b> themes</span>
        <span class="pill"><b>${sample ? 'SAMPLE DATA' : 'GITHUB DATA'}</b> ${sample ? 'fallback' : 'live'}</span>
        <span class="pill"><b>860 px</b> README column</span>
      </div>
    </div>
    <nav class="jump" aria-label="Theme sections">
      <a href="#light">LIGHT ↓</a>
      <a href="#dark">DARK ↓</a>
    </nav>
  </header>

  <pre class="commands"><code><span class="c"># Option 1 — open the local file directly (Windows / PowerShell)</span>
<span class="k">Start-Process</span> profile\\preview.html

<span class="c"># Option 2 — serve locally, then open http://localhost:8080/preview.html</span>
<span class="k">python</span> -m http.server 8080 --directory profile</code></pre>

  <div class="panels">
${panels}
  </div>

  <footer class="note">
    Data source: ${escapeHtml(sourceText)} Link widths: ${escapeHtml(linkNote)}<br>
    README.md uses <code>&lt;picture&gt;</code> with <code>(prefers-color-scheme: dark)</code> and <code>(prefers-color-scheme: light)</code>; this page shows both themes side by side.
  </footer>
</div>
</body>
</html>
`;
}

/* -------------------------------------------------------------------------- */
/* Main                                                                       */
/* -------------------------------------------------------------------------- */

export async function main({ logger = console } = {}) {
  const config = await loadConfig();
  const { data, isSample, reason } = await loadProfileData(config);
  const avatar = await loadAvatarShades(config, { repoRoot: REPO_ROOT });

  if (isSample) {
    const why = reason === 'missing' ? 'profile/data/github.json not found' : `data fallback (${reason})`;
    logger.warn?.(`[render] Using SAMPLE DATA — ${why}. Stats, Languages and Streak cards are badged "Sample data".`);
  } else {
    logger.log?.(`[render] Using GitHub data fetched ${data.fetchedAt} (${data.languages.length} languages, ${data.contributions.weeks.length} calendar weeks).`);
  }
  if (avatar.fallback) logger.warn?.('[render] Avatar fallback in use — profile/avatar.jpg was missing or unreadable.');

  const links = activeLinksFromConfig(config, logger);
  if (links.length) {
    logger.log?.(`[render] ${links.length} active link card${links.length === 1 ? '' : 's'} → width="${linkWidthPercent(links.length)}%"`);
  }
  const bundles = buildAllCardBodies({ config, data, avatar, isSample, links, logger });
  const docs = await writeCards(bundles, { logger });

  const validation = await validateAllCards(CARDS_DIR);
  if (!validation.ok) {
    const detail = validation.errors.slice(0, 12).join('\n  - ');
    throw new Error(`SVG validation failed (${validation.errors.length} errors):\n  - ${detail}`);
  }
  logger.log?.(
    `[render] Validated ${validation.totals.files} SVGs: well-formed XML, no external references, ` +
      `embedded WOFF2 fonts (${(validation.totals.fontBytes / 1024).toFixed(1)} KB), reduced-motion + keyframes present.`,
  );

  const light = bundles.light;
  const readme = buildReadme(light);
  await fs.writeFile(README_FILE, readme, 'utf8');
  logger.log?.('[render] Wrote README.md');

  const preview = buildPreviewHtml({
    light,
    isSample,
    svgCount: docs.length,
  });
  await fs.writeFile(PREVIEW_FILE, preview, 'utf8');
  logger.log?.('[render] Wrote profile/preview.html');

  logger.log?.('[render] Preview:  Start-Process profile\\preview.html');
  logger.log?.('[render] Or:       python -m http.server 8080 --directory profile  →  http://localhost:8080/preview.html');
  return { docs, validation, isSample };
}

const isDirectRun = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  main().catch((error) => {
    console.error(`[render] Failed: ${error.message}`);
    if (error.validationErrors) for (const e of error.validationErrors) console.error(`  - ${e}`);
    process.exitCode = 1;
  });
}
