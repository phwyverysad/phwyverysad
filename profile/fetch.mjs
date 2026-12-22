#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DATA_FILE, loadConfig, normalizeProfileData } from './lib/data.mjs';

const ENDPOINT = 'https://api.github.com/graphql';
const MAX_REPO_PAGES = 10;
const REQUEST_TIMEOUT_MS = 30_000;

const OVERVIEW_QUERY = `
query ProfileOverview($login: String!) {
  rateLimit {
    limit
    cost
    remaining
    resetAt
  }
  user(login: $login) {
    login
    name
    followers { totalCount }
    following { totalCount }
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      totalCount
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalPullRequestReviewContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            weekday
          }
        }
      }
    }
  }
}`;

const REPOS_QUERY = `
query ProfileRepositories($login: String!, $cursor: String) {
  rateLimit {
    limit
    cost
    remaining
    resetAt
  }
  user(login: $login) {
    repositories(
      ownerAffiliations: OWNER
      privacy: PUBLIC
      isFork: false
      first: 100
      after: $cursor
      orderBy: { field: STARGAZERS, direction: DESC }
    ) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}`;

export class FetchError extends Error {
  constructor(kind, message, { resetAt = null, status = null, errors = [] } = {}) {
    super(message);
    this.name = 'FetchError';
    this.kind = kind;
    this.resetAt = resetAt;
    this.status = status;
    this.errors = errors;
  }
}

function rateLimitFromResponse(json, headers) {
  const rl = json?.data?.rateLimit;
  const headerRemaining = headers?.get?.('x-ratelimit-remaining');
  const headerReset = headers?.get?.('x-ratelimit-reset');
  const headerLimit = headers?.get?.('x-ratelimit-limit');
  const remaining = rl?.remaining ?? (headerRemaining !== null && headerRemaining !== undefined ? Number(headerRemaining) : null);
  let resetAt = rl?.resetAt ?? null;
  if (!resetAt && headerReset) {
    const epoch = Number(headerReset);
    if (Number.isFinite(epoch)) resetAt = new Date(epoch * 1000).toISOString();
  }
  return {
    limit: rl?.limit ?? (headerLimit ? Number(headerLimit) : null),
    cost: rl?.cost ?? null,
    remaining: Number.isFinite(remaining) ? remaining : null,
    resetAt,
  };
}

function isRateLimitPayload(errors, rateLimit, status) {
  if (errors?.some((e) => e?.type === 'RATE_LIMITED' || /rate limit/i.test(e?.message || ''))) return true;
  if ((status === 403 || status === 429) && rateLimit.remaining === 0) return true;
  return false;
}

function formatGraphQLErrors(errors) {
  return (errors || [])
    .map((e) => {
      const location = Array.isArray(e.path) && e.path.length ? ` at ${e.path.join('.')}` : '';
      return `${e.type || 'ERROR'}${location}: ${e.message || 'Unknown GraphQL error'}`;
    })
    .join('; ');
}

