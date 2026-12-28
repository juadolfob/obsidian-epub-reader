import { Notice, Platform, Plugin, PluginSettingTab, Setting, TFile, TFolder } from "obsidian";
import type { EventRef, SettingDefinitionItem } from "obsidian";
import { EpubView, VIEW_TYPE } from "./src/view.ts";
import { CardStore, LibraryBlock } from "./src/library.ts";
import { ProgressStore } from "./src/progress-store.ts";
import { Tracker } from "./src/track.ts";
import { BookCache, registerEmbeds } from "./src/embed.ts";
import { NightLight } from "./src/night.ts";
import type { Tint } from "./src/night.ts";
import { addToBlock, fileId, listedIn, renameInBlocks } from "./src/shelf.ts";
import { cleanSettings, DEFAULT_SETTINGS, loadSettings, OLD_PROGRESS_FOLDERS } from "./src/settings.ts";
import type { ReaderSettings } from "./src/settings.ts";

/** Reading places for all devices. Directly in the config folder: Obsidian Sync skips the folders in there. */
const SHARED_FILE = "epub-reader-progress.json";
const SHARE_AFTER = 20_000;   // the shared file is sent whole each time, so not for every page

export default class EpubReaderPlugin extends Plugin {
  settings: ReaderSettings = DEFAULT_SETTINGS;
  readonly cards = new CardStore(this);
  readonly books = new BookCache(this);
  readonly openGroups = new Set<string>(["Reading now"]);   // the dashboard groups that are unfolded
  readonly places = new ProgressStore(this.app.vault.adapter, () => ({
    shared: `${this.app.vault.configDir}/${SHARED_FILE}`,
    own: `${this.ownFolder()}/progress`,
    old: [this.settings.progressFolder, ...OLD_PROGRESS_FOLDERS].filter(Boolean),
  }), () => this.shareSoon());
  private readonly tracker = new Tracker(this);
  readonly night = new NightLight(this, () => this.settings, () => { for (const v of this.readers()) v.onSettingsChanged(); });
  private shareTimer: number | null = null;
  listed: string[] = [];   // what the dashboard lists: of the notes, only those keep a place
  private noteEdits: Promise<unknown> = Promise.resolve();
  readonly libraries = new Set<LibraryBlock>();   // the book dashboards on screen

