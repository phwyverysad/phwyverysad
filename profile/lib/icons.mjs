import * as simpleIcons from 'simple-icons';

const normalize = (slug) => String(slug ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const simpleLookup = new Map();
for (const [exportName, icon] of Object.entries(simpleIcons)) {
  if (!exportName.startsWith('si') || !icon || typeof icon.path !== 'string') continue;
  simpleLookup.set(normalize(icon.slug || exportName.slice(2)), icon);
}

/**
 * Minimal line icons drawn for brands that simple-icons does not ship
 * (or no longer ships). They deliberately share the same 24x24 grid.
 */
const FALLBACK_ICONS = {
  csharp: {
    title: 'C#',
    content:
      '<path d="M12 2.6 20 7.2v9.4L12 21.4 4 16.6V7.2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><text x="12" y="15.1" text-anchor="middle" font-size="8.2" font-weight="700" fill="currentColor">C#</text>',
  },
  powershell: {
    title: 'PowerShell',
    content:
      '<path d="M5.2 7.6 10 12l-4.8 4.4M12.5 16.4h6.3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  webview2: {
    title: 'WebView2',
    content:
      '<rect x="3" y="4.5" width="18" height="15" rx="2.8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.4 8.5h17.2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="6" cy="6.5" r="0.8" fill="currentColor"/><path d="M8.6 13.2c1.6-2.7 6.5-2.2 5.6.9-.8 2.6-4.6 2.6-4.9.6-.3-2.2 2.7-3.7 5.7-2.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  },
  css3: {
    title: 'CSS3',
    content:
      '<path d="M4.5 3.4h15l-1.3 14.8L12 20.6l-6.2-2.4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><text x="12" y="15.4" text-anchor="middle" font-size="8.4" font-weight="700" fill="currentColor">3</text>',
  },
  windows: {
    title: 'Windows',
    content:
      '<path d="M3.5 5.3 10.8 4.2v7.1H3.5zM12.2 4 20.5 2.8v8.5h-8.3zM3.5 12.6h7.3v7.1l-7.3-1.2zM12.2 12.6h8.3v8.6l-8.3-1.3z" fill="currentColor"/>',
  },
  linkedin: {
    title: 'LinkedIn',
    content:
      '<rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8" cy="8.2" r="1.25" fill="currentColor"/><rect x="6.9" y="10.8" width="2.2" height="6.8" rx="1.1" fill="currentColor"/><path d="M11.1 10.8h2.1v1c.5-.8 1.4-1.2 2.5-1.2 2 0 3 1.3 3 3.5v3.5h-2.2v-3.2c0-1.1-.4-1.8-1.3-1.8-1 0-1.6.7-1.6 2v3h-2.5z" fill="currentColor"/>',
  },
  mail: {
    title: 'Email',
    content:
      '<rect x="3" y="5.2" width="18" height="13.6" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m4.3 7.2 7.7 5.8 7.7-5.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  fallback: {
    title: 'Tool',
    content:
      '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6" fill="currentColor"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6" fill="currentColor" opacity=".55"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6" fill="currentColor" opacity=".55"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6" fill="currentColor"/>',
  },
};

const ALIASES = {
  node: 'nodedotjs',
  nodejs: 'nodedotjs',
  githubactions: 'githubactions',
  email: 'gmail',
  powershell: 'powershell',
  pwsh: 'powershell',
  dotnet: 'csharp',
  'c#': 'csharp',
  'c++': 'cplusplus',
  webview: 'webview2',
  win: 'windows',
};

/** Resolve an icon slug. Never throws: unknown slugs fall back to a tiny grid glyph. */
export function resolveIcon(slug) {
  const normalized = normalize(slug);
  const alias = ALIASES[normalized] || normalized;
  const simple = simpleLookup.get(alias);
  if (simple) {
    return {
      source: 'simple-icons',
      title: simple.title,
      content: `<path d="${simple.path}" fill="currentColor"/>`,
    };
  }
  const fallback = FALLBACK_ICONS[alias] || FALLBACK_ICONS[normalized] || FALLBACK_ICONS.fallback;
  return {
    source: 'fallback',
    title: fallback.title,
    content: fallback.content,
  };
}

/**
 * Render an icon as a nested 24x24 SVG at (x, y) with the requested size.
 * `color` drives currentColor, so simple-icons and fallbacks look consistent.
 */
export function renderIcon(slug, { x, y, size = 24, color = 'currentColor', className = '', extra = '' }) {
  const icon = resolveIcon(slug);
  const cls = className ? ` class="${className}"` : '';
  return `<svg x="${round(x)}" y="${round(y)}" width="${round(size)}" height="${round(size)}" viewBox="0 0 24 24" overflow="visible" style="color:${color}"${cls}${extra ? ` ${extra}` : ''} aria-hidden="true">${icon.content}</svg>`;
}

function round(value) {
  return Math.round(value * 100) / 100;
}
