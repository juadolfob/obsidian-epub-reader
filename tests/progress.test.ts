import { test } from "node:test";
import assert from "node:assert/strict";
import { bookId, locatePercent, makeProgress, newest, overallPercent, parseProgress, progressFileName, resolveSpineIndex, serializeProgress } from "../src/progress.ts";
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
  assert.equal(overallPercent(sizes, 0, 0), 0);
  assert.equal(overallPercent(sizes, 1, 0.5), 0.25);
  assert.equal(overallPercent(sizes, 2, 1), 1);
  assert.deepEqual(locatePercent(sizes, 0.25), { index: 1, fraction: 0.5 });
  assert.deepEqual(locatePercent(sizes, 1), { index: 2, fraction: 1 });
  assert.deepEqual(locatePercent(sizes, 0), { index: 0, fraction: 0 });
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
