// ![[Book.epub#...]] in a note shows the quoted text, ![[Book.epub#Chapter 3]] the chapter from there on, and ![[Book.epub]] the book's
// cover. Obsidian uses the same for the preview when the mouse is over a link.

import { Component, Keymap } from "obsidian";
import type { TFile } from "obsidian";
import type EpubReaderPlugin from "../main.ts";
import { parseChapter, plainCopy, rangeOf } from "./chapter.ts";
import { chapterTitle, loadEpub } from "./epub.ts";
import type { EpubBook } from "./epub.ts";
import { findPlace, linkText } from "./passage.ts";
import { shortTitle, tidyAuthor } from "./shelf.ts";
import { decodeText } from "./text.ts";
import { ZipReader } from "./zip.ts";

interface OpenBook { zip: ZipReader; book: EpubBook; }

const KEEP_FOR = 20_000;   // a note often quotes one book many times, so it stays open for a moment

export class BookCache {
  private books = new Map<string, { book: Promise<OpenBook>; timer: number }>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private plugin: EpubReaderPlugin) {}

  get(file: TFile): Promise<OpenBook> {
    const key = `${file.path}|${file.stat.mtime}`, had = this.books.get(key);
    if (had) window.clearTimeout(had.timer);
    // One at a time: a phone has little memory, and some books are large.
    const book = had?.book ?? this.queue.then(() => this.read(file));
    if (!had) this.queue = book.catch(() => undefined);
    const timer = window.setTimeout(() => this.books.delete(key), KEEP_FOR);
    this.books.set(key, { book, timer });
    return book;
  }

  private async read(file: TFile): Promise<OpenBook> {
    const zip = new ZipReader(new Uint8Array(await this.plugin.app.vault.readBinary(file)));
    return { zip, book: await loadEpub({ has: (p) => zip.has(p), size: (p) => zip.size(p), read: (p) => zip.read(p) }) };
  }
}

/** The part of Obsidian that decides what ![[file]] shows. Not in its documented API, so every step checks that it is there. */
interface EmbedRegistry {
  registerExtension(ext: string, make: (ctx: { containerEl: HTMLElement }, file: TFile, subpath?: string) => Component): void;
  unregisterExtension(ext: string): void;
  isExtensionRegistered(ext: string): boolean;
}

export function registerEmbeds(plugin: EpubReaderPlugin) {
  const registry = (plugin.app as unknown as { embedRegistry?: Partial<EmbedRegistry> }).embedRegistry;
  if (!registry?.registerExtension || !registry.unregisterExtension || registry.isExtensionRegistered?.("epub")) return;
  registry.registerExtension("epub", (ctx, file, subpath) => new BookEmbed(plugin, ctx.containerEl, file, subpath ?? ""));
  plugin.register(() => registry.unregisterExtension?.("epub"));
}

class BookEmbed extends Component {
  constructor(private plugin: EpubReaderPlugin, private el: HTMLElement, private file: TFile, private subpath: string) { super(); }

  /** Obsidian calls this once the embed is in the note. */
  async loadFile() {
    this.el.addClass("er-embed");
    try {
      if (this.subpath) await this.passage(); else await this.cover();
    } catch (e) {
      this.message(`This book could not be opened. ${(e as Error).message ?? ""}`);
    }
  }

  private message(text: string) { this.el.empty(); this.el.createDiv({ cls: "er-embed-message", text }); }

  private opens(el: HTMLElement) {
    el.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      void this.plugin.app.workspace.openLinkText(this.file.path + this.subpath, "", Keymap.isModEvent(e));
    });
  }

  private async passage() {
    const { zip, book } = await this.plugin.books.get(this.file), place = findPlace(book, this.subpath);
    if (!place) { this.message(`Not found in this book: ${this.subpath.replace(/^#/, "")}`); return; }
    const item = book.spine[place.section];
    const box = createDiv({ cls: "er-embed-text" });
    if (!item.mediaType.startsWith("image/")) {
      const doc = parseChapter(decodeText(await zip.read(item.path)), item.mediaType), range = rangeOf(doc, place);
      if (range) box.append(plainCopy(range.cloneContents(), true));
    }
    // Books often indent with spaces, and leave empty paragraphs between the others.
    box.querySelectorAll("p").forEach((p) => {
      const first = p.firstChild;
      if (first?.nodeType === Node.TEXT_NODE) first.textContent = (first.textContent ?? "").trimStart();
      if (!p.textContent?.trim()) p.remove();
    });
    if (!box.textContent?.trim()) box.setText("This page has no text. Open the book to see it.");
    this.el.empty();
    this.el.append(box);
    this.opens(this.el.createEl("a", { cls: "er-embed-from", text: linkText(shortTitle(book.meta.title || this.file.basename), chapterTitle(book, place.section)) }));
  }

  private async cover() {
    const card = await this.plugin.cards.get(this.file), place = card ? await this.plugin.places.load(card.id) : null;
    this.el.empty();
    const row = this.el.createDiv({ cls: "er-embed-book" });
    if (card?.cover) row.createEl("img", { attr: { src: card.cover, alt: "" } });
    const text = row.createDiv();
    text.createDiv({ cls: "er-lib-title", text: shortTitle(card?.title || this.file.basename) });
    if (card?.author) text.createDiv({ cls: "er-lib-author", text: tidyAuthor(card.author) });
    if (place?.percent) text.createDiv({ cls: "er-lib-percent", text: `${Math.max(1, Math.round(place.percent * 100))}%` });
    this.opens(row);
  }
}
