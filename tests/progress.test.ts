import { test } from "node:test";
import assert from "node:assert/strict";
import { bookId, locatePercent, makeProgress, newest, locateScreen, overallPercent, pageForTop, pageView, parseProgress, progressFileName, resolveSpineIndex, screenOf, serializeProgress } from "../src/progress.ts";
import { findMatches, snippet } from "../src/search.ts";
import { findImports, modernizeCss, rewriteUrls } from "../src/css.ts";
import { buildCss, pageGeometry } from "../src/style.ts";
import { cleanSettings, DEFAULT_SETTINGS, THEMES } from "../src/settings.ts";

const book = { id: "abc", title: "T", author: "A", path: "T.epub" };

test("progress: round trip keeps unknown fields and clamps", () => {
  const first = makeProgress(null, book, { spine: 2, href: "ch3.xhtml", fraction: 1.7 }, 0.4, 1000);
  assert.equal(first.position.fraction, 1);
  const withExtra = { ...first, readFaster: { word: 120, wpm: 300 } };
  const back = parseProgress(serializeProgress(withExtra))!;
  assert.deepEqual(back.readFaster, { word: 120, wpm: 300 });
  const next = makeProgress(back, book, { spine: 3, href: "ch4.xhtml", fraction: 0.25 }, 0.5, 2000);
  assert.deepEqual(next.readFaster, { word: 120, wpm: 300 });
  assert.equal(next.position.spine, 3);
  assert.equal(next.updated, 2000);
});

test("progress: bad files are rejected", () => {
  assert.equal(parseProgress("not json"), null);
  assert.equal(parseProgress('{"format":"other"}'), null);
  assert.equal(parseProgress('{"format":"read-faster-progress","version":1}'), null);
  const p = parseProgress('{"format":"read-faster-progress","version":1,"book":{"id":1},"position":{"spine":-4,"fraction":"x"},"percent":9}')!;
  assert.equal(p.position.spine, 0);
  assert.equal(p.position.fraction, 0);
  assert.equal(p.percent, 1);
});

test("progress: newest wins", () => {
  const a = makeProgress(null, book, { spine: 0, href: "", fraction: 0 }, 0, 10);
  const b = makeProgress(null, book, { spine: 1, href: "", fraction: 0 }, 0, 20);
  assert.equal(newest(a, b), b);
  assert.equal(newest(b, a), b);
  assert.equal(newest(null, a), a);
});

test("progress: ids and file names are stable and safe", () => {
  assert.equal(bookId("urn:x", "Title"), bookId(" urn:x ", "Title "));
  assert.notEqual(bookId("urn:x", "Title"), bookId("urn:y", "Title"));
  assert.match(progressFileName("The Wind/in: the Willows!", "k3j"), /^the-wind-in-the-willows-k3j\.json$/);
  assert.equal(progressFileName("???", "k3j"), "book-k3j.json");
});

test("percent: weighted by chapter size, and back again", () => {
  const sizes = [100, 300, 600];
  // one screen is a tenth of each chapter; the top of the screen over the most it can be
  assert.equal(overallPercent(sizes, 0, 0, 0.1), 0);
  assert.equal(Math.round(overallPercent(sizes, 1, 0.5, 0.1) * 1000), 258); // (100+150)/1000 / (1-0.03)
  assert.equal(overallPercent(sizes, 2, 0.9, 0.1), 1);
  assert.deepEqual(locatePercent(sizes, 0.25), { index: 1, fraction: 0.5 });
  assert.deepEqual(locatePercent(sizes, 1), { index: 2, fraction: 1 });
  assert.deepEqual(locatePercent(sizes, 0), { index: 0, fraction: 0 });
});

