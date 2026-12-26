// The book dashboard: an ```epub-library``` block in any note, with covers and how far you are in each book.

import { Keymap, loadPdfJs, MarkdownRenderChild, Menu, setIcon, TFile, TFolder } from "obsidian";
import type { MarkdownPostProcessorContext } from "obsidian";
import type EpubReaderPlugin from "../main.ts";
import { loadEpub } from "./epub.ts";
import { bookId, hashText } from "./progress.ts";
import type { ProgressFile } from "./progress.ts";
import { fileId, fromFileName, PDF_TITLE, pdfId, groupBooks, isListed, isMark, shelfOptions, shortTitle, tidyAuthor } from "./shelf.ts";
import type { Mark, ShelfBook, ShelfOptions } from "./shelf.ts";
import { ZipReader } from "./zip.ts";

const COVER_WIDTH = 240;

interface Card { id: string; title: string; author: string; cover: string; }

/** Titles and small covers. Opening a whole book for its cover is slow, so the result is kept in the plugin's folder. */
export class CardStore {
  private cards = new Map<string, Promise<Card | null>>();
  private queue: Promise<unknown> = Promise.resolve();
  readonly ids = new Map<string, string>();   // file path -> the book it is, once known

  constructor(private plugin: EpubReaderPlugin) {}

  get(file: TFile): Promise<Card | null> {
    const key = hashText(`${file.path}|${file.stat.size}|${file.stat.mtime}`);
    let card = this.cards.get(key);
    if (!card) this.cards.set(key, (card = this.find(file, key).catch(() => null)));
    void card.then((c) => { if (c) this.ids.set(file.path, c.id); });
    return card;
  }

  private async find(file: TFile, key: string): Promise<Card> {
    const adapter = this.plugin.app.vault.adapter, folder = this.plugin.coverFolder(), path = `${folder}/${key}.json`;
    if (await adapter.exists(path)) {
      try { return JSON.parse(await adapter.read(path)) as Card; } catch { /* damaged: made again below */ }
    }
    // One book at a time: a phone has little memory, and some books are large.
    const job = this.queue.then(() => inTime(this.make(file)));
    this.queue = job.catch(() => undefined);
    const card = await job;
    if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
    await adapter.write(path, JSON.stringify(card));
    return card;
  }

  private async make(file: TFile): Promise<Card> {
    const data = new Uint8Array(await this.plugin.app.vault.readBinary(file));
    // The title inside a PDF is often nonsense ("untitled.indd"), so its file name is used.
    if (file.extension.toLowerCase() === "pdf") return { title: "", author: "", ...await firstPage(data) };
    const zip = new ZipReader(data);
    const book = await loadEpub({ has: (p) => zip.has(p), size: (p) => zip.size(p), read: (p) => zip.read(p) });
    let cover = "";
    if (book.coverPath) {
      try { cover = await shrink(await zip.read(book.coverPath), book.manifest.get(book.coverPath)?.mediaType ?? ""); } catch { /* no picture */ }
    }
    const title = book.meta.title || file.basename;   // as the reader does, so both find the same saved place
    return { id: bookId(book.meta.identifier, title), title, author: book.meta.creators.map(tidyAuthor).join(", "), cover };
  }
}

/** A file that never finishes must not hold up the ones after it. */
function inTime<T>(work: Promise<T>): Promise<T> {
  return new Promise((done, fail) => {
    const timer = window.setTimeout(() => fail(new Error("too slow")), 30_000);
    void work.then(done, fail).finally(() => window.clearTimeout(timer));
  });
}

interface PdfPage { getViewport(o: { scale: number }): { width: number; height: number }; render(o: object): { promise: Promise<void> }; }
interface PdfDoc { numPages: number; fingerprints: (string | null)[]; getPage(n: number): Promise<PdfPage>; destroy(): Promise<void>; }
interface PdfJs { getDocument(o: { data: Uint8Array }): { promise: Promise<PdfDoc> }; }

