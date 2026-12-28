// The reader: opens an .epub, shows one chapter at a time in a sandboxed frame, and wires up
// pages, contents, search, footnotes, images, settings and the saved place.

import { FileView, Menu, Notice, Platform, setIcon } from "obsidian";
import type { MenuItem, TFile, WorkspaceLeaf } from "obsidian";
import type EpubReaderPlugin from "../main.ts";
import { ZipReader } from "./zip.ts";
import { chapterTitle, DrmError, loadEpub } from "./epub.ts";
import type { EpubBook } from "./epub.ts";
import { buildChapterHtml, collectText, lettersOf, parseChapter, plainCopy, rangeAt, rangeOf, Resources } from "./chapter.ts";
import { isExternal, resolveHref } from "./paths.ts";
import { decodeText } from "./text.ts";
import { buildCss, countPages, pageGeometry } from "./style.ts";
import { repairInk } from "./ink.ts";
import type { PacerEvent, PacerPort } from "./pacer.ts";
import type { PageGeometry } from "./style.ts";
import { cleanSettings, MAX_MARGIN, THEMES } from "./settings.ts";
import type { Tint } from "./night.ts";
import type { Colors, ReaderSettings, ThemeName } from "./settings.ts";
import { bookId, makeProgress, overallPercent, pageForTop, pageView, resolveSpineIndex, locateScreen, screenOf } from "./progress.ts";
import type { ProgressFile } from "./progress.ts";
import { findMatches, snippet } from "./search.ts";
import type { Match } from "./search.ts";
import { asQuote, findPlace, linkText, placeLink } from "./passage.ts";
import type { Place } from "./passage.ts";
import { shortTitle } from "./shelf.ts";

export const VIEW_TYPE = "epub-reader-view";

/** The words at the top of the screen, kept in view while the layout changes around them. */
interface Hold {
  doc: Document;
  word: Range;
  top: number;          // where they were on the screen (scroll mode)
  atStart: boolean;     // the chapter's very beginning was showing
  spot: number;         // the page or scroll position they were left at; if that changed, the reader has moved on
}

interface Target {
  fraction?: number;
  top?: boolean;        // `fraction` is where the top of the screen is, as a share of the whole chapter (from the slider)
  fragment?: string;
  end?: boolean;
  search?: { query: string; ordinal: number };
  place?: Place;        // from a link in a note
  silent?: boolean; // do not count this as the reader moving (used when restoring)
}

/** The part of Obsidian's phone bars the reader uses. Not in its documented API, so every use checks it is there. */
interface PhoneBars { hideNavigation?(): void; restoreNavigation?(): void; }

/** A chapter's window, with the part that colours text without changing the page (missing in old web views). */
type FrameWindow = Window & { CSS?: { highlights?: Map<string, unknown> }; Highlight?: new (...r: Range[]) => unknown };

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

const THEME_NAMES: [ThemeName, string][] = [["auto", "Obsidian"], ["light", "Light"], ["sepia", "Sepia"], ["dark", "Dark"], ["black", "Black"]];

const NIGHT_NAMES: [Tint | "off", string][] = [["off", "Off"], ["warm", "Warm"], ["amber", "Amber"], ["red", "Red"]];
/** Under the night light the page is black, and what would come out too dark through it is lighter. */
const NIGHT_INK: Record<Tint, Partial<Colors>> = { warm: { link: "#ffe0b0" }, amber: { link: "#ffe0b0" }, red: { fg: "#ffffff", link: "#ffffff" } };

const MAX_BAR = 80;   // px: no status bar, notch or row of buttons is taller

/** Tell the style sheet how full a slider is (0..1). */
function fillSlider(input: HTMLInputElement) {
  const min = Number(input.min), max = Number(input.max);
  input.style.setProperty("--er-fill", String(max > min ? (Number(input.value) - min) / (max - min) : 0));
}

/** A chapter's title as printed in it: its first heading, or a short first line that is bold, large or centred. */
function headingOf(doc: Document): string {
  const clean = (t: string | null) => (t ?? "").replace(/\s+/g, " ").trim();
  const heading = Array.from(doc.body.querySelectorAll("h1,h2,h3")).map((h) => clean(h.textContent)).find(Boolean);
  if (heading) return heading.slice(0, 120);
  const win = doc.defaultView!;
  const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let node = walk.nextNode();
  while (node && !clean(node.textContent)) node = walk.nextNode();
  const line = node?.parentElement;
  if (!line) return "";
  let block: Element = line;
  while (block !== doc.body && win.getComputedStyle(block).display === "inline" && block.parentElement) block = block.parentElement;
  const text = clean(block.textContent);
  if (block === doc.body || !text || text.length > 80) return "";
  const cs = win.getComputedStyle(line), normal = parseFloat(win.getComputedStyle(doc.body).fontSize);
  return Number(cs.fontWeight) >= 600 || parseFloat(cs.fontSize) >= normal * 1.15 || cs.textAlign === "center" ? text : "";
}

export class EpubView extends FileView {
  navigation = true;
  private plugin: EpubReaderPlugin;
  private zip: ZipReader | null = null;
  private book: EpubBook | null = null;
  private res: Resources | null = null;
  private progress: ProgressFile | null = null;
  private bookKey = { id: "", title: "", author: "" };
  private weights: number[] = [];

  // chapter state
  private index = 0;
  private frame: HTMLIFrameElement | null = null;
  private doc: Document | null = null;
  private ink: { doc: Document; key: string; css: string } | null = null;   // colour repairs made for a chapter
  private token = 0;
  private paged = false;
  private fixed = false;
  private vertical = false;
  private bookDir = "ltr";
  private bookWriting = "horizontal-tb";
  private page = 0;
  private pageCount = 1;
  private settling = false;
  private busyUntil = 0;
  private history: { index: number; fraction: number }[] = [];
  private textCache = new Map<number, string>();
  private noteDocs = new Map<string, Document>();
  private query = "";
  private searchToken = 0;
  private dirty = false;
  private saveTimer: number | null = null;
  private lastSaved = "";
  private wheelAt = 0;
  private resizeTimer: number | null = null;
  private barsTimer: number | null = null;
  private hold: Hold | null = null;
  private previewing = false;                     // a settings slider is moving and the page will be redrawn
  private headings = new Map<number, string>();   // titles found inside chapters the contents list does not name
  private dragging = false;                       // the slider is being moved
  private byPointer = false;                      // ... with a mouse or finger, not with keys
  private seeking = false;                        // a chapter is being fetched for the slider
  private wanted: number | null = null;           // the newest place the slider asked for (0..1)
  private cols = 1;
  private pending: Target | null = null;
  private menu: Menu | null = null;               // the right-click menu over the page
  private geo: PageGeometry = { hm: 0, gap: 0, col: 100, step: 100 };
  private overscroll = 0;
  private overscrollAt = 0;

  // ui
  private root!: HTMLElement;
  private wrap!: HTMLElement;
  private stage!: HTMLElement;
  private backBtn!: HTMLElement;
  private placeTitle!: HTMLElement;     // the chapter, next to the slider
  private placeInfo!: HTMLElement;      // the page, or the pages left
  private percentEl!: HTMLElement;
  private slider!: HTMLInputElement;
  private dragInfo!: HTMLElement;
  private prevPg!: HTMLButtonElement;
  private nextPg!: HTMLButtonElement;
  private tocPanel!: HTMLElement;
  private searchPanel!: HTMLElement;
  private settingsPanel!: HTMLElement;
  private searchInput!: HTMLInputElement;
  private searchList!: HTMLElement;
  private searchInfo!: HTMLElement;
  private popup: HTMLElement | null = null;
  private lightbox: HTMLElement | null = null;
  private coverUrl: string | null = null;
  private fontSelect: HTMLSelectElement | null = null;
  private setters = new Map<string, (v: number) => void>();
  private headEl!: HTMLElement;         // phones: what lies behind Obsidian's header while the bars show
  private bottomBar!: HTMLElement;
  private tools!: HTMLElement;          // the buttons at the end of the bar
  private safeEl!: HTMLElement;         // measures the phone's notch and gesture areas
  private safe = { width: 0, top: 0, bottom: 0 };
  private full = false;                 // phones: the page has the whole screen, and Obsidian's bars hide with ours
  private hidObsidian = false;          // ... and we are the ones who hid them
  private pacerDock!: HTMLElement;
  private pageNo!: HTMLElement;         // phones: the page, while the bars are away
  private pacerEars = new Set<(what: PacerEvent) => void>();
  private pacerTurning = false;        // the pacer itself is turning the page

  /** For a pacing plugin (Read Faster): everything it may ask of the open book. */
  readonly pacerPort: PacerPort = this.makePacerPort();