async function graphqlRequest(query, variables, { token, fetchImpl = fetch } = {}) {
  let response;
  try {
    response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'phwyverysad-profile-cards',
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      ? `request timed out after ${REQUEST_TIMEOUT_MS} ms`
      : error?.message || String(error);
    throw new FetchError('network', reason);
  }

  let json = null;
  let text = '';
  try {
    text = await response.text();
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  const rateLimit = rateLimitFromResponse(json, response.headers);
  const errors = Array.isArray(json?.errors) ? json.errors : [];

  if (isRateLimitPayload(errors, rateLimit, response.status)) {
    throw new FetchError('rate_limit', formatGraphQLErrors(errors) || 'GitHub API rate limit exceeded', {
      resetAt: rateLimit.resetAt,
      status: response.status,
      errors,
    });
  }

  if (response.status === 401) {
    throw new FetchError('auth', 'GitHub rejected GITHUB_TOKEN (HTTP 401). Check that the token is valid and not expired.', {
      status: response.status,
      errors,
    });
  }

  if (!response.ok) {
    const apiMessage = json?.message || text.slice(0, 200).trim() || response.statusText;
    throw new FetchError('http', `GitHub API returned HTTP ${response.status}: ${apiMessage}`, {
      status: response.status,
      resetAt: rateLimit.resetAt,
      errors,
    });
  }

  if (!json || typeof json !== 'object') {
    throw new FetchError('invalid_response', 'GitHub API returned an empty or non-JSON response', { status: response.status });
  }

  return { data: json.data || null, errors, rateLimit };
}

function aggregateRepositories(nodes) {
  let stars = 0;
  const languages = new Map();
  for (const node of nodes || []) {
    if (!node) continue;
    stars += Math.max(0, Math.round(Number(node.stargazerCount) || 0));
    for (const edge of node.languages?.edges || []) {
      const name = edge?.node?.name;
      const size = Math.max(0, Number(edge?.size) || 0);
      if (!name || size <= 0) continue;
      const existing = languages.get(name) || { name, color: edge.node.color || null, bytes: 0 };
      existing.bytes += size;
      if (edge.node.color) existing.color = edge.node.color;
      languages.set(name, existing);
    }
  }
  return {
    stars,
    languages: [...languages.values()].sort((a, b) => b.bytes - a.bytes),
  };
}

/**
 * Fetch public profile data through the GitHub GraphQL API.
 * Partial GraphQL responses are kept; rate limits stop further pagination.
 */
export async function fetchProfileData({
  token,
  username,
  fetchImpl = fetch,
  now = new Date(),
  logger = console,
} = {}) {
  if (!token) throw new FetchError('no_token', 'GITHUB_TOKEN is not set');
  if (!username) throw new FetchError('config', 'No GitHub username configured');

  const warnings = [];
  const warn = (message) => {
    warnings.push(message);
    logger.warn?.(`[fetch] ${message}`);
  };

  const overview = await graphqlRequest(OVERVIEW_QUERY, { login: username }, { token, fetchImpl });
  for (const error of overview.errors) {
    warn(`GraphQL partial error: ${error.type || 'ERROR'} — ${error.message}`);
  }
  const user = overview.data?.user;
  if (!user) {
    const detail = formatGraphQLErrors(overview.errors) || `No user returned for "${username}"`;
    throw new FetchError('no_user', detail, { errors: overview.errors });
  }

  let rateLimit = overview.rateLimit;
  const repoNodes = [];
  let pageInfo = { hasNextPage: true, endCursor: null };
  let repoTotalCount = user.repositories?.totalCount ?? 0;
  let pagesFetched = 0;
  let reposComplete = false;

  while (pageInfo?.hasNextPage) {
    if (pagesFetched >= MAX_REPO_PAGES) {
      warn(`Repository pagination stopped after ${MAX_REPO_PAGES} pages (100 repos each)`);
      break;
    }
    if (rateLimit.remaining !== null && rateLimit.remaining <= 0) {
      warn(`Rate limit remaining is 0; skipping repository pages after reset at ${rateLimit.resetAt || 'unknown'}`);
      break;
    }
    try {
      const page = await graphqlRequest(REPOS_QUERY, { login: username, cursor: pageInfo.endCursor }, { token, fetchImpl });
      rateLimit = page.rateLimit || rateLimit;
      for (const error of page.errors) {
        warn(`GraphQL partial error (repositories page ${pagesFetched + 1}): ${error.type || 'ERROR'} — ${error.message}`);
      }
      const connection = page.data?.user?.repositories;
      if (!connection) {
        warn(`Repositories page ${pagesFetched + 1} returned no data; continuing with what was fetched`);
        break;
      }
      repoNodes.push(...(connection.nodes || []));
      repoTotalCount = connection.totalCount ?? repoTotalCount;
      pageInfo = connection.pageInfo || { hasNextPage: false, endCursor: null };
      pagesFetched += 1;
      if (!pageInfo.hasNextPage) reposComplete = true;
      if (pageInfo.hasNextPage && rateLimit.remaining !== null && rateLimit.remaining <= 0) {
        warn(`Rate limit reached during repository pagination; reset at ${rateLimit.resetAt || 'unknown'}`);
        break;
      }
    } catch (error) {
      if (error instanceof FetchError && error.kind === 'rate_limit') {
        warn(`Rate limit reached while fetching repositories (reset at ${error.resetAt || 'unknown'}); keeping the pages fetched so far`);
      } else {
        warn(`Could not fetch repositories page ${pagesFetched + 1}: ${error.message}; keeping the pages fetched so far`);
      }
      break;
    }
  }

  if (pagesFetched === 0) warn('Repository details (stars, languages) are unavailable; stats fall back to zero for those fields');

  const contributions = user.contributionsCollection;
  if (!contributions?.contributionCalendar) warn('Contribution calendar is missing from the response');
  const weeks = (contributions?.contributionCalendar?.weeks || []).map((week) => ({
    days: (week?.contributionDays || []).map((day) => ({
      date: day.date,
      count: Math.max(0, Math.round(Number(day.contributionCount) || 0)),
      weekday: day.weekday,
    })),
  }));

  const aggregated = aggregateRepositories(repoNodes);
  const raw = {
    source: 'github',
    sample: false,
    partial: warnings.length > 0 || !reposComplete,
    warnings,
    fetchedAt: now.toISOString(),
    username: user.login || username,
    profile: {
      login: user.login || username,
      name: user.name || '',
      followers: Math.max(0, Math.round(Number(user.followers?.totalCount) || 0)),
      following: Math.max(0, Math.round(Number(user.following?.totalCount) || 0)),
      publicRepos: Math.max(0, Math.round(Number(user.repositories?.totalCount ?? repoTotalCount) || 0)),
    },
    stats: {
      // Contribution counts cover the trailing year, matching GitHub's contribution graph.
      commits: Math.max(0, Math.round(Number(contributions?.totalCommitContributions) || 0)),
      pullRequests: Math.max(0, Math.round(Number(contributions?.totalPullRequestContributions) || 0)),
      issues: Math.max(0, Math.round(Number(contributions?.totalIssueContributions) || 0)),
      stars: aggregated.stars,
      repos: Math.max(0, Math.round(Number(user.repositories?.totalCount ?? repoTotalCount ?? repoNodes.length) || 0)),
      followers: Math.max(0, Math.round(Number(user.followers?.totalCount) || 0)),
    },
    languages: aggregated.languages,
    contributions: {
      total: Math.max(0, Math.round(Number(contributions?.contributionCalendar?.totalContributions) || 0)),
      weeks,
    },
    meta: {
      reposFetched: repoNodes.length,
      reposComplete,
      pagesFetched,
      rateLimit,
      reviewContributions: Math.max(0, Math.round(Number(contributions?.totalPullRequestReviewContributions) || 0)),
      restrictedContributions: Math.max(0, Math.round(Number(contributions?.restrictedContributionsCount) || 0)),
    },
  };

  return normalizeProfileData(raw);
}

async function writeDataFile(data, file = DATA_FILE) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await fs.rename(temp, file);
}