  async onload() {
    // Phones read in pages by default; desktop scrolls. The saved choice wins.
    const defaults: ReaderSettings = { ...DEFAULT_SETTINGS, mode: Platform.isMobile ? "page" : "scroll" };
    this.settings = loadSettings(await this.loadData(), defaults);

    this.registerView(VIEW_TYPE, (leaf) => new EpubView(leaf, this));
    try {
      this.registerExtensions(["epub"], VIEW_TYPE);
    } catch (e) {
      new Notice("EPUB File Reader: another plugin already opens .epub files. Turn that one off to read books here.");
      console.error("EPUB File Reader: could not register .epub", e);
    }

    registerEmbeds(this);
    this.night.start();
    this.registerMarkdownCodeBlockProcessor("epub-library", (source, el, ctx) => { ctx.addChild(new LibraryBlock(el, this, source, ctx)); });
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!(file instanceof TFolder) && !(file instanceof TFile && /^(epub|pdf|md)$/i.test(file.extension))) return;
      if (!this.settings.dashboard || file.path === this.settings.dashboard) return;
      menu.addItem((i) => i.setTitle("Add to book dashboard").setIcon("library").onClick(() => void this.addToDashboard(file.path)));
    }));
    this.registerEvent(this.app.vault.on("rename", (file, old) => {
      this.followRename(old, file.path);
      if (file instanceof TFile && /^md$/i.test(file.extension)) {
        void this.places.refile(fileId(old), { id: fileId(file.path), title: file.basename, author: "", path: file.path });
      }
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => { if (file.path === this.settings.dashboard) void this.readList(); }));
    this.app.workspace.onLayoutReady(() => { void this.readList(); void this.places.all(); });
    this.tracker.start();

    // "raw" tells about files in the config folder too. Not in the documented API; without it, places from another device
    // show up when a book or the dashboard is opened.
    const vault = this.app.vault as unknown as { on(name: "raw", fn: (path: string) => void): EventRef };
    this.registerEvent(vault.on("raw", (path) => { if (path === `${this.app.vault.configDir}/${SHARED_FILE}`) void this.placesChanged(); }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => { if (leaf?.view instanceof EpubView) void leaf.view.follow(); }));
    this.registerDomEvent(document, "visibilitychange", () => { if (document.hidden) void this.leave(); });
    this.addCommand({
      id: "insert-library",
      name: "Insert book dashboard",
      editorCallback: (editor) => editor.replaceSelection("```epub-library\n```\n"),
    });

    this.addCommand({
      id: "check",
      name: "Check that the plugin is running",
      callback: () => new Notice(`EPUB File Reader is running on ${Platform.isMobile ? "mobile" : "desktop"}.`),
    });
    const inBook = (name: string, id: string, run: (v: EpubView) => void) =>
      this.addCommand({
        id, name,
        checkCallback: (checking) => {
          const v = this.app.workspace.getActiveViewOfType(EpubView);
          if (!v) return false;
          if (!checking) run(v);
          return true;
        },
      });
    inBook("Show contents", "contents", (v) => v.openContents());
    inBook("Search in book", "search", (v) => v.openSearch());
    inBook("Reading settings", "settings", (v) => v.openSettings());
    inBook("Next page", "next-page", (v) => v.nextPage());
    inBook("Previous page", "previous-page", (v) => v.previousPage());
    inBook("Switch between scrolling and pages", "toggle-mode", () => void this.updateSettings({ mode: this.settings.mode === "page" ? "scroll" : "page" }));

    this.addCommand({
      id: "night-light",
      name: "Turn the night light on or off",
      callback: () => void this.setNight(this.night.now === "off" ? this.settings.night : "off"),
    });

    this.addSettingTab(new EpubReaderSettingTab(this));
  }

  /** The dashboard on screen is the one "Add to book dashboard" writes to. */
  async useDashboard(path: string) {
    if (this.settings.dashboard === path) return;
    this.settings.dashboard = path;
    await this.saveData(this.settings);
    await this.readList();
  }

  private async readList() {
    const note = this.app.vault.getAbstractFileByPath(this.settings.dashboard);
    this.listed = note instanceof TFile ? listedIn(await this.app.vault.read(note), note.parent?.isRoot() ? "" : note.parent?.path ?? "") : [];
  }

  private editDashboard(change: (note: string, folder: string) => string): Promise<boolean> {
    const job = this.noteEdits.then(async () => {
      const note = this.app.vault.getAbstractFileByPath(this.settings.dashboard);
      if (!(note instanceof TFile)) return false;
      const folder = note.parent?.isRoot() ? "" : note.parent?.path ?? "";
      const text = await this.app.vault.read(note), next = change(text, folder);
      if (next !== text) await this.app.vault.process(note, (now) => change(now, folder));
      return next !== text;
    });
    this.noteEdits = job.catch(() => undefined);
    return job;
  }

  private async addToDashboard(path: string) {
    if (!(this.app.vault.getAbstractFileByPath(this.settings.dashboard) instanceof TFile)) { new Notice("Open the note with your book dashboard once, then try again."); return; }
    const added = await this.editDashboard((note, folder) => addToBlock(note, path, folder));
    new Notice(added ? "Added to your book dashboard." : "It is already on your book dashboard.");
  }

  private followRename(from: string, to: string) {
    const note = this.settings.dashboard;
    if (!note) return;
    if (note === from || note.startsWith(`${from}/`)) void this.useDashboard(to + note.slice(from.length));
    void this.editDashboard((text) => renameInBlocks(text, from, to));
  }

  onunload() { void this.shareNow(); }

  private shareSoon() { this.shareTimer ??= window.setTimeout(() => void this.shareNow(), SHARE_AFTER); }

  private async shareNow() {
    if (this.shareTimer !== null) window.clearTimeout(this.shareTimer);
    this.shareTimer = null;
    try { await this.places.share(); } catch (e) { console.error("EPUB File Reader: could not share the reading places", e); }
  }

  /** The app goes to the background, where a phone may stop it: save and share now. */
  private async leave() {
    for (const v of this.readers()) await v.flushSave();
    if (this.shareTimer !== null) await this.shareNow();
  }

  /** The shared file was written, here or by a sync: show what is new. */
  private async placesChanged() {
    await this.places.all();
    for (const l of this.libraries) l.redrawSoon();
    for (const v of this.readers()) void v.follow();
    this.tracker.follow();
  }

  /** The open books. A tab that has not been opened yet (a deferred view) has no reader. */
  private readers(): EpubView[] {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view).filter((v) => v instanceof EpubView);
  }

  /** Small covers for the book dashboard. They can be deleted: they are made again. */
  coverFolder(): string { return `${this.ownFolder()}/covers`; }

  private ownFolder(): string { return this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`; }

  /** The night light, chosen by hand. */
  setNight(tint: Tint | "off"): Promise<void> {
    return this.updateSettings({ ...(tint === "off" ? {} : { night: tint }), nightOn: tint !== "off", nightSet: Date.now() });
  }

  /** By the clock from now on, or back to by hand, as it is now. */
  setNightAuto(nightAuto: boolean): Promise<void> {
    return this.updateSettings({ nightAuto, nightOn: this.night.now !== "off", nightSet: 0 });
  }

  async updateSettings(patch: Partial<ReaderSettings>) {
    this.settings = cleanSettings({ ...this.settings, ...patch });
    this.night.update();
    await this.saveData(this.settings);
    for (const v of this.readers()) v.onSettingsChanged();
  }
}

const NIGHT_DESC = "Takes the blue light out of everything in Obsidian between these times. Choose the colour in the three-dot menu of a book.";
const RESET_DESC = "Back to the default theme, text size, font, spacing and margins.";

class EpubReaderSettingTab extends PluginSettingTab {
  constructor(private plugin: EpubReaderPlugin) {
    super(plugin.app, plugin);
  }

  private async reset() {
    const { progressFolder, dashboard } = this.plugin.settings;
    await this.plugin.updateSettings({ ...DEFAULT_SETTINGS, mode: Platform.isMobile ? "page" : "scroll", progressFolder, dashboard });
    new Notice("Reading settings reset.");
  }

  private nightRow(setting: Setting) {
    const time = (key: "nightFrom" | "nightTo", label: string) => {
      const input = setting.controlEl.createEl("input", { type: "time", attr: { "aria-label": label } });
      input.value = this.plugin.settings[key];
      input.onchange = () => { if (input.value) void this.plugin.updateSettings({ [key]: input.value }); };
    };
    time("nightFrom", "From"); time("nightTo", "To");
    setting.addToggle((t) => t.setValue(this.plugin.settings.nightAuto).onChange((v) => void this.plugin.setNightAuto(v)));
  }

  // Obsidian 1.13 and later: declarative settings, so they show up in the settings search.
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { name: "Night light by the clock", desc: NIGHT_DESC, render: (setting) => this.nightRow(setting) },
      {
        name: "Reset reading settings",
        desc: RESET_DESC,
        render: (setting) => { setting.addButton((b) => b.setButtonText("Reset").onClick(() => void this.reset())); },
      },
    ];
  }

  // Older Obsidian (before 1.13) draws the tab this way instead.
  display() {
    const { containerEl } = this;
    containerEl.empty();
    this.nightRow(new Setting(containerEl).setName("Night light by the clock").setDesc(NIGHT_DESC));
    new Setting(containerEl)
      .setName("Reset reading settings")
      .setDesc(RESET_DESC)
      .addButton((b) => b.setButtonText("Reset").onClick(() => void this.reset()));
  }
}