/** A PDF has no cover of its own: its first page stands in, drawn by Obsidian's own PDF viewer. */
async function firstPage(data: Uint8Array): Promise<{ id: string; cover: string }> {
  const pdf = await ((await loadPdfJs()) as PdfJs).getDocument({ data }).promise;
  const id = pdfId(pdf.fingerprints[0] ?? "", pdf.numPages);
  try {
    const page = await pdf.getPage(1), viewport = page.getViewport({ scale: COVER_WIDTH / page.getViewport({ scale: 1 }).width });
    const canvas = createEl("canvas");
    canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
    const canvasContext = canvas.getContext("2d");
    if (!canvasContext) return { id, cover: "" };
    // Drawn as if for printing: for the screen it would wait until the window is visible.
    await page.render({ canvasContext, viewport, intent: "print" }).promise;
    return { id, cover: canvas.toDataURL("image/jpeg", 0.8) };
  } finally {
    await pdf.destroy();
  }
}

async function shrink(data: Uint8Array, type: string): Promise<string> {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || COVER_WIDTH, h = img.naturalHeight || COVER_WIDTH * 1.5, k = Math.min(1, COVER_WIDTH / w);
    const canvas = createEl("canvas");
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    const pen = canvas.getContext("2d");
    if (!pen) return "";
    pen.fillStyle = "#fff"; pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class LibraryBlock extends MarkdownRenderChild {
  private options: ShelfOptions;
  private notePath: string;
  private timer: number | null = null;
  private round = 0;
  private known = new Set<string>();   // books with a saved place

  constructor(el: HTMLElement, private plugin: EpubReaderPlugin, source: string, ctx: MarkdownPostProcessorContext) {
    super(el);
    this.notePath = ctx.sourcePath;
    this.options = shelfOptions(source, ctx.sourcePath.split("/").slice(0, -1).join("/"));
  }

  onload() {
    const { vault } = this.plugin.app;
    void this.plugin.useDashboard(this.notePath);
    // A place saved on another device arrives as a changed .json file.
    const changed = (f: { path: string }) => { if (f instanceof TFolder || /\.(epub|pdf|md)$/i.test(f.path) || f.path.startsWith(`${this.plugin.progressFolder()}/`)) this.redrawSoon(); };
    this.registerEvent(vault.on("modify", (f) => { if (f.path.startsWith(`${this.plugin.progressFolder()}/`)) this.redrawSoon(); }));
    this.registerEvent(vault.on("create", changed));
    this.registerEvent(vault.on("delete", changed));
    this.registerEvent(vault.on("rename", changed));
    this.plugin.libraries.add(this);
    this.register(() => {
      this.plugin.libraries.delete(this);
      if (this.timer !== null) window.clearTimeout(this.timer);
    });
    void this.draw();
  }

  /** Something changed: a place was saved, or a book came or went. */
  redrawSoon() {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; void this.draw(); }, 300);
  }

  private async draw() {
    const round = ++this.round, places = new Map<string, ProgressFile>();
    for (const p of await this.plugin.places.all()) {
      // By the book itself, by path, and by file name until its content has been looked at.
      for (const key of [`#${p.book.id}`, p.book.path, p.book.path.split("/").pop() ?? ""]) if (p.updated > (places.get(key)?.updated ?? -1)) places.set(key, p);
    }
    if (round !== this.round) return;
    this.known = new Set([...places.values()].map((p) => p.book.id));
    const { vault } = this.plugin.app, { paths, now } = this.options;
    const books: ShelfBook[] = vault.getFiles().filter((f) => isListed(f.path, paths)).map((f) => {
      const ext = f.extension.toLowerCase(), id = this.plugin.cards.ids.get(f.path), p = id && ext !== "md" ? places.get(`#${id}`) : places.get(f.path) ?? places.get(f.name), name = fromFileName(f.basename);
      return {
        path: f.path, kind: ext === "epub" ? "epub" : ext === "pdf" ? "pdf" : "file",
        title: shortTitle((ext === "epub" && p?.book.title) || name.title), author: p?.book.author ? tidyAuthor(p.book.author) : name.author,
        percent: p ? p.percent : null, updated: p?.updated ?? 0, mark: isMark(p?.mark) ? p.mark : null,
      };
    });

    const root = createDiv({ cls: "er-library" });
    for (const p of paths) {
      if (p && !vault.getAbstractFileByPath(p)) root.createDiv({ cls: "er-lib-empty", text: `Not found: ${p}` });
    }
    const groups = groupBooks(books, now);
    if (!groups.length) root.createDiv({ cls: "er-lib-empty", text: "No books here yet. List folders or files in this block, one on each line." });
    for (const g of groups) {
      const box = root.createEl("details", { cls: "er-lib-group" });
      box.open = this.plugin.openGroups.has(g.name);
      box.addEventListener("toggle", () => { if (box.open) this.plugin.openGroups.add(g.name); else this.plugin.openGroups.delete(g.name); });
      box.createEl("summary", { cls: "er-lib-head" }).append(g.name, createSpan({ cls: "er-lib-count", text: String(g.books.length) }));
      const grid = box.createDiv({ cls: `er-lib-grid${g.name === "Reading now" ? " is-now" : ""}` });
      for (const b of g.books) this.card(grid, b);
    }
    this.containerEl.empty();
    this.containerEl.append(root);
  }

  private async setMark(file: TFile, b: ShelfBook, mark: Mark | null) {
    const card = b.kind !== "file" ? await this.plugin.cards.get(file) : null;
    const title = b.kind === "pdf" ? PDF_TITLE : card?.title ?? file.basename;
    await this.plugin.places.setMark({ id: card?.id ?? fileId(file.path), title, author: card?.author ?? b.author, path: file.path }, mark);
    for (const l of this.plugin.libraries) l.redrawSoon();
  }

  private markMenu(e: MouseEvent, file: TFile, b: ShelfBook) {
    e.preventDefault();
    e.stopPropagation();
    const menu = new Menu();
    const add = (title: string, icon: string, mark: Mark | null) =>
      menu.addItem((i) => i.setTitle(title).setIcon(icon).setChecked(b.mark === mark).onClick(() => void this.setMark(file, b, mark)));
    add("Reading", "book-open", "reading");
    add("Paused", "pause", "paused");
    add("Finished", "check", "finished");
    add("Automatic", "wand", null);
    menu.showAtMouseEvent(e);
  }

  private card(grid: HTMLElement, b: ShelfBook) {
    const file = this.plugin.app.vault.getAbstractFileByPath(b.path);
    if (!(file instanceof TFile)) return;
    const card = grid.createDiv({ cls: "er-lib-book", attr: { role: "link", tabindex: "0" } });
    const cover = card.createDiv({ cls: "er-lib-cover" });
    const stand = cover.createDiv({ cls: "er-lib-stand" });      // in place of a cover
    setIcon(stand.createDiv(), b.kind === "epub" ? "book-open" : "file-text");
    stand.createDiv({ text: b.title });
    if (b.percent) {
      const bar = card.createDiv({ cls: "er-lib-bar" });
      bar.style.setProperty("--er-read", `${Math.round(b.percent * 100)}%`);
    }
    const title = card.createDiv({ cls: "er-lib-title", text: b.title });
    const author = card.createDiv({ cls: "er-lib-author", text: b.author });
    if (b.percent && b.percent < 0.98) card.createDiv({ cls: "er-lib-percent", text: `${Math.max(1, Math.round(b.percent * 100))}%` });

    const open = (e: MouseEvent | KeyboardEvent) => { e.preventDefault(); void this.plugin.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(file); };
    card.addEventListener("click", open);
    card.addEventListener("auxclick", (e) => { if (e.button === 1) open(e); });
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(e); });
    card.addEventListener("contextmenu", (e) => this.markMenu(e, file, b));
    if (b.kind === "file") return;
    void this.plugin.cards.get(file).then((c) => {
      if (!c) return;
      if (b.percent === null && this.known.has(c.id)) this.redrawSoon();   // renamed outside Obsidian: found by its content
      if (c.title) title.setText(shortTitle(c.title));
      if (c.author) author.setText(c.author);
      if (c.cover) { stand.remove(); cover.createEl("img", { attr: { src: c.cover, alt: "" } }); }
    });
  }
}
