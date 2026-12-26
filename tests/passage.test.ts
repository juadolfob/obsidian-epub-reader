import { test } from "node:test";
import assert from "node:assert/strict";
import type { EpubBook } from "../src/epub.ts";
import { asQuote, findPlace, indexOfLetter, lettersBefore, linkText, placeLink } from "../src/passage.ts";

const toc = (label: string, spineIndex: number, fragment = "") => ({ label, path: "", fragment, spineIndex, depth: 0 });
const book = { spine: [{}, {}, {}, {}], toc: [toc("Cover", 0), toc("Chapter 3: The \"Burrow\"", 2, "c3"), toc("Broken", -1)] } as unknown as EpubBook;

test("links: a place survives being written and read", () => {
  for (const p of [{ section: 2 }, { section: 0, from: 0 }, { section: 3, from: 120, to: 180 }]) {
    const { section, from, to } = findPlace(book, placeLink(p))!;
    assert.deepEqual({ section, from, to }, { from: undefined, to: undefined, ...p });
  }
  assert.equal(placeLink({ section: 3, from: 120, to: 180 }), "#section=4&selection=120,180");
});

test("links: a title from the contents list works too, whatever its punctuation; anything else leads nowhere", () => {
  assert.deepEqual(findPlace(book, "#chapter 3 The Burrow"), { section: 2, fragment: "c3" });
  for (const bad of ["#section=0", "#section=5", "#Nothing like it", "#", "", "#Broken"]) assert.equal(findPlace(book, bad), null);
});

test("links: letters are counted without spaces, so the layout of the source does not matter", () => {
  const a = "  It was a\n\t pleasure  to burn. ", b = "It was a pleasure to burn.";
  assert.equal(lettersBefore(a, a.indexOf("pleasure")), lettersBefore(b, b.indexOf("pleasure")));
  assert.equal(indexOfLetter(a, lettersBefore(b, b.indexOf("burn"))), a.indexOf("burn"));
  assert.equal(indexOfLetter(b, 0), 0);
  assert.equal(indexOfLetter(b, 999), b.length);
});

test("links: quotes keep their paragraphs, link texts lose what would end the link", () => {
  assert.equal(asQuote("It was a\npleasure\n\n\nto burn. ", "[[x]]"), "> It was a pleasure\n>\n> to burn.  [[x]]");
  assert.equal(linkText("A [b] | c", "", " d\n", "PART ONE :"), "A b c, d, PART ONE");
});
