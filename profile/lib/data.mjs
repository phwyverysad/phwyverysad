import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  addDays,
  formatDateRange,
  mulberry32,
  parseISODate,
  round,
  startOfUTCDay,
  toISODate,
} from './util.mjs';

export const CONFIG_FILE = fileURLToPath(new URL('../config.json', import.meta.url));
export const DATA_FILE = fileURLToPath(new URL('../data/github.json', import.meta.url));

export const DEFAULT_LANGUAGE_PALETTE = ['#F2A0C0', '#D36395', '#F7BCD3', '#BC4A7C', '#E786AF', '#C95586'];

export const DEFAULT_LANGUAGE_COLORS = {
  Rust: '#D36395',
  'C++': '#BC4A7C',
  'C#': '#E786AF',
  Python: '#C95586',
  TypeScript: '#F7BCD3',
  PowerShell: '#E786AF',
  HTML: '#F2A0C0',
  HTML5: '#F2A0C0',
  CSS: '#C95586',
  CSS3: '#C95586',
  JavaScript: '#F2A0C0',
  Go: '#D36395',
  Shell: '#E786AF',
  C: '#F7BCD3',
  'Jupyter Notebook': '#C95586',
  Batchfile: '#F7BCD3',
  Lua: '#E786AF',
  Other: '#8F5872',
};

export async function loadConfig() {
  const raw = await fs.readFile(CONFIG_FILE, 'utf8');
  const config = JSON.parse(raw);
  if (!config || typeof config !== 'object') throw new Error('profile/config.json must contain a JSON object');
  if (!config.username) throw new Error('profile/config.json is missing "username"');
  if (!config.palette?.light || !config.palette?.dark) throw new Error('profile/config.json is missing palette.light / palette.dark');
  return config;
}

