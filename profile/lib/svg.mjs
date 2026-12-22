import { buildEmbeddedFontCss } from './fonts.mjs';
import { escapeXml } from './util.mjs';

/**
 * Shared motion system. Every animated element's *static* CSS is the finished
 * card, and the keyframes keep that finished state for most of each 10.8s
 * cycle before clearing and rebuilding. Every animation starts with a -5s
 * phase offset, so the very first paint is already a complete card in its
 * hold phase. With prefers-reduced-motion the keyframes never run and the
 * complete card is shown immediately with no motion.
 */
const MOTION_CSS = `
text{font-family:'JetBrains Mono',ui-monospace,'SFMono-Regular',Menlo,Consolas,monospace;}
.rise,.pop,.wave,.flip,.drop,.barfill,.hl,.px{transform-box:fill-box;transform-origin:center;}
.rise{animation:rise var(--dur,10.8s) cubic-bezier(.2,.8,.2,1) calc(var(--d, 0s) - 5s) infinite backwards;}
.pop{animation:pop var(--dur,10.8s) cubic-bezier(.2,.8,.2,1) calc(var(--d, 0s) - 5s) infinite backwards;}
.wave{animation:wave var(--dur,10.8s) cubic-bezier(.2,.8,.2,1) calc(var(--d, 0s) - 5s) infinite backwards;}
.flip{animation:flip var(--dur,10.8s) cubic-bezier(.22,.9,.3,1) calc(var(--d, 0s) - 5s) infinite backwards;}
.drop{animation:drop var(--dur,10.8s) cubic-bezier(.3,.7,.3,1) calc(var(--d, 0s) - 5s) infinite backwards;}
.barfill{animation:barfill var(--dur,10.8s) cubic-bezier(.2,.8,.2,1) calc(var(--d, 0s) - 5s) infinite backwards;}
.hl{animation:hl var(--dur,10.8s) cubic-bezier(.2,.8,.2,1) calc(var(--d, 0s) - 5s) infinite backwards;}
.px{animation:px var(--dur,10.8s) cubic-bezier(.2,.8,.2,1) calc(var(--d, 0s) - 5s) infinite backwards;}
.fade{animation:fade var(--dur,10.8s) ease calc(var(--d, 0s) - 5s) infinite backwards;}
.draw{stroke-dasharray:1;stroke-dashoffset:0;animation:draw var(--dur,10.8s) ease calc(var(--d, 0s) - 5s) infinite backwards;}
.noise{opacity:0;animation:glimmer var(--dur,10.8s) linear -5s infinite backwards;}
.sweep{opacity:0;transform:translateX(-40px);animation:sweep var(--dur,10.8s) cubic-bezier(.4,0,.2,1) -5s infinite backwards;}
@keyframes rise{0%{opacity:0;transform:translateY(10px)}12%,88%{opacity:1;transform:translateY(0)}95%,100%{opacity:0;transform:translateY(6px)}}
@keyframes pop{0%{opacity:0;transform:scale(.5)}8%{opacity:1;transform:scale(1.06)}11%,88%{opacity:1;transform:scale(1)}95%,100%{opacity:0;transform:scale(.55)}}
@keyframes wave{0%{opacity:0;transform:translateY(8px)}8%,88%{opacity:1;transform:translateY(0)}95%,100%{opacity:0;transform:translateY(5px)}}
@keyframes flip{0%{opacity:0;transform:scaleX(.05)}5%{opacity:1;transform:scaleX(.05)}11%,88%{opacity:1;transform:scaleX(1)}93%,100%{opacity:0;transform:scaleX(.05)}}
@keyframes drop{0%{opacity:0;transform:translateY(-140px)}5%{opacity:1;transform:translateY(-110px)}9%{opacity:1;transform:translateY(0)}10.5%{transform:translateY(-6px)}12%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0)}93%,100%{opacity:0;transform:translateY(76px)}}
@keyframes barfill{0%{opacity:0;transform:scale(.2)}4%{opacity:1;transform:scale(1.14)}6%,88%{opacity:1;transform:scale(1)}93%,100%{opacity:0;transform:scale(.3)}}
@keyframes hl{0%{opacity:0;transform:scale(.2)}4%{opacity:1;transform:scale(1.35)}6%,88%{opacity:1;transform:scale(1)}93%,100%{opacity:0;transform:scale(.2)}}
@keyframes px{0%{opacity:0;transform:scale(.2)}3%{opacity:1;transform:scale(1.12)}5%,88%{opacity:1;transform:scale(1)}93%,100%{opacity:0;transform:scale(.2)}}
@keyframes fade{0%{opacity:0}10%,88%{opacity:1}95%,100%{opacity:0}}
@keyframes draw{0%{stroke-dashoffset:1}10%,88%{stroke-dashoffset:0}95%,100%{stroke-dashoffset:1}}
@keyframes glimmer{0%{opacity:0}1.5%{opacity:1}8%{opacity:.78}14%,100%{opacity:0}}
@keyframes sweep{0%,34%{opacity:0;transform:translateX(-40px)}38%{opacity:1}48%,50%{opacity:1;transform:translateX(760px)}54%,100%{opacity:0;transform:translateX(820px)}}
@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation:none!important;transition:none!important}.noise,.sweep{opacity:0!important}}
`.trim();

export function cardBase(theme, width, height, radius = 28) {
  return `<rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="${radius}" fill="${theme.background}" stroke="${theme.border}" stroke-width="1.5"/>`;
}

/**
 * Build one complete, self-contained SVG file.
 * Fonts are subsetted against the exact text painted in `body`, then embedded
 * as base64 WOFF2 data URIs.
 */
export async function buildSvgDocument({ width, height, ariaLabel, title, body }) {
  const fontCss = await buildEmbeddedFontCss(body);
  const css = `${fontCss}\n${MOTION_CSS}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(ariaLabel)}">`,
    `<title>${escapeXml(title || ariaLabel)}</title>`,
    '<defs>',
    `<style>${css}</style>`,
    '</defs>',
    body,
    '</svg>',
    '',
  ].join('\n');
}
