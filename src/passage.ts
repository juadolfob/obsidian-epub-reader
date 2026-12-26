// Places inside a book as links: the part after "#" in [[Book.epub#section=4&selection=120,180|...]], the way Obsidian
// writes them for PDFs. Pure text functions; chapter.ts turns them into places in the page.

import type { EpubBook } from "./epub.ts";

/** `section` is the index in the book's reading order (0 = first). `from` and `to` count the letters of that section without
 *  spaces: how a page is laid out, or how its source is indented, does not change them. */
export interface Place { section: number; from?: number; to?: number; }

export function placeLink(p: Place): string {
  const at = p.from === undefined ? "" : p.to === undefined ? `&at=${p.from}` : `&selection=${p.from},${p.to}`;
  return `#section=${p.section + 1}${at}`;
}

/** Where a link leads: a place as above, or a title from the contents list, as in [[Book.epub#Chapter 3]]. */
export function findPlace(book: EpubBook, subpath: string): (Place & { fragment?: string }) | null {
  const m = /^#?section=(\d+)(?:&at=(\d+)|&selection=(\d+),(\d+))?/.exec(subpath);
  if (m) {
    const section = Number(m[1]) - 1, num = (s: string | undefined) => (s === undefined ? undefined : Number(s));
    return section >= 0 && section < book.spine.length ? { section, from: num(m[2] ?? m[3]), to: num(m[4]) } : null;
  }
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""), wanted = plain(subpath.split("#").pop() ?? "");
  const entry = wanted ? book.toc.find((t) => plain(t.label) === wanted) : undefined;
  return entry && entry.spineIndex >= 0 ? { section: entry.spineIndex, fragment: entry.fragment || undefined } : null;
}

/** How many letters (spaces left out) come before `index`. */
export function lettersBefore(text: string, index: number): number { return text.slice(0, index).replace(/\s+/g, "").length; }

/** The reverse: where letter number `n` (0 = first) is in the text. */
export function indexOfLetter(text: string, n: number): number {
  for (let i = 0; i < text.length; i++) if (/\S/.test(text[i]) && n-- <= 0) return i;
  return text.length;
}

/** Selected text as a quote in a note: every paragraph is kept, and the link goes at the end, as Obsidian does for PDFs. */
export function asQuote(selected: string, link: string): string {
  const paragraphs = selected.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  return `${paragraphs.map((p) => `> ${p}`).join("\n>\n")}  ${link}`;
}

/** Text for a link: without the signs that end one. */
export function linkText(...parts: string[]): string {
  return parts.map((p) => p.replace(/[[\]|\\\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/[\s:;,.–—-]+$/, "")).filter(Boolean).join(", ");
}