function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function flattenDays(weeks) {
  const days = [];
  for (const week of weeks || []) {
    const list = Array.isArray(week) ? week : week?.days || [];
    for (const day of list) {
      if (day && typeof day.date === 'string') days.push(day);
    }
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

/** Assign 0..4 activity levels relative to the busiest day of the year. */
export function assignLevels(flatDays) {
  const max = flatDays.reduce((m, d) => Math.max(m, Number(d.count) || 0), 0);
  let thresholds;
  if (max <= 0) thresholds = [Infinity, Infinity, Infinity];
  else if (max === 1) thresholds = [0, 0, 0]; // every active day gets level 3
  else if (max === 2) thresholds = [0, 0, 1];
  else if (max === 3) thresholds = [1, 2, 2];
  else {
    thresholds = [Math.ceil(max * 0.12), Math.ceil(max * 0.32), Math.ceil(max * 0.56)];
    if (thresholds[0] < 1) thresholds[0] = 1;
    if (thresholds[1] <= thresholds[0]) thresholds[1] = thresholds[0] + 1;
    if (thresholds[2] <= thresholds[1]) thresholds[2] = thresholds[1] + 1;
  }
  for (const day of flatDays) {
    const count = Math.max(0, Math.round(Number(day.count) || 0));
    day.count = count;
    if (count === 0 || max <= 0) day.level = 0;
    else if (max === 1) day.level = 3;
    else if (max === 2) day.level = count === 1 ? 2 : 4;
    else if (max === 3) day.level = count === 1 ? 2 : count === 2 ? 3 : 4;
    else if (count <= thresholds[0]) day.level = 1;
    else if (count <= thresholds[1]) day.level = 2;
    else if (count <= thresholds[2]) day.level = 3;
    else day.level = 4;
  }
  return flatDays;
}

const DAY_MS = 86_400_000;

/**
 * Compute current and longest contribution streaks.
 * A zero-count "today" does not break a streak that was alive yesterday.
 */
export function computeStreak(weeksOrDays) {
  const flat = Array.isArray(weeksOrDays) && weeksOrDays.length && weeksOrDays[0]?.days
    ? flattenDays(weeksOrDays)
    : [...(weeksOrDays || [])].sort((a, b) => a.date.localeCompare(b.date));

  const empty = { current: { length: 0, start: null, end: null }, longest: { length: 0, start: null, end: null } };
  if (!flat.length) return empty;

  const isNextDay = (prev, next) =>
    parseISODate(next.date).getTime() - parseISODate(prev.date).getTime() === DAY_MS;

  // Longest streak: scan contiguous runs of active days.
  let longest = { length: 0, start: null, end: null };
  let runStart = null;
  let runEnd = null;
  let runLength = 0;
  for (let i = 0; i < flat.length; i += 1) {
    const day = flat[i];
    const active = (Number(day.count) || 0) > 0;
    if (!active) {
      runStart = null;
      runEnd = null;
      runLength = 0;
      continue;
    }
    const continues = runEnd && isNextDay(runEnd, day);
    if (!continues) {
      runStart = day;
      runLength = 0;
    }
    runEnd = day;
    runLength += 1;
    if (runLength > longest.length) {
      longest = { length: runLength, start: runStart.date, end: runEnd.date };
    }
  }

  // Current streak: count back from today (or yesterday, if today is still empty).
  let endIndex = null;
  const lastIndex = flat.length - 1;
  if ((Number(flat[lastIndex].count) || 0) > 0) endIndex = lastIndex;
  else if (lastIndex > 0 && (Number(flat[lastIndex - 1].count) || 0) > 0) {
    const lastDate = parseISODate(flat[lastIndex].date).getTime();
    const prevDate = parseISODate(flat[lastIndex - 1].date).getTime();
    if (lastDate - prevDate === DAY_MS) endIndex = lastIndex - 1;
  }

  let current = { length: 0, start: null, end: null };
  if (endIndex !== null) {
    let i = endIndex;
    while (i >= 0 && (Number(flat[i].count) || 0) > 0) {
      if (i < endIndex && !isNextDay(flat[i], flat[i + 1])) break;
      i -= 1;
    }
    const startIndex = i + 1;
    current = {
      length: endIndex - startIndex + 1,
      start: flat[startIndex].date,
      end: flat[endIndex].date,
    };
  }

  return { current, longest };
}

/**
 * Normalise any data source (fetch output, loaded JSON, sample) into the
 * single shape the renderer expects. Safe against missing/partial fields.
 */
export function normalizeProfileData(raw) {
  const weeks = [];
  for (const week of Array.isArray(raw?.contributions?.weeks) ? raw.contributions.weeks : []) {
    const sourceDays = Array.isArray(week) ? week : week?.days || week?.contributionDays || [];
    const days = [];
    for (const day of sourceDays) {
      if (!day || typeof day.date !== 'string') continue;
      const date = day.date.slice(0, 10);
      const weekday = Number.isInteger(day.weekday) ? day.weekday : parseISODate(date).getUTCDay();
      days.push({
        date,
        count: Math.max(0, Math.round(safeNumber(day.count ?? day.contributionCount, 0))),
        weekday: day.weekday ?? weekday,
        level: 0,
      });
    }
    if (days.length) weeks.push({ days });
  }
  const flat = flattenDays(weeks);
  assignLevels(flat);

  const languageMap = new Map();
  for (const lang of Array.isArray(raw?.languages) ? raw.languages : []) {
    if (!lang || !lang.name) continue;
    const bytes = Math.max(0, safeNumber(lang.bytes, 0));
    if (bytes <= 0) continue;
    const current = languageMap.get(lang.name) || { name: lang.name, color: lang.color || null, bytes: 0 };
    current.bytes += bytes;
    if (lang.color) current.color = lang.color;
    languageMap.set(lang.name, current);
  }
  const totalBytes = [...languageMap.values()].reduce((sum, l) => sum + l.bytes, 0);
  const languages = [...languageMap.values()]
    .map((l) => ({ ...l, percent: totalBytes > 0 ? round((l.bytes / totalBytes) * 100, 2) : 0 }))
    .sort((a, b) => b.bytes - a.bytes);

  const statsIn = raw?.stats || {};
  const stats = {
    commits: Math.max(0, Math.round(safeNumber(statsIn.commits, 0))),
    pullRequests: Math.max(0, Math.round(safeNumber(statsIn.pullRequests, 0))),
    issues: Math.max(0, Math.round(safeNumber(statsIn.issues, 0))),
    stars: Math.max(0, Math.round(safeNumber(statsIn.stars, 0))),
    repos: Math.max(0, Math.round(safeNumber(statsIn.repos, 0))),
    followers: Math.max(0, Math.round(safeNumber(statsIn.followers, 0))),
  };

  const calendarTotal = flat.reduce((sum, d) => sum + d.count, 0);
  const streak = computeStreak(flat);

  return {
    source: raw?.source || 'github',
    sample: raw?.sample === true || raw?.source === 'sample',
    username: raw?.username || raw?.profile?.login || '',
    profile: {
      login: raw?.profile?.login || raw?.username || '',
      name: raw?.profile?.name || '',
      followers: Math.max(0, Math.round(safeNumber(raw?.profile?.followers ?? stats.followers, 0))),
      following: Math.max(0, Math.round(safeNumber(raw?.profile?.following, 0))),
      publicRepos: Math.max(0, Math.round(safeNumber(raw?.profile?.publicRepos ?? stats.repos, 0))),
    },
    stats,
    languages,
    totalBytes: Math.max(0, safeNumber(raw?.totalBytes, totalBytes)),
    contributions: {
      total: Math.max(0, Math.round(safeNumber(raw?.contributions?.total, calendarTotal))),
      start: flat[0]?.date || null,
      end: flat[flat.length - 1]?.date || null,
      activeDays: flat.filter((d) => d.count > 0).length,
      bestDay: flat.reduce((best, d) => (d.count > (best?.count || 0) ? { date: d.date, count: d.count } : best), null),
      weeks,
    },
    streak,
    fetchedAt: raw?.fetchedAt || new Date().toISOString(),
    partial: raw?.partial === true,
    warnings: Array.isArray(raw?.warnings) ? raw.warnings : [],
    meta: raw?.meta || null,
  };
}

/**
 * Deterministic, clearly-labelled sample data used when profile/data/github.json
 * does not exist yet. It is never written to the real data file.
 */
export function buildSampleData(config, now = new Date()) {
  const end = startOfUTCDay(now);
  const start = addDays(end, -364);
  const gridStart = addDays(start, -start.getUTCDay());
  const gridEnd = addDays(end, 6 - end.getUTCDay());
  const totalDays = 365;
  const rand = mulberry32(0x57a9c0de);
  const counts = new Array(totalDays).fill(0);

  const LONG_START = 150;
  const LONG_LEN = 26;
  const CURRENT_START = 356; // 9 active days up to and including today
  const inRange = (i, from, len) => i >= from && i < from + len;

  let randomRun = 0;
  for (let i = 0; i < totalDays; i += 1) {
    const date = addDays(start, i);
    const dow = date.getUTCDay();
    const longDay = inRange(i, LONG_START, LONG_LEN);
    const currentDay = inRange(i, CURRENT_START, totalDays - CURRENT_START);
    if (longDay || currentDay) {
      counts[i] = 1 + Math.floor(rand() * 2) + (i % 6 === 0 ? 1 : 0);
      randomRun = 0;
      continue;
    }
    // Hard boundaries around the two showcase streaks.
    const boundary =
      i === LONG_START - 1 || i === LONG_START + LONG_LEN || i === CURRENT_START - 1;
    if (boundary) {
      counts[i] = 0;
      randomRun = 0;
      continue;
    }
    const wave = 0.5 + 0.5 * Math.sin(i / 21 + 0.4);
    const weekend = dow === 0 || dow === 6;
    const probability = (weekend ? 0.26 : 0.5) * (0.55 + 0.65 * wave);
    const roll = rand();
    if (roll > probability || randomRun >= 12) {
      counts[i] = 0;
      randomRun = 0;
      continue;
    }
    const base = rand();
    counts[i] = 1 + Math.floor(base * base * 7);
    randomRun += 1;
  }

  const weeks = [];
  let week = { days: [] };
  for (let d = gridStart.getTime(); d <= gridEnd.getTime(); d += DAY_MS) {
    const date = new Date(d);
    if (date.getTime() >= start.getTime() && date.getTime() <= end.getTime()) {
      const index = Math.round((date.getTime() - start.getTime()) / DAY_MS);
      week.days.push({
        date: toISODate(date),
        count: counts[index],
        weekday: date.getUTCDay(),
      });
    }
    if (date.getUTCDay() === 6) {
      if (week.days.length) weeks.push(week);
      week = { days: [] };
    }
  }
  if (week.days.length) weeks.push(week);

  const colors = { ...DEFAULT_LANGUAGE_COLORS, ...(config.languageColors || {}) };
  const sampleLanguages = [
    ['Rust', 4_080_000],
    ['C++', 2_640_000],
    ['C#', 1_440_000],
    ['Python', 1_200_000],
    ['TypeScript', 960_000],
    ['PowerShell', 600_000],
    ['HTML5', 480_000],
    ['CSS3', 360_000],
    ['JavaScript', 240_000],
  ].map(([name, bytes]) => ({ name, bytes, color: colors[name] || null }));

  const data = normalizeProfileData({
    source: 'sample',
    sample: true,
    fetchedAt: now.toISOString(),
    username: config.username,
    profile: {
      login: config.username,
      name: config.header?.name || '',
      followers: 23,
      following: 17,
      publicRepos: 14,
    },
    stats: { commits: 184, pullRequests: 29, issues: 21, stars: 137, repos: 14, followers: 23 },
    languages: sampleLanguages,
    contributions: { weeks },
  });
  data.sample = true;
  data.source = 'sample';
  return data;
}

/**
 * Load profile/data/github.json if present, otherwise fall back to sample data.
 * Returns { data, isSample, reason }.
 */
export async function loadProfileData(config, { dataFile = DATA_FILE, quiet = false } = {}) {
  let rawText;
  try {
    rawText = await fs.readFile(dataFile, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT' && !quiet) {
      console.warn(`[render] could not read ${dataFile}: ${error.message}`);
    }
    return { data: buildSampleData(config), isSample: true, reason: 'missing' };
  }

  try {
    const raw = JSON.parse(rawText);
    if (!raw || typeof raw !== 'object' || (raw.source === 'sample' && raw.sample === true)) {
      throw new Error('file does not contain fetched GitHub data');
    }
    const data = normalizeProfileData(raw);
    if (!data.contributions.weeks.length && !data.stats.commits && !data.stats.repos) {
      throw new Error('data file has no usable contribution or repository data');
    }
    return { data, isSample: data.sample, reason: data.sample ? 'sample-file' : 'github' };
  } catch (error) {
    if (!quiet) console.warn(`[render] ${dataFile} is not usable (${error.message}); using sample data instead`);
    return { data: buildSampleData(config), isSample: true, reason: 'invalid' };
  }
}

/** Return up to seven legend entries (top six + Other) and their 100 grid cells. */
export function allocateLanguageCells(languages, { maxEntries = 7, cells = 100 } = {}) {
  const valid = (languages || []).filter((l) => l && l.name && l.bytes > 0);
  if (!valid.length) return [];
  const total = valid.reduce((sum, l) => sum + l.bytes, 0);
  const sorted = [...valid].sort((a, b) => b.bytes - a.bytes);
  const head = sorted.slice(0, maxEntries - 1);
  const tail = sorted.slice(maxEntries - 1);
  const entries = head.map((l) => ({ ...l, percent: (l.bytes / total) * 100, other: false }));
  const otherBytes = tail.reduce((sum, l) => sum + l.bytes, 0);
  if (otherBytes > 0) {
    entries.push({
      name: 'Other',
      color: null,
      bytes: otherBytes,
      percent: (otherBytes / total) * 100,
      other: true,
    });
  }
  if (entries.length === 1) return [{ ...entries[0], cells }];

  // Largest remainder apportionment guarantees exactly `cells` squares.
  const quotas = entries.map((e) => (e.percent / 100) * cells);
  const base = quotas.map((q) => Math.floor(q));
  let remaining = cells - base.reduce((sum, n) => sum + n, 0);
  const order = quotas
    .map((q, index) => ({ index, fraction: q - Math.floor(q) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < order.length && remaining > 0; i += 1) {
    base[order[i].index] += 1;
    remaining -= 1;
  }
  let cursor = 0;
  return entries.map((entry, index) => {
    const entryCells = base[index];
    const result = { ...entry, cells: entryCells, startCell: cursor, percent: entryCells };
    cursor += entryCells;
    return result;
  });
}

export function streakRange(streakPart) {
  return formatDateRange(streakPart?.start, streakPart?.end);
}