test("percent: like a scroll bar over the whole book, 0% on the first screen and 100% on the last", () => {
  const sizes = [1050, 1196, 1012]; // Reading Test Book: three one-page chapters
  const at = (i: number) => Math.round(overallPercent(sizes, i, 0, 1) * 100);
  assert.deepEqual([at(0), at(1), at(2)], [0, 51, 100]);
  // longer chapters: first page of the book 0, last page of the last chapter 100, and it never goes backwards
  const long = [1000, 4000, 5000];
  const walk: number[] = [];
  long.forEach((size, i) => { const pages = Math.max(1, Math.round(size / 500)); for (let p = 0; p < pages; p++) { const v = pageView(p, pages); walk.push(overallPercent(long, i, v.top, v.view)); } });
  assert.equal(walk[0], 0);
  assert.equal(walk[walk.length - 1], 1);
  for (let i = 1; i < walk.length; i++) assert.ok(walk[i] >= walk[i - 1], `step ${i}`);
  // a book that fits on one screen
  assert.equal(overallPercent([500], 0, 0, 1), 1);
  assert.equal(overallPercent([0], 0, 0, 1), 0);
});

test("pages: top of a page and its inverse agree for every page", () => {
  for (const count of [1, 2, 3, 7, 10]) {
    for (let page = 0; page < count; page++) assert.equal(pageForTop(pageView(page, count).top, count), page);
  }
  assert.deepEqual(pageView(1, 4), { top: 0.25, view: 0.25 });
  assert.equal(pageForTop(1, 5), 4);
});

test("scrolling: screenfuls are counted like pages", () => {
  assert.deepEqual(screenOf(0, 1), { page: 1, count: 1 });
  assert.deepEqual(screenOf(0, 0.25), { page: 1, count: 4 });
  assert.deepEqual(screenOf(0.5, 0.25), { page: 3, count: 4 });
  assert.deepEqual(screenOf(0.75, 0.25), { page: 4, count: 4 });
  assert.deepEqual(screenOf(0.6, 0.4), { page: 3, count: 3 });   // the end is always the last one
});

test("slider: a percent finds a chapter, 100% is the very end", () => {
  const sizes = [1050, 1196, 1012];
  assert.equal(locateScreen(sizes, 0, 0.3).index, 0);
  assert.equal(locateScreen(sizes, 0.55, 0.37).index, 1);
  assert.deepEqual(locateScreen(sizes, 1, 0.3), { index: 2, fraction: 1, end: true });
  assert.equal(locateScreen(sizes, 0.9999, 0.3).end, true);
});

test("spine index survives a changed order", () => {
  const pos = { spine: 2, href: "c.xhtml", fraction: 0.1 };
  assert.equal(resolveSpineIndex(pos, ["a", "b", "c.xhtml"]), 2);
  assert.equal(resolveSpineIndex(pos, ["c.xhtml", "a", "b"]), 0);
  assert.equal(resolveSpineIndex(pos, ["a"]), 0);
});

test("search: case, phrases across whitespace, snippets", () => {
  const text = "The Quick\n   brown fox. the quick brown dog.";
  const m = findMatches(text, "quick   brown");
  assert.equal(m.length, 2);
  assert.equal(findMatches(text, "").length, 0);
  assert.equal(findMatches("a.b a.b", "a.b").length, 2);
  assert.equal(findMatches("aaa", "a", 2).length, 2);
  const s = snippet(text, m[0], 5);
  assert.equal(s.match, "Quick brown");
  assert.ok(s.before.startsWith("…") === false);
  assert.ok(s.after.endsWith("…"));
});

test("css: urls, imports, old prefixes", () => {
  const css = `@import "a.css"; @import url('b.css') screen; @font-face{src:url(f.woff) , url( "g.ttf" ), url(data:x)} p{background:url(../i.png)}`;
  assert.deepEqual(findImports(css).map((i) => i.url), ["a.css", "b.css"]);
  const out = rewriteUrls(css, (u) => (u === "g.ttf" ? null : `blob:${u}`));
  assert.ok(out.includes('url("blob:f.woff")') && out.includes("none") && out.includes("url(data:x)") && out.includes('url("blob:../i.png")'));
  assert.equal(modernizeCss("p{-epub-writing-mode:vertical-rl}"), "p{writing-mode:vertical-rl}");
  assert.equal(modernizeCss('aside[epub|type~="footnote"]{x:y} a[lang|=en]{x:y}'), 'aside[epub\\:type~="footnote"]{x:y} a[lang|=en]{x:y}');
});

