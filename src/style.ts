// Builds the CSS the reader injects into a chapter: theme, text settings and page layout.
// Pure text in, text out, so it can be tested without a browser.

import { FONT_STACKS } from "./settings.ts";
import type { Colors, ReaderSettings } from "./settings.ts";

export interface StyleEnv {
  colors: Colors;
  obsidianFont: string;      // Obsidian's own text font stack
  width: number;             // width of the frame in px
  height: number;            // height of the frame in px
  paged: boolean;            // lay the chapter out in columns, one per page
  dark?: boolean;            // tells scroll bars and form controls to go dark
  writingMode?: string;      // the book's own writing mode (e.g. vertical-rl), kept in the reading look
  direction?: string;        // the book's own text direction (rtl or ltr)
  cols?: number;             // columns per page in page mode (2 on wide screens)
  vpad?: number;             // space above the text in px (on phones it clears the status bar and notch)
  vpadEnd?: number;          // space below the text in px, if not the same
}

const MONO = FONT_STACKS.mono;

const MIN_GUTTER = 40, MAX_GUTTER = 80;   // px between two pages side by side

export interface PageGeometry { hm: number; gap: number; col: number; step: number; }

/** Side margin, column width and the distance one page turn moves, for page mode. */
export function pageGeometry(marginPct: number, width: number, cols: number): PageGeometry {
  // Never let the margins eat the text: keep at least ~160px of text (120px per column) whatever the slider says.
  const room = cols > 1 ? Math.floor((width - 120 * cols - MAX_GUTTER) / 2) : Math.floor((width - 160) / 2);
  // Two pages share the width, so each takes its margin from its own half. Between them there is only a gutter:
  // repeating a wide margin in the middle would leave no room for the text.
  const hm = Math.max(cols > 1 ? 24 : 0, Math.min(Math.round((width * marginPct) / 100 / cols), room));
  const gap = cols > 1 ? Math.min(MAX_GUTTER, Math.max(MIN_GUTTER, hm)) : 2 * hm;
  const col = Math.max(120, Math.floor((width - 2 * hm - (cols - 1) * gap) / cols));
  return { hm, gap, col, step: width - 2 * hm + gap };
}

/** How many pages (screenfuls) a chapter laid out in columns takes. */
export function countPages(scrollWidth: number, width: number, geo: PageGeometry): number {
  if (scrollWidth <= width + 1) return 1;   // nothing past the first screen
  return Math.max(1, Math.ceil((scrollWidth - geo.hm - 1) / Math.max(1, geo.step)));
}

export function buildCss(s: ReaderSettings, env: StyleEnv): string {
  const { bg, fg, link } = env.colors;
  const geo = pageGeometry(s.margin, env.width, env.paged ? env.cols ?? 1 : 1);
  const hm = geo.hm;                                                  // side margin in px
  const vm = env.vpad ?? 20;                                          // top margin in px
  const ve = env.vpadEnd ?? vm;                                       // bottom margin in px
  const family = s.fontFamily === "obsidian" ? env.obsidianFont || FONT_STACKS.sans : FONT_STACKS[s.fontFamily];
  const rule = `color-mix(in srgb, ${fg} 28%, transparent)`;
  const tint = `color-mix(in srgb, ${fg} 8%, transparent)`;
  const out: string[] = [];

  out.push(`html{background:${bg};color:${fg};color-scheme:${env.dark ? "dark" : "light"};-webkit-text-size-adjust:100%}`);
  out.push(`img,svg,video,canvas{max-width:100%}`);
  out.push(`::highlight(er-search){background:#ffe066;color:#000}::highlight(er-search-active){background:#ff9f1c;color:#000}::highlight(er-link){background:#ffe066;color:#000}`);

  if (s.look === "reading") {
    out.push(`html{font-size:${(16 * s.fontSize) / 100}px;hyphens:auto}`);
    if (env.writingMode && env.writingMode !== "horizontal-tb") out.push(`html,body{writing-mode:${env.writingMode}!important}`);
    if (env.direction === "rtl") out.push(`html,body{direction:rtl}`);
    out.push(`body{font-family:${family}!important;font-size:1rem!important;line-height:${s.lineHeight}!important;color:${fg}!important;background:transparent!important;overflow-wrap:break-word}`);
    out.push(`body *{font-family:inherit!important;color:inherit!important;background-color:transparent!important}`);
    out.push(`code,pre,kbd,samp,tt{font-family:${MONO}!important}`);
    out.push(`a,a *{color:${link}!important}`);
    out.push(`p{margin:0 0 .9em}h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.4em 0 .6em;break-after:avoid}h1{font-size:1.7em}h2{font-size:1.4em}h3{font-size:1.2em}`);
    out.push(`aside[epub\\:type~=footnote],aside[epub\\:type~=endnote],aside[role=doc-footnote],aside[role=doc-endnote]{display:none}`);
    out.push(`img,svg{height:auto}figure{margin:1em 0;text-align:center}figcaption{font-size:.9em;opacity:.8}`);
    out.push(`table{border-collapse:collapse;margin:1em auto;font-size:.95em;max-width:100%}th,td{border:1px solid ${rule};padding:.35em .6em;vertical-align:top}th{background:${tint}!important}`);
    out.push(`blockquote{margin:1em 0 1em 1.2em;padding-left:1em;border-left:3px solid ${rule}}`);
    out.push(`pre{white-space:pre-wrap;overflow-wrap:anywhere;background:${tint}!important;padding:.6em .8em;border-radius:6px}`);
  } else {
    out.push(`html{font-size:${s.fontSize}%}body{font-size:1rem!important}`);
    if (env.dark || s.theme === "sepia") out.push(`body{background:transparent!important}`);   // the theme's page, not the book's paper
  }

  if (env.paged) {
    out.push(`html{padding:0!important;margin:0!important;overflow:hidden!important;height:${env.height}px!important}`);
    out.push(`body{box-sizing:border-box!important;margin:0!important;max-width:none!important;width:${env.width}px!important;height:${env.height}px!important;padding:${vm}px ${hm}px ${ve}px!important;column-width:${geo.col}px!important;column-gap:${geo.gap}px!important;column-fill:auto!important;overflow:visible!important}`);
    // Side margins wider than the gutter would show slivers of the pages before and after: cover those edges.
    const edge = hm - geo.gap;
    if ((env.cols ?? 1) > 1 && edge > 0) out.push(`html::before,html::after{content:"";position:fixed;top:0;bottom:0;width:${edge}px;background:${bg};z-index:2147483647;pointer-events:none}html::before{left:0}html::after{right:0}`);
    out.push(`img,svg,video{max-height:${env.height - vm - ve}px;object-fit:contain}img,figure,tr{break-inside:avoid}h1,h2,h3,h4,h5,h6{break-after:avoid}`);
    // Books ask to keep whole boxes and quotes together. On a small page that leaves half of the page before them empty.
    out.push(`p,div,section,article,aside,blockquote,pre,table,tbody,ul,ol,dl,li,dd{break-inside:auto!important}`);
  } else {
    out.push(`html{padding:0 ${hm}px!important}`);
    out.push(`body{box-sizing:border-box;padding-top:${vm}px;padding-bottom:${ve}px}`);
    if (s.look === "reading") out.push(`body{max-width:46rem;margin:0 auto}`);
  }
  return out.join("\n");
}