function describeRateLimitError(error) {
  if (error.kind === 'rate_limit') {
    return `GitHub API rate limit reached${error.resetAt ? ` (resets at ${error.resetAt})` : ''}. Existing data was left untouched.`;
  }
  if (error.kind === 'auth') return error.message;
  if (error.kind === 'no_user') return `Could not load GitHub user: ${error.message}`;
  return error.message;
}

export async function main({
  env = process.env,
  logger = console,
  fetchImpl = fetch,
  dataFile = DATA_FILE,
  configFile,
  now = new Date(),
} = {}) {
  const token = String(env.GITHUB_TOKEN || '').trim();
  if (!token) {
    logger.warn?.(
      '[fetch] GITHUB_TOKEN is not set — skipping the GitHub fetch (not an error). ' +
        'render.mjs will use profile/data/github.json if it exists, otherwise labelled sample data.',
    );
    return { skipped: true, reason: 'no_token' };
  }

  let config;
  try {
    config = configFile ? JSON.parse(await fs.readFile(configFile, 'utf8')) : await loadConfig();
  } catch (error) {
    logger.warn?.(`[fetch] Could not read profile/config.json: ${error.message}. Existing data was left untouched.`);
    return { skipped: true, reason: 'config_error' };
  }

  try {
    const data = await fetchProfileData({
      token,
      username: config.username,
      fetchImpl,
      now,
      logger,
    });
    await writeDataFile(data, dataFile);
    logger.log?.(
      `[fetch] Saved ${path.relative(process.cwd(), dataFile) || dataFile}: ` +
        `${data.stats.commits} commits, ${data.stats.stars} stars, ${data.languages.length} languages, ` +
        `${data.contributions.total} contributions${data.partial ? ' (partial data)' : ''}.`,
    );
    return { skipped: false, data };
  } catch (error) {
    // Rate limits, network hiccups and partial errors must never break the card
    // pipeline: keep any existing data file and let render.mjs continue.
    logger.warn?.(`[fetch] ${describeRateLimitError(error)}`);
    if (error.errors?.length) logger.warn?.(`[fetch] GraphQL errors: ${formatGraphQLErrors(error.errors)}`);
    return { skipped: true, reason: error.kind || 'error', error };
  }
}

const isDirectRun = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  main()
    .then(() => {
      process.exitCode = 0;
    })
    .catch((error) => {
      // Last-resort guard: do not fail the workflow because a public data refresh
      // had a bad day. render.mjs falls back to existing or sample data.
      console.warn(`[fetch] Unexpected error: ${error?.message || error}. Continuing with existing data.`);
      process.exitCode = 0;
    });
}
