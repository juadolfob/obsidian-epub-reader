// Remembers the place in every PDF, and in notes that are on the book dashboard, the way the reader does for EPUBs.

import { MarkdownView, TFile } from "obsidian";
import type { View } from "obsidian";
import type EpubReaderPlugin from "../main.ts";
import { makeProgress } from "./progress.ts";
import type { ProgressFile } from "./progress.ts";
import { fileId, isListed, pdfId, PDF_TITLE } from "./shelf.ts";

interface Place { spine: number; href: string; fraction: number; percent: number; }

/** Obsidian's PDF view. Not in its documented API, so every step checks that it is there. */
type PdfView = View & { viewer?: { child?: { pdfViewer?: { pdfViewer?: { currentPageNumber: number; pagesCount: number; pdfDocument?: { fingerprints?: (string | null)[] } } } } } };

const pdfOf = (view: View) => (view as PdfView).viewer?.child?.pdfViewer?.pdfViewer;

function scrollerOf(view: MarkdownView): HTMLElement | null {
  return view.contentEl.querySelector<HTMLElement>(view.getMode() === "preview" ? ".markdown-reading-view > .markdown-preview-view" : ".markdown-source-view .cm-scroller");
}

/** Where the reader is now, or null if the file is not ready (or, for a note, fits on one screen). */
function placeOf(view: View): Place | null {
  if (view instanceof MarkdownView) {
    const el = scrollerOf(view), room = el ? el.scrollHeight - el.clientHeight : 0;
    if (!el || room < 40) return null;
    const lines = Math.max(1, view.editor.lineCount());
    return { spine: 0, href: "note", fraction: Math.min(1, view.currentMode.getScroll() / lines), percent: Math.min(1, el.scrollTop / room) };
  }
  const pdf = pdfOf(view);
  if (!pdf?.pagesCount) return null;
  const page = pdf.currentPageNumber - 1;
  return { spine: page, href: "pdf", fraction: 0, percent: pdf.pagesCount > 1 ? page / (pdf.pagesCount - 1) : 1 };
}

function goTo(view: View, p: ProgressFile) {
  if (view instanceof MarkdownView) view.currentMode.applyScroll(p.position.fraction * view.editor.lineCount());
  else { const pdf = pdfOf(view); if (pdf) pdf.currentPageNumber = Math.min(pdf.pagesCount, p.position.spine + 1); }
}

/** Who the file is, on every device: a PDF by its content, a note by its path. */
function bookOf(view: View, file: TFile): ProgressFile["book"] | null {
  if (view instanceof MarkdownView) return { id: fileId(file.path), title: file.basename, author: "", path: file.path };
  const pdf = pdfOf(view), print = pdf?.pdfDocument?.fingerprints?.[0];
  return pdf && print ? { id: pdfId(print, pdf.pagesCount), title: PDF_TITLE, author: "", path: file.path } : null;
}

interface Watch { view: View; path: string; ready: boolean; seen: string; saved: string; updated: number; }

export class Tracker {
  private watched: Watch | null = null;   // the file in front; forgotten as soon as something else is
  private busy = false;
  private news = false;                   // places came in from another device

  constructor(private plugin: EpubReaderPlugin) {}

  start() {
    const look = () => void this.look();
    this.plugin.registerInterval(window.setInterval(look, 1000));
    this.plugin.registerEvent(this.plugin.app.workspace.on("file-open", look));
  }

  /** Another device read on: if it was in the file in front, go along. */
  follow() { this.news = true; }

  private async look() {
    if (this.busy) return;
    this.busy = true;
    try {
      const { workspace } = this.plugin.app, view = workspace.getMostRecentLeaf()?.view;
      const file = (view as (View & { file?: TFile | null }) | undefined)?.file;
      if (view && file instanceof TFile && (view.getViewType() === "pdf" || (view instanceof MarkdownView && isListed(file.path, this.plugin.listed)))) await this.watch(view, file);
      else this.watched = null;
    } catch (e) {
      console.error("EPUB File Reader: could not save the place in this file", e);
    } finally {
      this.busy = false;
    }
  }

  private async watch(view: View, file: TFile) {
    const place = placeOf(view), book = bookOf(view, file);
    if (!place || !book) return;
    const key = `${place.spine}:${place.fraction.toFixed(4)}`;
    let w = this.watched;
    if (!w || w.view !== view || w.path !== file.path) w = this.watched = { view, path: file.path, ready: false, seen: key, saved: key, updated: 0 };
    if (!w.ready) {
      w.ready = true;
      const old = await this.plugin.places.load(book.id);
      w.updated = old?.updated ?? 0;
      // Only from the top: a link to a page or a heading has already gone where it should.
      if (old && old.percent > 0 && place.percent < 0.001) { goTo(view, old); w.seen = w.saved = "moved"; return; }
    }
    if (w.saved === "moved") { w.seen = w.saved = key; return; }       // where the jump landed
    if (key === w.saved && this.news) {
      this.news = false;
      const p = await this.plugin.places.load(book.id);
      if (p && p.updated > w.updated) { w.updated = p.updated; goTo(view, p); w.seen = w.saved = "moved"; return; }
    }
    if (key === w.saved || key !== w.seen) { w.seen = key; return; }   // unchanged, or still moving
    w.saved = key;
    const { percent, ...position } = place;
    w.updated = (await this.plugin.places.save(makeProgress(await this.plugin.places.load(book.id), book, position, percent, Date.now()))).updated;
    for (const l of this.plugin.libraries) l.redrawSoon();
  }
}