  constructor(leaf: WorkspaceLeaf, plugin: EpubReaderPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() { return VIEW_TYPE; }
  getIcon() { return "book-open"; }
  /** Phones: Obsidian's header shows the book's own title, not the (often long) file name. */
  getDisplayText() { return Platform.isPhone && this.book ? this.bookKey.title : super.getDisplayText(); }
  canAcceptExtension(ext: string) { return ext.toLowerCase() === "epub"; }

  private makePacerPort(): PacerPort {
    const doc = () => (this.book && !this.vertical ? this.doc : null);
    const paged = () => this.paged, page = () => this.page, dock = () => this.pacerDock;
    const busy = () => !!this.popup || !!this.lightbox || !!this.root.querySelector(".er-panel.is-open");
    return {
      version: 1,
      get doc() { return doc(); },
      get paged() { return paged(); },
      get page() { return page(); },
      get busy() { return busy(); },
      get dock() { return dock(); },
      pageOf: (rect) => this.pageOf(rect),
      goPage: (to) => { this.pacerTurning = true; this.goPage(to); this.pacerTurning = false; },
      nextChapter: async () => {
        const next = this.index + 1;
        if (!this.book || next >= this.book.spine.length) return false;
        await this.openChapter(next, { fraction: 0 });
        return this.index === next;
      },
      onChange: (fn) => { this.pacerEars.add(fn); return () => { this.pacerEars.delete(fn); }; },
      addButton: (icon, label, run) => {
        const b = this.button(this.tools, icon, label, run);
        this.tools.prepend(b);
        return () => b.remove();
      },
      setPacing: (on) => { if (on) this.hideBars(); },
    };
  }

  private tellPacer(what: PacerEvent) { for (const fn of Array.from(this.pacerEars)) fn(what); }

  /** The book's own part of the three-dot menu, above the file actions ("title" is the menu's first section). */
  private addBookItems(menu: Menu) {
    const add = (title: string, icon: string, run: () => void) => {
      let made!: MenuItem;
      menu.addItem((item) => { made = item.setSection("title").setTitle(title).setIcon(icon).onClick(run); });
      return made;
    };
    add("Contents", "list", () => this.openContents());
    add("Search in book", "search", () => this.openSearch());
    add("Reading settings", "a-large-small", () => this.openSettings());
    for (const c of this.copies()) add(c.title, c.icon, () => { this.copy(c.text); new Notice("Copied."); });
    const paged = this.s.mode === "page";
    add("Turn pages", "book-open", () => this.change({ mode: paged ? "scroll" : "page" })).setChecked(paged);
    const two = this.s.columns === 2;
    add("Two pages side by side", "columns-2", () => this.change({ columns: two ? 1 : 2 })).setChecked(two).setDisabled(!paged);
    // Submenus are not part of Obsidian's documented API: where they are missing, the theme stays in Reading settings.
    menu.addItem((item) => {
      item.setSection("title").setTitle("Theme").setIcon("palette");
      const sub = (item as MenuItem & { setSubmenu?: () => Menu }).setSubmenu?.();
      if (!sub) { item.onClick(() => this.openSettings()); return; }
      for (const [theme, title] of THEME_NAMES) sub.addItem((i) => { i.setTitle(title).setChecked(this.s.theme === theme).onClick(() => this.change({ theme })); });
    });
    menu.addItem((item) => {
      item.setSection("title").setTitle("Night light").setIcon("moon");
      const sub = (item as MenuItem & { setSubmenu?: () => Menu }).setSubmenu?.();
      if (!sub) { item.onClick(() => this.openSettings()); return; }
      for (const [tint, title] of NIGHT_NAMES) sub.addItem((i) => { i.setTitle(title).setChecked(this.plugin.night.now === tint).onClick(() => void this.plugin.setNight(tint)); });
    });
  }

  /** The three-dot menu: a plugin's view has to ask for the file actions (rename, move, delete ...), or it stays empty. */
  onPaneMenu(menu: Menu, source: string) {
    super.onPaneMenu(menu, source);
    this.keepBars();
    if (this.book && source === "more-options") this.addBookItems(menu);
    if (this.file) this.app.workspace.trigger("file-menu", menu, this.file, source, this.leaf);
  }
  private get s(): ReaderSettings { return this.plugin.settings; }

  // ------------------------------------------------------------------ building the view

  async onOpen() {
    const root = (this.root = this.contentEl);
    root.empty();
    root.addClass("er-root");
    root.tabIndex = -1;
    if (Platform.isMobile) root.addClass("er-overlay-bars");

    this.headEl = root.createDiv({ cls: "er-head" });
    this.safeEl = root.createDiv({ cls: "er-safe" });
    this.stage = root.createDiv({ cls: "er-stage" });
    this.wrap = this.stage.createDiv({ cls: "er-frame-wrap" });

    this.pacerDock = root.createDiv({ cls: "er-pacer-dock" });
    this.pacerDock.setAttr("data-ignore-swipe", "true");
    const dockSize = new ResizeObserver(() => {
      root.style.setProperty("--er-dock", `${this.pacerDock.offsetHeight}px`);
      root.toggleClass("er-has-dock", this.pacerDock.offsetHeight > 0);
    });
    dockSize.observe(this.pacerDock);
    this.register(() => dockSize.disconnect());

    this.buildBar(root);

    this.tocPanel = this.stage.createDiv({ cls: "er-panel er-panel-left" });
    this.searchPanel = this.stage.createDiv({ cls: "er-panel er-panel-right" });
    this.settingsPanel = this.stage.createDiv({ cls: "er-panel er-panel-right er-settings" });
    this.buildSearchPanel();

    this.registerDomEvent(root, "keydown", (e) => this.onKey(e));
    this.registerDomEvent(this.stage, "mousedown", (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest(".er-panel,.er-popup,.er-bar")) this.closePanels();
    });
    const ro = new ResizeObserver(() => {
      if (this.resizeTimer) window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.relayout(), 150);
    });
    ro.observe(this.wrap);
    root.createDiv({ cls: "er-line" });
    this.pageNo = root.createDiv({ cls: "er-pageno" });
    this.registerDomEvent(root, "pointerdown", (e) => { if ((e.target as Element).closest(".er-bar, .er-panel")) this.keepBars(); });
    // Beside the page, while the bars show: back to reading.
    this.registerDomEvent(this.stage, "click", (e) => { if (this.full && (e.target === this.stage || e.target === this.wrap)) this.hideBars(); });
    // Obsidian brings its bars back at any press outside the book's frame: not while a panel or a pacer is used over the full page.
    this.registerDomEvent(root, "mousedown", (e) => { if (this.full && this.root.hasClass("er-ui-hidden")) e.stopPropagation(); });
    const body = new MutationObserver(() => this.followObsidian());
    body.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    this.register(() => body.disconnect());
    this.register(() => ro.disconnect());
    // Coming back to this tab (or to the window): the page should have the keyboard again.
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      this.updateFade();
      if (leaf?.view !== this) { this.returnObsidian(); return; }
      window.setTimeout(() => { if (this.hasKeyboard(this.frame)) this.focusReader(); this.syncObsidian(); }, 50);
    }));
    this.registerDomEvent(window, "focus", () => { if (this.app.workspace.getActiveViewOfType(EpubView) === this && this.hasKeyboard(this.frame)) this.focusReader(); });
    this.registerEvent(this.app.workspace.on("css-change", () => { if (this.theme === "auto") this.relayout(); }));
  }

  /** The bar under the page. On a computer it holds everything in one row; on phones and tablets contents, search and
   *  settings are in the three-dot menu, and the bar is only the place in the book. */
  private buildBar(root: HTMLElement) {
    const bar = this.bottomBar = root.createDiv({ cls: "er-bar" });
    // Without this mark, Obsidian on phones takes a sideways drag as "open the sidebar".
    bar.setAttr("data-ignore-swipe", "true");
    this.dragInfo = bar.createDiv({ cls: "er-drag-info" });
    // Named by the text next to it: an aria-label would make Obsidian pop up a tooltip over that very text.
    const words = Platform.isMobile ? bar.createDiv({ cls: "er-status" }) : null;   // phones and tablets: a line of its own
    const row = bar.createDiv({ cls: "er-bar-row" });
    if (!Platform.isMobile) this.button(row, "list", "Contents", () => this.togglePanel("toc"));
    this.backBtn = this.button(row, "undo-2", "Back to where you were", () => this.goBack());
    this.backBtn.addClass("er-hidden");
    this.prevPg = this.button(row, "chevron-left", "Previous page", () => this.turnSide(-1));
    this.placeTitle = (words ?? row).createSpan({ cls: "er-place-title" });
    const seek = row.createDiv({ cls: "er-seek" });
    this.slider = seek.createEl("input", { cls: "er-slider", type: "range" });
    this.slider.min = "0"; this.slider.max = "1000"; this.slider.value = "0";
    this.slider.oninput = () => this.onDrag();
    this.slider.onchange = () => this.endDrag();
    this.placeInfo = (words ?? row).createSpan({ cls: "er-place-info" });
    const id = `er-place-${Math.random().toString(36).slice(2)}`;
    this.placeTitle.id = `${id}-title`; this.placeInfo.id = `${id}-info`;
    this.slider.setAttr("aria-labelledby", `${id}-title ${id}-info`);
    this.registerDomEvent(seek, "pointerdown", () => { this.byPointer = true; });
    if (Platform.isMobile) this.dragByTouch(seek);
    this.percentEl = row.createDiv({ cls: "er-percent" });
    this.nextPg = this.button(row, "chevron-right", "Next page", () => this.turnSide(1));
    this.tools = row.createDiv({ cls: "er-tools" });
    if (!Platform.isMobile) {
      this.button(this.tools, "search", "Search in book", () => this.togglePanel("search"));
      this.button(this.tools, "a-large-small", "Reading settings", () => this.togglePanel("settings"));
    }
  }

  private button(parent: HTMLElement, icon: string, label: string, onClick: () => void): HTMLButtonElement {
    const b = parent.createEl("button", { cls: "er-btn clickable-icon", attr: { "aria-label": label, type: "button" } });
    setIcon(b, icon);
    b.onclick = (e) => { e.preventDefault(); onClick(); };
    return b;
  }

  // ------------------------------------------------------------------ opening a book

  async onLoadFile(file: TFile) {
    this.resetBook();
    this.stage.addClass("er-loading");
    this.showMessage("Opening book…");
    try {
      const data = new Uint8Array(await this.app.vault.readBinary(file));
      const zip = new ZipReader(data);
      const book = await loadEpub({ has: (p) => zip.has(p), size: (p) => zip.size(p), read: (p) => zip.read(p) });
      this.zip = zip;
      this.book = book;
      this.res = new Resources(zip, book);
    } catch (e) {
      this.stage.removeClass("er-loading");
      const msg = e instanceof DrmError ? e.message : `This book could not be opened. ${(e as Error).message ?? ""}`;
      this.showMessage(msg, true);
      return;
    }
    const book = this.book;
    this.hideMessage();
    this.stage.removeClass("er-loading");
    this.bookKey = { id: bookId(book.meta.identifier, book.meta.title || file.basename), title: book.meta.title || file.basename, author: book.meta.creators.join(", ") };
    this.weights = book.spine.map((s) => (book.fixedLayout || s.fixedLayout ? 1 : s.size));
    this.buildToc();
    this.buildSettingsPanel();
    this.progress = await this.plugin.places.load(this.bookKey.id);
    let index = 0;
    let fraction = 0;
    if (this.progress) {
      index = resolveSpineIndex(this.progress.position, book.spine.map((s) => s.path));
      fraction = this.progress.position.fraction;
    }
    await this.openChapter(index, { fraction, silent: true });
    this.root.focus();
    // On phones the bars show for a moment, then leave the whole page to the text. A tap in the middle brings them back.
    if (Platform.isMobile) this.barsTimer = window.setTimeout(() => { if (!this.root.querySelector(".er-panel.is-open")) this.hideBars(); }, 2500);
  }

  /** Another device read on in this book: go to where it stopped, unless the reader has moved here since. */
  async follow() {
    const book = this.book, had = this.progress;
    if (!book || !this.doc || this.dirty || !this.root.isShown()) return;
    const p = await this.plugin.places.load(this.bookKey.id);
    if (!p || p.updated <= (had?.updated ?? 0) || this.book !== book || this.dirty || this.progress !== had) return;
    this.progress = p;
    if (had && p.position.spine === had.position.spine && p.position.fraction === had.position.fraction) return;   // only its mark changed
    this.lastSaved = "";
    await this.openChapter(resolveSpineIndex(p.position, book.spine.map((s) => s.path)), { fraction: p.position.fraction, silent: true });
  }

  async onUnloadFile(_file: TFile) {
    await this.flushSave();
    this.resetBook();
  }

  async onClose() {
    await this.flushSave();
    this.resetBook();
  }

  // ------------------------------------------------------------------ bars on phones and tablets

  /** Where the bars float over the text: put them away. */
  private hideBars() {
    this.keepBars();
    if (!this.root.hasClass("er-overlay-bars")) return;
    this.root.addClass("er-ui-hidden");
    this.syncObsidian();
  }

  private showBars() {
    this.keepBars();
    this.root.removeClass("er-ui-hidden");
    this.fitCard();
    this.syncObsidian();
  }

  private phoneBars(): PhoneBars | null {
    const bars = (this.app as unknown as { mobileNavbar?: PhoneBars | null }).mobileNavbar;
    return bars && typeof bars.hideNavigation === "function" && typeof bars.restoreNavigation === "function" ? bars : null;
  }

  /** Can the page have the whole screen? On phones, unless "Automatic full screen" is off in Obsidian's appearance settings. */
  private updateFull() {
    const folds = (Platform as { isFoldable?: boolean }).isFoldable === true;   // Obsidian never hides its bars there
    const full = Platform.isPhone && !folds && document.body.hasClass("auto-full-screen") && this.phoneBars() !== null;
    if (full !== this.full && !full) this.returnObsidian();
    this.full = full;
    this.root.toggleClass("er-full", full);
    this.updateFade();
  }

  /** Obsidian fades the bottom of the phone's screen out behind its buttons. Over a full-screen book that would grey out our bar. */
  private updateFade() {
    const front = this.app.workspace.getActiveViewOfType(EpubView);
    document.querySelector(".workspace-split.mod-root")?.toggleClass("er-no-fade", !!front?.book && front.full);
  }

  private isFront(): boolean { return this.app.workspace.getActiveViewOfType(EpubView) === this; }

  /** Obsidian's header and buttons, and the phone's status bar, come and go with the reader's own bar. */
  private syncObsidian() {
    if (!this.full || !this.book || !this.isFront()) return;
    if (this.root.hasClass("er-ui-hidden")) { this.hidObsidian = true; this.phoneBars()?.hideNavigation?.(); }
    else this.returnObsidian();
  }

  private returnObsidian() {
    if (!this.hidObsidian) return;
    this.hidObsidian = false;
    this.phoneBars()?.restoreNavigation?.();
  }

  /** Obsidian can bring its bars back by itself (a sidebar opens, for one): ours come along, unless a panel is open. */
  private followObsidian() {
    const was = this.full;
    this.updateFull();
    if (this.full !== was) { this.relayout(); return; }
    if (!this.root.hasClass("er-ui-hidden")) this.fitCard();   // its bars may have changed size ("Native interface" switched on or off)
    if (!this.full || !this.hidObsidian || !this.isFront() || document.body.hasClass("is-hidden-nav")) return;
    if (this.root.querySelector(".er-panel.is-open")) this.phoneBars()?.hideNavigation?.();
    else { this.hidObsidian = false; this.showBars(); }
  }

  /** Phones, while the bars show: the page shrinks to a card between them, so they cover none of it. Held sideways
   *  there is no height for that: the page stays as it is, under the bars. */
  private fitCard() {
    if (!this.full) return;
    // offsetTop is where the bar rests when it shows, whether or not it is out of sight now.
    const h = this.wrap.clientHeight, room = this.bottomBar.offsetTop - this.headEl.offsetHeight - 16;
    const size = h > 0 ? Math.min(1, room / h) : 1;
    this.root.toggleClass("er-card", size >= 0.45);
    this.root.style.setProperty("--er-card", size.toFixed(4));
  }

  /** Space the phone keeps for its status bar, notch and gesture line. The largest seen counts: it can shrink while they are hidden.
   *  Anything taller than a bar is the keyboard: remembering that would leave the end of every page empty. */
  private safeArea() {
    const cs = getComputedStyle(this.safeEl), width = this.root.clientWidth;
    if (width !== this.safe.width) this.safe = { width, top: 0, bottom: 0 };
    const largest = (had: number, now: number) => (now <= MAX_BAR ? Math.max(had, now) : had);
    this.safe.top = largest(this.safe.top, parseFloat(cs.paddingTop) || 0);
    this.safe.bottom = largest(this.safe.bottom, parseFloat(cs.paddingBottom) || 0);
    return this.safe;
  }

  /** Cancel the automatic hiding, because the reader is using the bars. */
  private keepBars() {
    if (this.barsTimer !== null) window.clearTimeout(this.barsTimer);
    this.barsTimer = null;
  }

  private resetBook() {
    this.keepBars();
    this.returnObsidian();
    this.root?.removeClass("er-ui-hidden");
    this.root?.removeClass("er-dragging");
    this.dragging = false; this.wanted = null; this.headings.clear();
    this.token++;
    this.searchToken++;
    this.frame?.remove();
    this.frame = null; this.doc = null; this.ink = null; this.hold = null;
    this.res?.dispose();
    if (this.coverUrl) URL.revokeObjectURL(this.coverUrl);
    this.coverUrl = null;
    this.zip = null; this.book = null; this.res = null; this.progress = null;
    this.history = []; this.textCache.clear(); this.noteDocs.clear(); this.query = "";
    this.dirty = false; this.lastSaved = "";
    this.closePanels();
    this.hidePopups();
    this.backBtn?.addClass("er-hidden");
    this.updateFade();
  }

  private showMessage(text: string, isError = false) {
    this.hideMessage();
    const m = this.stage.createDiv({ cls: "er-message" + (isError ? " is-error" : "") });
    m.createDiv({ text });
  }
  private hideMessage() { this.stage.querySelector(".er-message")?.remove(); }

  // ------------------------------------------------------------------ colors

  /** Give the space around the page, the bars and the panels the colours of the chosen theme (see .er-themed). */
  private paint() {
    const c = this.pageColors();
    this.wrap.style.background = c.bg;
    this.root.style.setProperty("--er-bg", c.bg);
    this.root.style.setProperty("--er-fg", c.fg);
    this.root.style.setProperty("color-scheme", c.dark ? "dark" : "light");
    this.root.toggleClass("er-themed", this.theme !== "auto");
    this.root.toggleClass("er-sepia", this.theme === "sepia");
    this.root.toggleClass("er-dimmed", this.plugin.night.now !== "off");
    this.containerEl.style.setProperty("--er-title", this.full ? c.fg : "");   // the header lies on our page then
  }

  /** Colour repairs for this chapter, worked out once per chapter and theme (not on every resize). */
  private inkCss(doc: Document, key: string): string {
    if (this.ink?.doc !== doc || this.ink.key !== key) {
      const letters = Array.from(doc.querySelectorAll("style[data-book]")).some((s) => (s.textContent ?? "").includes("first-letter"));
      this.ink = { doc, key, css: repairInk(doc, letters) };
    }
    return this.ink.css;
  }

  private get theme(): ThemeName { return this.plugin.night.now === "off" ? this.s.theme : "black"; }

  private pageColors(): Colors & { dark: boolean } {
    const { now } = this.plugin.night;
    return { ...this.colors(this.theme), ...(now === "off" ? {} : NIGHT_INK[now]) };
  }

  private colors(t: ThemeName): Colors & { dark: boolean } {
    if (t !== "auto") return { ...THEMES[t], dark: t === "dark" || t === "black" };
    const cs = getComputedStyle(document.body);
    const dark = document.body.hasClass("theme-dark");
    const fallback = dark ? THEMES.dark : THEMES.light;
    return {
      bg: cs.getPropertyValue("--background-primary").trim() || fallback.bg,
      fg: cs.getPropertyValue("--text-normal").trim() || fallback.fg,
      link: cs.getPropertyValue("--link-color").trim() || fallback.link,
      dark,
    };
  }

  // ------------------------------------------------------------------ showing a chapter

  async openChapter(index: number, target: Target = {}) {
    const book = this.book, res = this.res, zip = this.zip;
    if (!book || !res || !zip || index < 0 || index >= book.spine.length) return;
    const token = ++this.token;
    this.hidePopups();
    const item = book.spine[index];
    let html: string;
    try {
      html = await buildChapterHtml({ zip, book, res }, item);
    } catch (e) {
      new Notice(`Could not show this chapter: ${(e as Error).message}`);
      return;
    }
    if (token !== this.token) return;

    // sandbox: no scripts, no forms, no popups; same-origin only so the reader can measure it and handle taps
    const frame = this.wrap.createEl("iframe", { cls: ["er-frame", "er-frame-hidden"], attr: { sandbox: "allow-same-origin" } });
    await new Promise<void>((done) => { frame.addEventListener("load", () => done(), { once: true }); frame.srcdoc = html; });
    if (token !== this.token) { frame.remove(); return; }
    const doc = frame.contentDocument;
    if (!doc || !doc.body) { frame.remove(); return; }

    const old = this.frame;
    // Removing the frame that has the keyboard focus drops focus to the page body, outside this view: keys and
    // wheel would then do nothing until the reader is clicked. Remember it so it can be handed to the new frame.
    const keep = this.hasKeyboard(old);
    this.frame = frame; this.doc = doc; this.index = index;
    this.fixed = item.fixedLayout || book.fixedLayout;
    this.settling = true;
    // What the book itself says about direction and writing mode, read before the reading look switches its CSS off.
    const cs = doc.defaultView!.getComputedStyle(doc.body);
    if (!this.headings.has(index)) this.headings.set(index, headingOf(doc));
    this.bookWriting = cs.writingMode || "horizontal-tb";
    this.bookDir = cs.direction || "ltr";
    this.vertical = this.bookWriting.startsWith("vertical");
    this.attachFrameEvents(doc);
    await this.settle(doc);
    if (token !== this.token) { frame.remove(); return; }

    this.layout(target);
    frame.removeClass("er-frame-hidden");
    // Also clears a frame left behind by an earlier chapter that was overtaken while it loaded.
    this.wrap.querySelectorAll("iframe").forEach((f) => { if (f !== frame) f.remove(); });
    if (keep && !this.dragging) this.focusReader();
    if (target.search) this.highlightSearch(target.search.ordinal);
    else if (this.query) this.highlightSearch(-1);
    this.updateUi();
    if (!target.silent) this.markMoved();
    window.setTimeout(() => { this.settling = false; }, 120);
    this.tellPacer("chapter");
  }

  private async settle(doc: Document) {
    const waits: Promise<unknown>[] = [];
    const fonts = (doc as Document & { fonts?: { ready: Promise<unknown> } }).fonts;
    if (fonts) waits.push(fonts.ready);
    doc.querySelectorAll("img").forEach((img) => {
      if (!img.complete) waits.push(new Promise((r) => { img.addEventListener("load", r, { once: true }); img.addEventListener("error", r, { once: true }); }));
    });
    await Promise.race([Promise.all(waits), sleep(2500)]);
  }

  /** Apply the theme and text settings, set up pages if needed, and put the reader at `target`. */
  private layout(target: Target = {}) {
    const doc = this.doc, frame = this.frame, book = this.book;
    if (!doc || !frame || !book) return;
    // A tab in the background has no size; lay out when it is shown (the resize observer calls relayout).
    if (this.wrap.clientWidth < 50 || this.wrap.clientHeight < 50) { this.pending = target; return; }
    this.pending = null;
    this.updateFull();
    this.fitCard();
    const el = doc.documentElement;
    this.paged = this.s.mode === "page" && !this.fixed && !this.vertical;
    this.updateInset();
    this.root.toggleClass("er-paged", this.paged || this.fixed);
    this.cols = this.paged && this.s.columns === 2 && this.wrap.clientWidth >= 700 ? 2 : 1;
    el.scrollLeft = 0; el.scrollTop = 0;
    this.paint();

    if (this.fixed) {
      this.layoutFixed();
    } else {
      frame.removeAttribute("style");
      const c = this.pageColors();
      const w = frame.clientWidth, h = frame.clientHeight;
      const reading = this.s.look === "reading";
      frame.style.maxWidth = this.paged && reading ? (this.cols === 2 ? "1500px" : "980px") : "";
      frame.style.margin = this.paged && reading ? "0 auto" : "";
      this.geo = pageGeometry(this.s.margin, frame.clientWidth || w, this.cols);
      const style = doc.getElementById("er-style");
      const safe = this.full ? this.safeArea() : { top: 0, bottom: 0 };
      const docked = this.pacerDock.offsetHeight > 0;   // then the pacer's controls are what lies at the bottom edge
      if (style) style.textContent = buildCss({ ...this.s, theme: this.theme }, {
        colors: c, dark: c.dark, obsidianFont: getComputedStyle(document.body).getPropertyValue("--font-text").trim(),
        width: frame.clientWidth || w, height: h, paged: this.paged, cols: this.cols, writingMode: this.bookWriting, direction: this.bookDir,
        // phones: small, the bars get out of the way instead (see hideBars)
        vpad: Platform.isMobile ? Math.max(24, Math.round(safe.top) + 2) : 20,
        vpadEnd: Platform.isMobile ? Math.max(24, docked ? 0 : Math.round(safe.bottom) + 2) : 20,
      });
      doc.querySelectorAll("style[data-book]").forEach((s) => {
        if (reading) s.setAttribute("media", "not all"); else s.removeAttribute("media");
      });
      // The book's own colours were chosen for white paper: keep them readable on a dark or sepia page.
      if (style && !reading && (c.dark || this.theme === "sepia")) style.textContent += "\n" + this.inkCss(doc, `${c.bg}|${c.fg}|${c.link}`);
      doc.getElementById("er-end")?.remove();
      this.pageCount = this.paged ? countPages(el.scrollWidth, el.clientWidth, this.geo) : 1;
      if (this.paged) {
        // The browser does not count the margin after the last column as scrollable, so the last page would sit
        // one margin off. A tiny invisible marker at the far end gives it the full width to scroll to.
        const far = (this.pageCount - 1) * this.geo.step + frame.clientWidth - 1;
        doc.body.append(createDiv({ attr: {
          id: "er-end",
          style: `position:absolute;top:0;width:1px;height:1px;pointer-events:none;${this.sign() > 0 ? "left" : "right"}:${far}px`,
        } }));
      }
    }

    // Where to put the reader
    const linked = target.place?.from === undefined ? null : rangeOf(doc, target.place);
    if (linked) {
      if (target.place?.to !== undefined) this.showLinked(linked);
      this.scrollToTarget(linked, true);
    } else if (target.fragment) {
      const t = doc.getElementById(target.fragment) ?? doc.getElementsByName(target.fragment)[0];
      if (t) this.scrollToTarget(t); else this.setFraction(0);
    } else if (target.end) this.setFraction(1);
    else this.setFraction(target.fraction ?? 0, !!target.top);
  }

  /** Obsidian's status bar can float over the bottom of the pane; keep our bottom bar clear of it. */
  private updateInset() {
    let pad = 0;
    const sb = document.querySelector<HTMLElement>(".status-bar");
    if (sb && !Platform.isMobile && getComputedStyle(sb).display !== "none") {
      const r = sb.getBoundingClientRect(), rr = this.root.getBoundingClientRect();
      if (r.height > 0 && r.top < rr.bottom && r.bottom > rr.top && r.left < rr.right && r.right > rr.left) pad = Math.max(0, Math.round(rr.bottom - r.top));
    }
    this.root.style.setProperty("--er-inset", `${pad}px`);
  }

  private layoutFixed() {
    const doc = this.doc!, frame = this.frame!;
    let w = 0, h = 0;
    const vp = doc.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "";
    const mw = /width\s*=\s*(\d+)/.exec(vp), mh = /height\s*=\s*(\d+)/.exec(vp);
    if (mw && mh) { w = +mw[1]; h = +mh[1]; }
    const svg = doc.querySelector("svg[viewBox]");
    if (!w && svg) { const vb = svg.getAttribute("viewBox")!.split(/[\s,]+/).map(Number); w = vb[2]; h = vb[3]; }
    const img = doc.querySelector("img");
    if (!w && img && img.naturalWidth) { w = img.naturalWidth; h = img.naturalHeight; }
    if (!w) { w = doc.documentElement.scrollWidth || 1000; h = doc.documentElement.scrollHeight || 1500; }
    const st = doc.getElementById("er-style");
    if (st) st.textContent = "html,body{margin:0;overflow:hidden}html{background:#fff}";
    const k = Math.min(this.wrap.clientWidth / w, this.wrap.clientHeight / h);
    frame.style.cssText = `position:absolute;left:50%;top:50%;width:${w}px;height:${h}px;max-width:none;transform:translate(-50%,-50%) scale(${k})`;
    this.pageCount = 1;
  }

  private relayout() {
    if (!this.doc || !this.frame || !this.frame.isConnected) return;
    if (this.wrap.clientWidth < 50) return;
    const hold = this.pending ? null : this.holdPlace();
    const target = this.pending ?? { fraction: this.getFraction() };
    this.settling = true;
    this.layout(target);
    if (hold) this.returnTo(hold);
    if (this.query) this.highlightSearch(-1);
    this.updateUi();
    window.setTimeout(() => { this.settling = false; }, 120);
    this.tellPacer("layout");
  }

  /** Called when a reading setting changes (from the settings panel or another open book). */
  /** Where the reader is, as a page number or a scroll position. */
  private spot(): number { return this.paged ? this.page : this.doc?.documentElement.scrollTop ?? 0; }

  /** The page (0-based) a place in the text is on. */
  private pageOf(r: DOMRectReadOnly): number {
    const w = this.frame!.clientWidth, left = this.doc!.documentElement.scrollLeft, { hm, gap, step } = this.geo;
    const x = this.sign() > 0 ? r.left + left : w - (r.right + left);
    return Math.floor((x - hm + gap / 2) / step);
  }

  /**
   * Find the first words on the screen. The same words are kept until the reader moves, so trying out sizes and
   * margins back and forth ends where it began instead of drifting away.
   */
  private holdPlace(): Hold | null {
    const doc = this.doc;
    if (!doc || this.fixed || this.vertical) return null;
    if (this.hold?.doc === doc && this.hold.spot === this.spot()) return this.hold;
    const page = this.page;
    const shown = (r: DOMRect | undefined) => !!r && (this.paged ? this.pageOf(r) >= page : r.bottom > 4);
    const word = doc.createRange();
    // The first drawn letter from `at` on: line breaks and indents in the book's source take no space on the page.
    const letter = (n: Text, at: number): DOMRect | undefined => {
      for (let i = at; i < n.length; i++) {
        if (!n.data[i].trim()) continue;
        word.setStart(n, i); word.setEnd(n, i + 1);
        const r = word.getClientRects()[0];
        if (r) return r;
      }
      return undefined;
    };
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      if (!n.data.trim()) continue;
      word.selectNodeContents(n);
      const rects = word.getClientRects();
      if (!shown(rects[rects.length - 1])) continue;
      let lo = 0, hi = n.length - 1;            // a long paragraph may begin on an earlier page: find where this one starts
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const r = letter(n, mid);
        if (!r || shown(r)) hi = mid; else lo = mid + 1;
      }
      if (!letter(n, lo)) continue;
      return { doc, word, top: word.getBoundingClientRect().top, atStart: this.spot() <= 0, spot: this.spot() };
    }
    return null;
  }

  /** After a new layout: bring the same words back to the top of the screen. */
  private returnTo(hold: Hold) {
    const el = hold.doc.documentElement;
    const r = hold.word.getClientRects()[0];
    if (hold.atStart) this.setFraction(0);
    else if (r && this.paged) this.goPage(this.pageOf(r), true);
    else if (r) el.scrollTop += r.top - hold.top;
    this.hold = { ...hold, spot: this.spot() };
  }

  onSettingsChanged() { this.relayout(); this.refreshSettingsPanel(); }

  // ------------------------------------------------------------------ position

  private sign(): number { return this.bookDir === "rtl" ? -1 : 1; }

  private getFraction(): number {
    const doc = this.doc;
    if (!doc) return 0;
    const el = doc.documentElement;
    if (this.fixed) return 0;
    if (this.paged) return this.pageCount > 1 ? this.page / (this.pageCount - 1) : 0;
    if (this.vertical) {
      const max = el.scrollWidth - el.clientWidth;
      return max > 0 ? Math.min(1, Math.abs(el.scrollLeft) / max) : 0;
    }
    const max = el.scrollHeight - el.clientHeight;
    return max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0;
  }

  /** Where the screen is in this chapter: `top` of it (0..1) and how much of the chapter it `view`s (0..1). */
  private getView(): { top: number; view: number } {
    const el = this.doc?.documentElement;
    if (!el || this.fixed) return { top: 0, view: 1 };
    if (this.paged) return pageView(this.page, this.pageCount);
    const vert = this.vertical;
    const total = vert ? el.scrollWidth : el.scrollHeight, shown = vert ? el.clientWidth : el.clientHeight;
    const max = total - shown;
    if (max <= 1) return { top: 0, view: 1 };
    const pos = Math.min(max, Math.abs(vert ? el.scrollLeft : el.scrollTop));
    return { top: (pos >= max - 2 ? max : pos) / total, view: shown / total };
  }

  private percentNow(): number {
    const { top, view } = this.getView();
    return overallPercent(this.weights, this.index, top, view);
  }

  private atBookEnd(): boolean {
    const { top, view } = this.getView();
    return !!this.book && this.index >= this.book.spine.length - 1 && top + view >= 1 - 1e-6;
  }

  private setFraction(f: number, byTop = false) {
    const doc = this.doc;
    if (!doc || this.fixed) return;
    const el = doc.documentElement;
    f = Math.min(1, Math.max(0, f));
    if (this.paged) { this.goPage(byTop ? pageForTop(f, this.pageCount) : Math.round(f * (this.pageCount - 1)), true); return; }
    if (byTop && !this.vertical) { el.scrollTop = f * el.scrollHeight; return; }
    if (this.vertical) {
      const max = el.scrollWidth - el.clientWidth;
      el.scrollLeft = f * max * (this.bookWriting === "vertical-rl" ? -1 : 1);
      return;
    }
    el.scrollTop = f * Math.max(0, el.scrollHeight - el.clientHeight);
  }

  private goPage(p: number, silent = false) {
    const doc = this.doc, frame = this.frame;
    if (!doc || !frame) return;
    this.page = Math.min(this.pageCount - 1, Math.max(0, p));
    doc.documentElement.scrollLeft = this.sign() * this.page * this.geo.step;
    this.updateUi();
    if (silent) return;
    this.markMoved();
    if (!this.pacerTurning) this.tellPacer("moved");
  }

  private scrollToTarget(t: Element | Range, center = false) {
    const el = this.doc!.documentElement;
    if (this.paged) {
      const r = ("getClientRects" in t ? t.getClientRects()[0] : null) ?? t.getBoundingClientRect();
      this.goPage(this.pageOf(r), true);
    } else if ("startContainer" in t && !this.vertical) {
      const top = (t.getClientRects()[0] ?? t.getBoundingClientRect()).top;   // its own line: a paragraph can be longer than the screen
      el.scrollTop += top - (center ? el.clientHeight * 0.3 : 0);
    } else {
      const e = "startContainer" in t ? t.startContainer.parentElement : t;
      e?.scrollIntoView({ block: center ? "center" : "start", inline: "start" });
    }
  }

  /** True if the keyboard focus is in the given frame, nowhere in particular, or in this view's own page controls. */
  private hasKeyboard(frame: HTMLIFrameElement | null): boolean {
    if (this.app.workspace.getActiveViewOfType(EpubView) !== this) return false; // another tab has the keyboard
    const a = document.activeElement;
    if (!a || a === document.body || a === frame || a === this.slider) return true;
    return !!frame && (frame.contentDocument?.hasFocus() ?? false);
  }

  /** Give the keyboard to the page so arrow keys, space and page keys work without clicking first. */
  private focusReader() {
    const a = document.activeElement;
    if (a && this.root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a !== this.slider) return; // typing somewhere
    if (this.frame && !this.frame.hasClass("er-frame-hidden")) this.frame.contentWindow?.focus();
    else this.root.focus({ preventScroll: true });
  }

  /** Left (-1) or right (1) arrow: in a right-to-left book, left is forward. */
  private turnSide(side: 1 | -1) { this.turn((side * this.sign()) as 1 | -1); }

  /** Next or previous page (or screenful), moving on to the next chapter at the end. */
  private turn(dir: 1 | -1) {
    const doc = this.doc;
    if (!doc || !this.book) return;
    if (this.fixed) { void this.openChapter(this.index + dir, { fraction: 0 }); return; }
    if (this.paged) {
      const np = this.page + dir;
      if (np >= 0 && np < this.pageCount) this.goPage(np);
      else if (dir > 0) void this.openChapter(this.index + 1, { fraction: 0 });
      else if (this.index > 0) void this.openChapter(this.index - 1, { end: true });
      return;
    }
    const el = doc.documentElement;
    if (this.vertical) {
      // Lines run top to bottom and the reader moves sideways. At the end of the chapter, go on to the next one.
      const max = el.scrollWidth - el.clientWidth, pos = Math.abs(el.scrollLeft);
      if (dir > 0 && pos >= max - 2) void this.openChapter(this.index + 1, { fraction: 0 });
      else if (dir < 0 && pos <= 1 && this.index > 0) void this.openChapter(this.index - 1, { end: true });
      else el.scrollBy({ left: -dir * el.clientWidth * 0.9 * (this.bookWriting === "vertical-lr" ? -1 : 1), behavior: "smooth" });
      return;
    }
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    if (dir > 0 && atEnd) void this.openChapter(this.index + 1, { fraction: 0 });
    else if (dir < 0 && el.scrollTop <= 0 && this.index > 0) void this.openChapter(this.index - 1, { end: true });
    else el.scrollBy({ top: dir * el.clientHeight * 0.9, behavior: "smooth" });
  }

  // ------------------------------------------------------------------ status bar and saving

  /** The words next to the slider, and the same in a bubble above it while a finger is on it. */
  private showPlace(index: number, percent: number, page?: { now: number; count: number; book?: boolean }) {
    const title = this.book ? chapterTitle(this.book, index) || (this.headings.get(index) ?? "") : "";
    const pct = `${Math.round(percent * 100)}%`;
    const place = page ? `Page ${page.now} of ${page.count}` : "";
    const left = page ? page.count - page.now : 0;
    const short = !page || page.book || !Platform.isMobile ? place
      : left <= 0 ? "Last page in chapter" : `${left} ${left === 1 ? "page" : "pages"} left in chapter`;
    this.placeTitle.setText(title);
    this.placeInfo.setText(short);
    this.percentEl.setText(pct);
    this.dragInfo.empty();
    this.dragInfo.createSpan({ cls: "er-place-title", text: title });
    this.dragInfo.createSpan({ cls: "er-place-info", text: place ? `${place} · ${pct}` : pct });
  }

  // ------------------------------------------------------------------ dragging the slider

  /** Phones: move the slider from anywhere in its row, so a finger does not have to hit the thin track. */
  private dragByTouch(area: HTMLElement) {
    let finger: number | null = null;
    const follow = (e: PointerEvent) => {
      const r = this.slider.getBoundingClientRect();
      const at = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
      this.slider.value = String(Math.round(at * 1000));
      this.onDrag();
    };
    this.registerDomEvent(area, "pointerdown", (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      finger = e.pointerId;
      try { area.setPointerCapture(finger); } catch { /* the finger is already gone */ }
      follow(e);
    });
    this.registerDomEvent(area, "pointermove", (e) => { if (e.pointerId === finger) follow(e); });
    const lift = (e: PointerEvent) => { if (e.pointerId === finger) { finger = null; this.endDrag(); } };
    this.registerDomEvent(area, "pointerup", lift);
    this.registerDomEvent(area, "pointercancel", lift);
  }

  /** Which chapter, and where in it, the slider points at. */
  private locate(percent: number) {
    const total = Math.max(1, this.weights.reduce((a, b) => a + b, 0));
    return locateScreen(this.weights, percent, ((this.weights[this.index] ?? 0) * this.getView().view) / total);
  }

  private onDrag() {
    if (!this.book) return;
    if (!this.dragging) {
      this.dragging = true;
      this.keepBars();
      this.root.addClass("er-dragging");
      if (!this.seeking) this.pushHistory();
    }
    fillSlider(this.slider);
    this.wanted = Number(this.slider.value) / 1000;
    const index = this.locate(this.wanted).index;
    if (index !== this.index) this.showPlace(index, this.wanted);   // the page number follows once it is drawn
    void this.seek();
  }

  private endDrag() {
    if (!this.book) return;
    this.dragging = false;
    this.root.removeClass("er-dragging");
    this.wanted = Number(this.slider.value) / 1000;
    void this.seek();
  }

  /** Show the place under the slider while it moves. One chapter at a time: places passed over meanwhile are skipped. */
  private async seek() {
    if (this.seeking) return;
    this.seeking = true;
    try {
      while (this.wanted !== null && this.book) {
        const to = this.locate(this.wanted);
        this.wanted = null;
        if (to.index === this.index && this.doc) {
          this.setFraction(to.end ? 1 : to.fraction, !to.end);
          this.updateUi();
        } else {
          await this.openChapter(to.index, { ...(to.end ? { end: true } : { fraction: to.fraction, top: true }), silent: true });
        }
      }
    } finally {
      this.seeking = false;
    }
    if (this.dragging || !this.book) return;
    this.updateUi();
    this.markMoved();
    this.tellPacer("moved");
    if (this.byPointer) { this.byPointer = false; this.focusReader(); }   // arrow keys turn pages again
  }

  private updateUi() {
    const book = this.book;
    if (!book) return;
    const f = this.getFraction();
    const pct = this.percentNow();
    const view = this.getView(), screen = screenOf(view.top, view.view);
    const page = this.fixed ? { now: this.index + 1, count: book.spine.length, book: true }
      : this.paged ? { now: this.page + 1, count: this.pageCount } : { now: screen.page, count: screen.count };
    this.showPlace(this.index, pct, page);
    this.pageNo.setText(`${page.now} / ${page.count}`);
    if (!this.dragging && !this.seeking) { this.slider.value = String(Math.round(pct * 1000)); fillSlider(this.slider); }   // never pull the slider from under a finger
    this.root.style.setProperty("--er-progress", `${(pct * 100).toFixed(1)}%`);
    const atStart = this.index <= 0 && f <= 0, atEnd = this.index >= book.spine.length - 1 && this.atBookEnd();
    const rtl = this.sign() < 0;
    this.prevPg.disabled = rtl ? atEnd : atStart;
    this.nextPg.disabled = rtl ? atStart : atEnd;
    // A button that just turned off cannot keep the keyboard: hand it back to the page.
    if (document.activeElement === this.prevPg && this.prevPg.disabled || document.activeElement === this.nextPg && this.nextPg.disabled) this.focusReader();
    this.tocPanel.querySelectorAll(".er-toc-item").forEach((n) => n.removeClass("is-current"));
    let cur: Element | null = null;
    this.tocPanel.querySelectorAll<HTMLElement>(".er-toc-item").forEach((n) => { if (Number(n.dataset.spine) <= this.index) cur = n; });
    (cur as HTMLElement | null)?.addClass("is-current");
  }

  private markMoved() {
    this.dirty = true;
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.flushSave(), 1500);
  }

  async flushSave() {
    if (this.saveTimer) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
    const book = this.book;
    if (!book || !this.dirty || !this.file) return;
    this.dirty = false;
    const f = this.getFraction();
    const pct = this.percentNow();
    const key = `${this.index}:${f.toFixed(4)}`;
    if (key === this.lastSaved) return;
    this.lastSaved = key;
    const p = makeProgress(
      this.progress,
      { ...this.bookKey, path: this.file.path },
      { spine: this.index, href: book.spine[this.index].path, fraction: f },
      pct,
      Date.now(),
    );
    this.progress = p;
    try { const saved = await this.plugin.places.save(p); if (this.progress === p) this.progress = saved; for (const l of this.plugin.libraries) l.redrawSoon(); } catch (e) { console.error("EPUB File Reader: could not save the reading place", e); }
  }

  // ------------------------------------------------------------------ events inside the chapter

  private attachFrameEvents(doc: Document) {
    let sx = 0, sy = 0, st = 0, sy0AtEdge = 0;
    // While the bars show, the page is a small card: a tap only brings it back to full size, whatever it lands on.
    // Caught before anything else in the page, so a pacer does not take it as "go on from this word".
    doc.addEventListener("click", (e) => {
      if (!this.full || this.root.hasClass("er-ui-hidden")) return;
      e.preventDefault(); e.stopImmediatePropagation();
      this.hideBars();
    }, { capture: true });
    doc.addEventListener("click", (e) => this.onFrameClick(e));
    doc.addEventListener("mousedown", () => { this.menu?.hide(); this.menu = null; });
    doc.addEventListener("contextmenu", (e) => this.onFrameMenu(e));
    doc.addEventListener("keydown", (e) => this.onKey(e));
    doc.addEventListener("scroll", () => {
      if (this.settling || this.paged) return;
      this.updateUi();
      this.markMoved();
    }, { passive: true });
    doc.addEventListener("wheel", (e) => {
      if (!this.paged) { this.onOverscroll(e.deltaY); return; }
      e.preventDefault();
      const now = Date.now();
      if (now - this.wheelAt < 350 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 4) return;
      this.wheelAt = now;
      this.turn((e.deltaY || e.deltaX) > 0 ? 1 : -1);
    }, { passive: false });
    doc.addEventListener("touchstart", (e) => {
      const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now();
      sy0AtEdge = this.edgeState();
    }, { passive: true });
    doc.addEventListener("touchmove", (e) => {
      // scrolling to read also puts the bars away
      if (!this.paged && Math.abs(e.touches[0].clientY - sy) > 30) this.hideBars();
    }, { passive: true });
    doc.addEventListener("touchend", (e) => {
      if (e.changedTouches.length === 0) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (!this.paged) {
        // a firm swipe past the end (or start) of a chapter in scroll mode moves to the next (or previous) chapter
        if (sy0AtEdge !== 0 && Math.abs(dy) > 70 && Math.abs(dy) > Math.abs(dx) && Math.sign(-dy) === sy0AtEdge) this.changeChapterBy(sy0AtEdge as 1 | -1);
        return;
      }
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - st < 800) {
        this.busyUntil = Date.now() + 400;
        this.hideBars();
        this.turn(dx < 0 ? this.sign() as 1 | -1 : (-this.sign() as 1 | -1));
      }
    }, { passive: true });
  }

  /** 1 if the scroll-mode page is at its very end, -1 at its very start, else 0. */
  private edgeState(): number {
    const el = this.doc?.documentElement;
    if (!el || this.paged || this.fixed || this.vertical) return 0;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) return this.index < this.book!.spine.length - 1 ? 1 : 0;
    if (el.scrollTop <= 0) return this.index > 0 ? -1 : 0;
    return 0;
  }

  private changeChapterBy(dir: 1 | -1) {
    void this.openChapter(this.index + dir, dir > 0 ? { fraction: 0 } : { end: true });
  }

  /** Keep scrolling past the end of a chapter (mouse wheel) to go on to the next one. */
  private onOverscroll(dy: number) {
    const edge = this.edgeState();
    const now = Date.now();
    if (edge === 0 || Math.sign(dy) !== edge) { this.overscroll = 0; return; }
    if (now - this.overscrollAt > 700) this.overscroll = 0;
    this.overscrollAt = now;
    this.overscroll += Math.abs(dy);
    if (this.overscroll >= 160) { this.overscroll = 0; this.changeChapterBy(edge as 1 | -1); }
  }

  private onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) { if (e.key === "Escape") this.closePanels(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const rtl = this.sign() < 0;
    let handled = true;
    switch (e.key) {
      case "Escape": if (!this.closePanels() && !this.hidePopups()) handled = false; break;
      case "ArrowRight": this.turn(rtl ? -1 : 1); break;
      case "ArrowLeft": this.turn(rtl ? 1 : -1); break;
      case "PageDown": this.turn(1); break;
      case "PageUp": this.turn(-1); break;
      case " ": this.turn(e.shiftKey ? -1 : 1); break;
      case "ArrowDown": if (this.paged || this.fixed) this.turn(1); else this.doc?.documentElement.scrollBy({ top: 60 }); break;
      case "ArrowUp": if (this.paged || this.fixed) this.turn(-1); else this.doc?.documentElement.scrollBy({ top: -60 }); break;
      case "Home": void this.openChapter(this.index, { fraction: 0 }); break;
      case "End": void this.openChapter(this.index, { end: true }); break;
      default: handled = false;
    }
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }

  private onFrameClick(e: MouseEvent) {
    const doc = this.doc;
    if (!doc || !this.book) return;
    this.highlights()?.delete("er-link");
    const target = e.target as Element;
    if (this.popup && !target.closest("a")) { this.hidePopups(); return; }
    if (this.closePanels()) return;
    const a = target.closest("a");
    if (a) { this.onLink(e, a); return; }
    const img = target.closest("img, image");
    if (img) { this.openLightbox(img); return; }
    if (doc.getSelection()?.toString()) return;
    if (Date.now() < this.busyUntil) return;
    const touchLike = Platform.isMobile || (e as PointerEvent).pointerType === "touch";
    if (!touchLike) return;
    const w = this.frame!.clientWidth;
    const x = e.clientX / w;
    if ((this.paged || this.fixed) && (x < 0.3 || x > 0.7)) {
      const forward = (x > 0.7) === (this.sign() > 0);
      this.hideBars();
      this.turn(forward ? 1 : -1);
    } else {
      if (this.root.hasClass("er-ui-hidden")) this.showBars(); else this.hideBars();
    }
  }

  // ------------------------------------------------------------------ links from and to notes

  /** Obsidian opened a link such as [[Book.epub#section=4&selection=120,180]]. The saved place stays until the reader reads on from here,
   *  and the Back arrow returns to it. */
  setEphemeralState(state: unknown) {
    super.setEphemeralState(state);
    const subpath = (state as { subpath?: unknown } | null)?.subpath, place = this.book && typeof subpath === "string" ? findPlace(this.book, subpath) : null;
    if (!place) return;
    this.pushHistory();
    void this.openChapter(place.section, { place, fragment: place.fragment, silent: true });
  }

  private highlights() { return (this.doc?.defaultView as FrameWindow | null)?.CSS?.highlights; }

  /** Colour the text a link points at, until the next click. */
  private showLinked(range: Range) {
    const win = this.doc?.defaultView as FrameWindow | null;
    if (win?.Highlight) this.highlights()?.set("er-link", new win.Highlight(range));
  }

  private linkTo(place: Place): string {
    const chapter = chapterTitle(this.book!, place.section) || this.headings.get(place.section) || `${Math.round(this.percentNow() * 100)}%`;
    return this.app.fileManager.generateMarkdownLink(this.file!, "", placeLink(place), linkText(shortTitle(this.bookKey.title), chapter));
  }

  /** The words at the top of the screen. */
  private placeNow(): Place {
    const hold = this.holdPlace();
    return { section: this.index, from: hold && !hold.atStart ? lettersOf(hold.doc, hold.word).from : undefined };
  }

  private selected(): { text: string; link: string } | null {
    const doc = this.doc, sel = doc?.getSelection();
    if (!doc || !this.book || !sel?.rangeCount || !sel.toString().trim()) return null;
    return { text: sel.toString(), link: this.linkTo({ section: this.index, ...lettersOf(doc, sel.getRangeAt(0)) }) };
  }

  private copy(text: string) { void navigator.clipboard.writeText(text); }

  /** What can be copied for a note: the selected text, or this page. */
  private copies(): { title: string; icon: string; text: string }[] {
    const picked = this.selected();
    return picked ? [
      { title: "Copy as quote", icon: "quote", text: asQuote(picked.text, picked.link) },
      { title: "Copy link to selection", icon: "link", text: picked.link },
    ] : [{ title: "Copy link to this page", icon: "link", text: this.linkTo(this.placeNow()) }];
  }

  /** Right-click: the same choices as in a PDF. Phones have their own bar over selected text; there these are in the three-dot menu. */
  private onFrameMenu(e: MouseEvent) {
    if (Platform.isMobile || !this.book || !this.frame) return;
    e.preventDefault();
    const menu = (this.menu = new Menu()), plain = this.selected()?.text;
    const copies = plain ? [{ title: "Copy", icon: "copy", text: plain }, ...this.copies()] : this.copies();
    for (const c of copies) menu.addItem((i) => i.setTitle(c.title).setIcon(c.icon).onClick(() => this.copy(c.text)));
    const box = this.frame.getBoundingClientRect(), scale = box.width / this.frame.clientWidth;
    menu.showAtPosition({ x: box.x + e.clientX * scale, y: box.y + e.clientY * scale });
  }

  // ------------------------------------------------------------------ links and footnotes in the book

  private onLink(e: MouseEvent, a: Element) {
    const href = a.getAttribute("href") ?? a.getAttribute("xlink:href");
    if (!href) return;
    e.preventDefault();
    if (isExternal(href)) {
      if (/^(https?:|mailto:)/i.test(href)) window.open(href, "_blank");
      return;
    }
    const book = this.book!;
    const here = book.spine[this.index].path;
    const r = resolveHref(here, href);
    if (this.looksLikeNote(a, r.fragment)) { void this.showNote(a, r.path, r.fragment); return; }
    const i = book.spine.findIndex((s) => s.path === r.path);
    if (i < 0) { new Notice("That link points outside this book."); return; }
    this.pushHistory();
    if (i === this.index) {
      const t = r.fragment ? this.doc!.getElementById(r.fragment) : null;
      if (t) { this.scrollToTarget(t); this.updateUi(); this.markMoved(); this.tellPacer("moved"); } else this.setFraction(0);
    } else void this.openChapter(i, r.fragment ? { fragment: r.fragment } : { fraction: 0 });
  }

  private looksLikeNote(a: Element, fragment: string): boolean {
    if (!fragment) return false;
    const type = `${a.getAttribute("epub:type") ?? ""} ${a.getAttribute("role") ?? ""}`;
    if (/noteref|doc-noteref/.test(type)) return true;
    const label = (a.textContent ?? "").trim();
    return label.length <= 4 && /^[[(]?(\d+|[ivxIVX]+|[*†‡§#])[\])]?\.?$/.test(label) && !!a.closest("sup,.footnote,.noteref,[class*=fn],[class*=note]");
  }

  private async noteDoc(path: string): Promise<Document | null> {
    if (path === this.book!.spine[this.index].path && this.doc) return this.doc;
    const hit = this.noteDocs.get(path);
    if (hit) return hit;
    const item = this.book!.spine.find((s) => s.path === path);
    if (!item || !this.zip) return null;
    const d = parseChapter(decodeText(await this.zip.read(path)), item.mediaType);
    this.noteDocs.set(path, d);
    if (this.noteDocs.size > 4) this.noteDocs.delete(this.noteDocs.keys().next().value as string);
    return d;
  }

  private async showNote(a: Element, path: string, fragment: string) {
    const d = await this.noteDoc(path);
    let el: Element | null = d ? d.getElementById(fragment) ?? d.getElementsByName(fragment)[0] ?? null : null;
    if (el && !/^(ASIDE|LI|P|DIV|SECTION|BLOCKQUOTE|DD)$/.test(el.tagName)) el = el.closest("aside,li,p,div,dd") ?? el;
    if (!el) { this.navigateTo(path, fragment); return; }
    this.hidePopups();
    const pop = this.stage.createDiv({ cls: "er-popup" });
    const body = pop.createDiv({ cls: "er-popup-body" });
    body.append(plainCopy(el));
    const foot = pop.createDiv({ cls: "er-popup-foot" });
    foot.createEl("button", { text: "Go to note" }).onclick = () => { this.hidePopups(); this.navigateTo(path, fragment); };
    foot.createEl("button", { text: "Close" }).onclick = () => this.hidePopups();
    this.popup = pop;
    const frameBox = this.frame!.getBoundingClientRect();
    const stageBox = this.stage.getBoundingClientRect();
    const r = a.getBoundingClientRect();
    if (!Platform.isMobile) {
      const left = Math.min(Math.max(8, frameBox.left - stageBox.left + r.left - 20), stageBox.width - pop.offsetWidth - 8);
      const below = r.bottom + frameBox.top - stageBox.top + 8;
      const top = below + pop.offsetHeight > stageBox.height - 8 ? Math.max(8, r.top + frameBox.top - stageBox.top - pop.offsetHeight - 8) : below;
      pop.style.left = `${left}px`; pop.style.top = `${top}px`;
    }
  }

  private navigateTo(path: string, fragment: string) {
    const i = this.book!.spine.findIndex((s) => s.path === path);
    if (i < 0) return;
    this.pushHistory();
    void this.openChapter(i, fragment ? { fragment } : { fraction: 0 });
  }

  private hidePopups(): boolean {
    const had = !!this.popup;
    this.popup?.remove(); this.popup = null;
    return had;
  }

  private pushHistory() {
    this.history.push({ index: this.index, fraction: this.getFraction() });
    if (this.history.length > 30) this.history.shift();
    this.backBtn.removeClass("er-hidden");
  }

  private goBack() {
    const h = this.history.pop();
    if (!h) return;
    if (this.history.length === 0) this.backBtn.addClass("er-hidden");
    void this.openChapter(h.index, { fraction: h.fraction });
  }

  // ------------------------------------------------------------------ picture viewer

  private openLightbox(img: Element) {
    const src = img.getAttribute("src") ?? img.getAttribute("href") ?? img.getAttribute("xlink:href");
    if (!src) return;
    this.closeLightbox();
    const box = this.root.createDiv({ cls: "er-lightbox" });
    const pic = box.createEl("img", { attr: { src, alt: img.getAttribute("alt") ?? "" } });
    const close = box.createEl("button", { cls: "er-lightbox-close clickable-icon", attr: { "aria-label": "Close picture", type: "button" } });
    setIcon(close, "x");
    close.onclick = (e) => { e.stopPropagation(); this.closeLightbox(); };
    pic.onclick = (e) => { e.stopPropagation(); box.toggleClass("is-zoomed", !box.hasClass("is-zoomed")); };
    box.onclick = () => this.closeLightbox();
    this.lightbox = box;
  }
  private closeLightbox(): boolean {
    const had = !!this.lightbox;
    this.lightbox?.remove(); this.lightbox = null;
    return had;
  }

  // ------------------------------------------------------------------ panels

  private togglePanel(which: "toc" | "search" | "settings") {
    const panel = which === "toc" ? this.tocPanel : which === "search" ? this.searchPanel : this.settingsPanel;
    const open = !panel.hasClass("is-open");
    this.closePanels();
    if (!open) return;
    if (this.full) this.hideBars();   // the panel takes the full height, with no bars above or below it
    panel.addClass("is-open");
    // The panel is still sliding in: without preventScroll the browser would drag the whole page towards the box.
    if (which === "search") window.setTimeout(() => this.searchInput.focus({ preventScroll: true }), 50);
    if (which === "toc") panel.querySelector(".is-current")?.scrollIntoView({ block: "center" });
    if (which === "settings") this.refreshSettingsPanel();
  }

  /** Close panels and the picture viewer. True if something was open. */
  private closePanels(): boolean {
    let any = this.closeLightbox();
    for (const p of [this.tocPanel, this.searchPanel, this.settingsPanel]) {
      if (p?.hasClass("is-open")) {
        p.removeClass("is-open"); any = true;
        if (p.contains(document.activeElement)) this.focusReader(); // the panel is gone, so is the focus inside it
      }
    }
    return any;
  }

  /** Commands use these. */
  openContents() { this.togglePanel("toc"); }
  openSearch() { this.togglePanel("search"); }
  openSettings() { this.togglePanel("settings"); }
  nextPage() { this.turn(1); }
  previousPage() { this.turn(-1); }

  private buildToc() {
    const book = this.book!;
    const p = this.tocPanel;
    p.empty();
    const head = p.createDiv({ cls: "er-panel-head" });
    this.coverUrl && URL.revokeObjectURL(this.coverUrl);
    this.coverUrl = null;
    if (book.coverPath && this.zip) {
      const cover = head.createEl("img", { cls: "er-cover" });
      void this.zip.read(book.coverPath).then((b) => {
        this.coverUrl = URL.createObjectURL(new Blob([b as BlobPart], { type: this.res?.mediaType(book.coverPath!) }));
        cover.src = this.coverUrl;
      }).catch(() => cover.remove());
    }
    const info = head.createDiv({ cls: "er-book-info" });
    info.createDiv({ cls: "er-book-title", text: this.bookKey.title });
    if (this.bookKey.author) info.createDiv({ cls: "er-book-author", text: this.bookKey.author });
    const list = p.createDiv({ cls: "er-toc" });
    const wanted = new Set(["cover", "titlepage", "toc", "bodymatter", "text"]);
    const extra = book.landmarks.filter((l) => wanted.has(l.type) && !book.toc.some((t) => t.path === l.path && t.fragment === l.fragment));
    for (const l of extra) this.tocRow(list, l.label || l.type, l.spineIndex, l.fragment, 0);
    for (const t of book.toc) this.tocRow(list, t.label, t.spineIndex, t.fragment, t.depth);
  }

  private tocRow(list: HTMLElement, label: string, spine: number, fragment: string, depth: number) {
    const row = list.createDiv({ cls: "er-toc-item", text: label });
    row.dataset.spine = String(spine);
    row.style.paddingLeft = `${12 + depth * 16}px`;
    row.onclick = () => {
      this.closePanels();
      this.pushHistory();
      void this.openChapter(spine, fragment ? { fragment } : { fraction: 0 });
    };
  }

  // ------------------------------------------------------------------ search

  private buildSearchPanel() {
    const p = this.searchPanel;
    p.empty();
    const head = p.createDiv({ cls: "er-search-head" });
    this.searchInput = head.createEl("input", { type: "search", placeholder: "Search in this book", cls: "er-search-input" });
    this.searchInput.addEventListener("keydown", (e) => { if (e.key === "Enter") void this.runSearch(this.searchInput.value); });
    const go = head.createEl("button", { text: "Search", cls: "mod-cta" });
    go.onclick = () => void this.runSearch(this.searchInput.value);
    this.searchInfo = p.createDiv({ cls: "er-search-info" });
    this.searchList = p.createDiv({ cls: "er-search-list" });
  }

  private async chapterText(i: number): Promise<string> {
    const hit = this.textCache.get(i);
    if (hit !== undefined) return hit;
    const item = this.book!.spine[i];
    let text = "";
    if (!item.mediaType.startsWith("image/")) {
      try {
        const d = parseChapter(decodeText(await this.zip!.read(item.path)), item.mediaType);
        text = collectText(d.body).text;
      } catch { /* unreadable chapter: no text */ }
    }
    this.textCache.set(i, text);
    return text;
  }

  private async runSearch(query: string) {
    const book = this.book;
    if (!book) return;
    const q = query.trim();
    const token = ++this.searchToken;
    this.searchList.empty();
    this.query = q;
    if (!q) { this.searchInfo.setText(""); this.highlightSearch(-1); return; }
    let total = 0;
    const LIMIT = 300;
    for (let i = 0; i < book.spine.length && total < LIMIT; i++) {
      this.searchInfo.setText(`Searching… ${i + 1}/${book.spine.length}`);
      const text = await this.chapterText(i);
      if (token !== this.searchToken) return;
      const matches = findMatches(text, q);
      if (matches.length) {
        const title = chapterTitle(book, i) || `Section ${i + 1}`;
        const group = this.searchList.createDiv({ cls: "er-search-group" });
        group.createDiv({ cls: "er-search-chapter", text: title });
        matches.slice(0, LIMIT - total).forEach((m, k) => {
          total++;
          this.resultRow(group, text, m, i, k, q);
        });
      }
      if (i % 4 === 0) await sleep(0);
    }
    this.searchInfo.setText(total ? `${total >= LIMIT ? `First ${LIMIT}` : total} result${total === 1 ? "" : "s"}` : "No results");
    this.highlightSearch(-1);
  }

  private resultRow(group: HTMLElement, text: string, m: Match, spine: number, ordinal: number, query: string) {
    const sn = snippet(text, m);
    const row = group.createDiv({ cls: "er-search-result" });
    row.append(sn.before);
    row.createEl("mark", { text: sn.match });
    row.append(sn.after);
    row.onclick = () => {
      if (Platform.isMobile) this.closePanels();
      this.pushHistory();
      if (spine === this.index) { this.highlightSearch(ordinal); this.updateUi(); this.markMoved(); this.tellPacer("moved"); }
      else void this.openChapter(spine, { search: { query, ordinal }, fraction: 0 });
    };
  }

  /** Mark every match of the current search in this chapter; `active` is the one to scroll to (-1 for none). */
  private highlightSearch(active: number) {
    const doc = this.doc;
    if (!doc) return;
    const win = doc.defaultView as FrameWindow | null, reg = this.highlights();
    reg?.delete("er-search"); reg?.delete("er-search-active");
    if (!this.query) return;
    const { text, runs } = collectText(doc.body);
    const matches = findMatches(text, this.query);
    const ranges = matches.map((m) => rangeAt(doc, runs, m.index, m.index + m.length)).filter((r): r is Range => !!r);
    if (reg && win?.Highlight) {
      reg.set("er-search", new win.Highlight(...ranges));
      if (active >= 0 && ranges[active]) reg.set("er-search-active", new win.Highlight(ranges[active]));
    }
    if (active >= 0 && ranges[active]) {
      const r = ranges[active];
      if (!reg) { const s = doc.getSelection(); s?.removeAllRanges(); s?.addRange(r); }
      this.scrollToTarget(r, true);
    }
  }

  // ------------------------------------------------------------------ settings panel

  private buildSettingsPanel() {
    const p = this.settingsPanel;
    p.empty();
    this.setters.clear();
    p.createDiv({ cls: "er-panel-title", text: "Reading" });

    this.segmented(p, "Theme", "theme", THEME_NAMES);
    this.segmented(p, "Night light", "night", NIGHT_NAMES, (v) => void this.plugin.setNight(v as Tint | "off"));
    this.segmented(p, "", "nightAuto", [["false", "By hand"], ["true", ""]], (v) => void this.plugin.setNightAuto(v === "true"));
    p.createDiv({ cls: "er-hint er-night-hint", text: "The page is black while the night light is on." });
    this.segmented(p, "Layout", "mode", [["scroll", "Scroll"], ["page", "Pages"]]);
    this.segmented(p, "Pages per view", "columns", [["1", "One"], ["2", "Two"]]);
    this.segmented(p, "Look", "look", [["reading", "Reading"], ["book", "Book's own"]]);
    this.slider2(p, "Text size", "fontSize", 60, 300, 5, (v) => `${v}%`);
    const font = p.createDiv({ cls: "er-row", attr: { "data-row": "fontFamily" } });
    font.createDiv({ cls: "er-row-label", text: "Font" });
    const sel = font.createEl("select", { cls: "dropdown" });
    this.fontSelect = sel;
    for (const [v, t] of [["serif", "Serif"], ["sans", "Sans"], ["obsidian", "Obsidian's font"], ["mono", "Monospace"]] as const) sel.createEl("option", { value: v, text: t });
    sel.onchange = () => this.change({ fontFamily: sel.value as ReaderSettings["fontFamily"] });
    this.slider2(p, "Line spacing", "lineHeight", 1, 2.4, 0.1, (v) => v.toFixed(1));
    this.slider2(p, "Margins", "margin", 0, MAX_MARGIN, 1, (v) => `${v}%`);
    if (Platform.isMobile) this.segmented(p, "Page number", "pageNumber", [["false", "Hide"], ["true", "Show"]], (v) => this.change({ pageNumber: v === "true" }));
    p.createDiv({ cls: "er-hint", text: "Font and spacing apply to the reading look. In the book's own look only the size and margins change." });
    this.refreshSettingsPanel();
  }

  private segmented<K extends keyof ReaderSettings>(p: HTMLElement, label: string, key: K, options: [string, string][], pick?: (value: string) => void) {
    const row = p.createDiv({ cls: "er-row", attr: { "data-row": key } });
    if (label) row.createDiv({ cls: "er-row-label", text: label });
    const seg = row.createDiv({ cls: "er-seg" });
    for (const [value, text] of options) {
      const b = seg.createEl("button", { text, attr: { "data-value": value, type: "button" } });
      b.onclick = () => (pick ? pick(value) : this.change({ [key]: key === "columns" ? Number(value) : value }));
    }
  }

  private slider2(p: HTMLElement, label: string, key: "fontSize" | "lineHeight" | "margin", min: number, max: number, step: number, fmt: (v: number) => string) {
    const row = p.createDiv({ cls: "er-row", attr: { "data-row": key } });
    const head = row.createDiv({ cls: "er-row-head" });
    head.createDiv({ cls: "er-row-label", text: label });
    const val = head.createDiv({ cls: "er-row-value" });
    const input = row.createEl("input", { type: "range", attr: { "data-ignore-swipe": "true" } });
    input.min = String(min); input.max = String(max); input.step = String(step);
    input.oninput = () => { val.setText(fmt(Number(input.value))); fillSlider(input); this.preview({ [key]: Number(input.value) }); };
    input.onchange = () => this.change({ [key]: Number(input.value) });
    this.setters.set(key, (v) => { input.value = String(v); val.setText(fmt(v)); fillSlider(input); });
  }

  private refreshSettingsPanel() {
    const p = this.settingsPanel;
    if (!p) return;
    const s = this.s;
    p.querySelectorAll<HTMLElement>(".er-seg").forEach((seg) => {
      const key = (seg.parentElement as HTMLElement).dataset.row as keyof ReaderSettings;
      seg.querySelectorAll("button").forEach((b) => {
        b.toggleClass("is-active", b.dataset.value === (key === "night" ? this.plugin.night.now : String(s[key])));
        if (key === "nightAuto" && b.dataset.value === "true") b.setText(`${s.nightFrom} to ${s.nightTo}`);
        if (key !== "theme") return;
        const c = this.colors(b.dataset.value as ThemeName);
        b.style.setProperty("--er-page", c.bg);
        b.style.setProperty("--er-ink", c.fg);
      });
    });
    if (this.fontSelect) this.fontSelect.value = s.fontFamily;
    for (const key of ["fontSize", "lineHeight", "margin"] as const) this.setters.get(key)?.(s[key]);
    p.toggleClass("is-book-look", s.look === "book");
    p.toggleClass("is-scroll", s.mode === "scroll");
    p.toggleClass("is-night", this.plugin.night.now !== "off");
    this.root.toggleClass("er-show-pageno", s.pageNumber);
  }

  /** While a settings slider moves, show the result on the page at once. It is saved when the slider is let go. */
  private preview(patch: Partial<ReaderSettings>) {
    this.plugin.settings = cleanSettings({ ...this.plugin.settings, ...patch });
    if (this.previewing) return;
    this.previewing = true;
    window.requestAnimationFrame(() => { this.previewing = false; this.relayout(); });
  }

  private change(patch: Partial<ReaderSettings>) {
    void this.plugin.updateSettings(patch);
  }
}
