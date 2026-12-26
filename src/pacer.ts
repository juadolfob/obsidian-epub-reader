// The small agreement with a pacing plugin such as Read Faster, which runs a highlight over the open book.
// The reader never needs a pacer, and nothing here runs unless one asks. Described in PACER.md.

/** What changed: another chapter was drawn, the same chapter was laid out again, or the reader went elsewhere in it. */
export type PacerEvent = "chapter" | "layout" | "moved";

export interface PacerPort {
  /** Goes up when a change here would break a pacer written for the version before. */
  readonly version: 1;
  /** The chapter on show, or null while there is none to pace (still loading, protected, or written top to bottom). */
  readonly doc: Document | null;
  /** True in page mode: the text moves a page at a time and must not be scrolled. */
  readonly paged: boolean;
  /** The page on show, from 0 (page mode). */
  readonly page: number;
  /** A panel, footnote or picture is open over the page. */
  readonly busy: boolean;
  /** The page a place in the text is on, from its rectangle in the chapter's window. */
  pageOf(rect: DOMRectReadOnly): number;
  goPage(page: number): void;
  /** Open the next chapter at its start. False at the end of the book. */
  nextChapter(): Promise<boolean>;
  /** Be told about changes. Returns a function that stops it. */
  onChange(fn: (what: PacerEvent) => void): () => void;
  /** An empty strip under the page for the pacer's controls: the page makes room for whatever is put in it. */
  readonly dock: HTMLElement;
  /** Add a button to the reader's bar, under the page. Returns a function that removes it. */
  addButton(icon: string, label: string, run: () => void): () => void;
  /** Pacing began or ended: on phones the reader's own bars get out of the way. */
  setPacing(on: boolean): void;
}
