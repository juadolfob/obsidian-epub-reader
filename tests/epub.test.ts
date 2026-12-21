import { test } from "node:test";
import assert from "node:assert/strict";
import { ZipReader } from "../src/zip.ts";
import { loadEpub, DrmError, chapterTitle } from "../src/epub.ts";
import { deobfuscateFont } from "../src/fonts.ts";
import { resolveHref, normalizePath, isExternal } from "../src/paths.ts";
import { parseXml, rootElement, descendants, textContent } from "../src/xml.ts";
import { decodeText } from "../src/text.ts";
import { drmEpub, epub2, epub3, obfuscatedFontEpub } from "./fixtures.ts";
import { zip } from "./make-epub.ts";

test("paths: resolve relative hrefs, fragments and encoding", () => {
  assert.deepEqual(resolveHref("OEBPS/text/ch1.xhtml", "../images/a%20b.png"), { path: "OEBPS/images/a b.png", fragment: "" });
  assert.deepEqual(resolveHref("OEBPS/a.xhtml", "b.xhtml#x%20y"), { path: "OEBPS/b.xhtml", fragment: "x y" });
  assert.deepEqual(resolveHref("OEBPS/a.xhtml", "#top"), { path: "OEBPS/a.xhtml", fragment: "top" });
  assert.deepEqual(resolveHref("OEBPS/a.xhtml", "/x/y.css?v=1"), { path: "x/y.css", fragment: "" });
  assert.equal(normalizePath("a/./b/../c//d"), "a/c/d");
  assert.ok(isExternal("https://x.org") && isExternal("mailto:a@b") && isExternal("//cdn/x") && !isExternal("a/b.html"));
});

test("xml: entities, cdata, comments, doctype, self-closing, stray closers", () => {
  const doc = parseXml(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><!-- c --><r a="1&amp;2" b='x'><i>a &lt; b &#65;&nbsp;</i><e/><![CDATA[<raw>]]></x></r>`);
  const r = rootElement(doc)!;
  assert.equal(r.attrs.a, "1&2");
  assert.equal(descendants(r, "i")[0].text, "a < b A ");
  assert.equal(descendants(r, "e").length, 1);
  assert.ok(r.text.includes("<raw>"));
});

test("text: utf-8 bom, utf-16, declared latin1", () => {
  assert.equal(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69])), "hi");
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00])), "hi");
  const l1 = new Uint8Array([...new TextEncoder().encode('<?xml version="1.0" encoding="iso-8859-1"?><p>'), 0xe9]);
  assert.ok(decodeText(l1).endsWith("é"));
});

test("zip: reads stored and deflated entries, ignores case, reports size", async () => {
  const z = new ZipReader(zip({ "a.txt": "hello hello hello hello", "B/c.txt": "x" }, { deflate: true }));
  assert.deepEqual(z.names().sort(), ["B/c.txt", "a.txt"]);
  assert.equal(await z.readText("a.txt"), "hello hello hello hello");
  assert.equal(await z.readText("b/C.TXT"), "x");
  assert.equal(z.size("a.txt"), 23);
  assert.equal(z.has("nope"), false);
  await assert.rejects(() => z.read("nope"));
  assert.throws(() => new ZipReader(new Uint8Array(100)));
});

test("epub3: metadata, spine, nav contents, landmarks, cover", async () => {
  const z = new ZipReader(epub3());
  const book = await loadEpub({ has: (p) => z.has(p), size: (p) => z.size(p), read: (p) => z.read(p) });
  assert.equal(book.version, "3.0");
  assert.equal(book.meta.title, "Sample & Book");
  assert.deepEqual(book.meta.creators, ["Ann Author", "Bo Writer"]);
  assert.equal(book.meta.identifier, "urn:uuid:11111111-2222-3333-4444-555555555555");
  assert.deepEqual(book.spine.map((s) => s.path), ["OEBPS/text/ch 1.xhtml", "OEBPS/text/ch2.xhtml", "OEBPS/text/ch3.xhtml"]);
  assert.deepEqual(book.spine.map((s) => s.linear), [true, true, false]);
  assert.ok(book.spine.every((s) => s.size >= 1));
  // the link to example.com is not in the book, so it is dropped
  assert.deepEqual(book.toc.map((t) => [t.label, t.spineIndex, t.fragment, t.depth]), [["One", 0, "", 0], ["One, part B", 0, "part", 1], ["Two", 1, "", 0]]);
  assert.equal(book.landmarks[0].type, "bodymatter");
  assert.equal(book.coverPath, "OEBPS/images/cover.png");
  assert.equal(book.direction, "ltr");
  assert.equal(book.fixedLayout, false);
  assert.equal(chapterTitle(book, 0), "One");
  assert.equal(chapterTitle(book, 2), "Two");
});

test("epub2: NCX contents, meta cover, rtl, guide", async () => {
  const z = new ZipReader(epub2());
  const book = await loadEpub({ has: (p) => z.has(p), size: (p) => z.size(p), read: (p) => z.read(p) });
  assert.equal(book.version, "2.0");
  assert.equal(book.meta.title, "Old Book");
  assert.equal(book.meta.identifier, "978-0-00-000000-0");
  assert.deepEqual(book.toc.map((t) => [t.label, t.spineIndex, t.depth]), [["Alpha", 0, 0], ["Alpha & more", 0, 1], ["Beta", 1, 0]]);
  assert.equal(book.coverPath, "OEBPS/cover.jpg");
  assert.equal(book.direction, "rtl");
  assert.equal(book.landmarks[0].type, "cover");
});

test("drm: real encryption is refused with a clear message", async () => {
  const z = new ZipReader(drmEpub());
  await assert.rejects(() => loadEpub({ has: (p) => z.has(p), size: (p) => z.size(p), read: (p) => z.read(p) }), (e) => e instanceof DrmError && /DRM/.test(e.message));
});

test("fonts: scrambled fonts are listed and can be unscrambled", async () => {
  const font = new Uint8Array(3000).map((_, i) => (i * 7) & 255);
  const id = "urn:uuid:abc-123";
  const { epub, scrambled } = obfuscatedFontEpub(font, id);
  assert.notDeepEqual(scrambled.subarray(0, 50), font.subarray(0, 50));
  const z = new ZipReader(epub);
  const book = await loadEpub({ has: (p) => z.has(p), size: (p) => z.size(p), read: (p) => z.read(p) });
  assert.equal(book.obfuscated.get("OEBPS/fonts/f.ttf"), "idpf");
  const fixed = await deobfuscateFont(scrambled, "idpf", book.meta.identifier);
  assert.deepEqual(fixed, font);
  // Adobe method: key from the uuid, first 1024 bytes
  const uuid = "urn:uuid:00112233-4455-6677-8899-aabbccddeeff";
  const once = await deobfuscateFont(font, "adobe", uuid);
  assert.deepEqual(await deobfuscateFont(once, "adobe", uuid), font);
  assert.notDeepEqual(once.subarray(0, 16), font.subarray(0, 16));
  assert.deepEqual(once.subarray(1024), font.subarray(1024));
});

test("textContent joins nested text", () => {
  const r = rootElement(parseXml("<a>Chapter <i>1</i>  <b>x</b></a>"))!;
  assert.equal(textContent(r), "Chapter 1 x");
});

test("not an epub", async () => {
  const z = new ZipReader(zip({ "x.txt": "x" }));
  await assert.rejects(() => loadEpub({ has: (p) => z.has(p), size: (p) => z.size(p), read: (p) => z.read(p) }), /not an EPUB/);
});