test("settings: invalid values are repaired", () => {
  const s = cleanSettings({ mode: "x", fontSize: 9999, lineHeight: "a", margin: -3, progressFolder: " /My/Folder/ ", theme: "sepia" });
  assert.equal(s.mode, DEFAULT_SETTINGS.mode);
  assert.equal(s.fontSize, 300);
  assert.equal(s.lineHeight, DEFAULT_SETTINGS.lineHeight);
  assert.equal(s.margin, 0);
  assert.equal(s.progressFolder, "My/Folder");
  assert.equal(s.theme, "sepia");
  assert.equal(s.columns, 1);
  assert.equal(cleanSettings({ columns: 2 }).columns, 2);
  assert.equal(cleanSettings({ columns: 7 }).columns, 1);
});

test("settings: margins go up to 40% per side and no further", () => {
  assert.equal(cleanSettings({ margin: 40 }).margin, 40);
  assert.equal(cleanSettings({ margin: 25 }).margin, 25);
  assert.equal(cleanSettings({ margin: 41 }).margin, 40);
  assert.equal(cleanSettings({ margin: 9999 }).margin, 40);
  assert.equal(cleanSettings({ margin: "wide" }).margin, DEFAULT_SETTINGS.margin);
});

test("style: big margins still leave readable text", () => {
  assert.deepEqual(pageGeometry(40, 1000, 1), { hm: 400, gap: 800, col: 200, step: 1000 - 800 + 800 });
  // on a phone 40% would leave 75px of text: the margin is held back so ~160px remain
  const phone = pageGeometry(40, 375, 1);
  assert.equal(375 - 2 * phone.hm, 161);
  assert.equal(phone.step, 375);
  // two columns keep 120px each
  const two = pageGeometry(40, 1000, 2);
  assert.ok(two.col >= 120 && two.hm >= 24);
  assert.ok(two.step > 0);
  const env = { colors: THEMES.light, obsidianFont: "", width: 375, height: 600, paged: false };
  assert.match(buildCss({ ...DEFAULT_SETTINGS, look: "reading", margin: 40 }, env), /html\{padding:0 107px!important\}/);
});

test("style: page mode uses columns, scroll mode does not; book look keeps the book's CSS free", () => {
  const env = { colors: THEMES.sepia, obsidianFont: "", width: 800, height: 600, paged: true };
  const page = buildCss({ ...DEFAULT_SETTINGS, look: "reading", mode: "page", margin: 10 }, env);
  assert.match(page, /column-width:640px/);
  assert.match(page, /column-gap:160px/);
  assert.match(page, /background:#f4ecd8/);
  const wide = buildCss({ ...DEFAULT_SETTINGS, look: "reading", mode: "page", margin: 5 }, { ...env, width: 1200, cols: 2 });
  assert.match(wide, /column-width:510px/);   // (1200 - 2*60 - 60) / 2
  assert.match(wide, /column-gap:60px/);
  assert.deepEqual(pageGeometry(5, 1200, 2), { hm: 60, gap: 60, col: 510, step: 1140 });
  assert.equal(pageGeometry(10, 800, 1).step, 800);
  assert.equal(pageGeometry(0, 800, 2).hm, 24);
  const scroll = buildCss({ ...DEFAULT_SETTINGS, look: "reading" }, { ...env, paged: false });
  assert.doesNotMatch(scroll, /column-width/);
  assert.match(scroll, /font-size:16px/);
  const book = buildCss({ ...DEFAULT_SETTINGS, look: "book", fontSize: 120 }, { ...env, paged: false });
  assert.match(book, /html\{font-size:120%\}/);
  assert.doesNotMatch(book, /font-family:/);
});
