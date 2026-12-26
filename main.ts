import { Notice, Platform, Plugin, PluginSettingTab, Setting, TFile, TFolder } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import { EpubView, VIEW_TYPE } from "./src/view.ts";
import { CardStore, LibraryBlock } from "./src/library.ts";
import { ProgressStore } from "./src/progress-store.ts";
import { Tracker } from "./src/track.ts";
import { addToBlock, fileId, listedIn, renameInBlocks } from "./src/shelf.ts";
import { cleanSettings, DEFAULT_SETTINGS, loadSettings } from "./src/settings.ts";
import type { ReaderSettings } from "./src/settings.ts";

export default class EpubReaderPlugin extends Plugin {
  settings: ReaderSettings = DEFAULT_SETTINGS;
  readonly cards = new CardStore(this);
  readonly openGroups = new Set<string>(["Reading now"]);   // the dashboard groups that are unfolded
  readonly places = new ProgressStore(this.app.vault.adapter, () => this.progressFolder(), () => this.defaultProgressFolder());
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

    this.registerMarkdownCodeBlockProcessor("epub-library", (source, el, ctx) => { ctx.addChild(new LibraryBlock(el, this, source, ctx)); });
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!(file instanceof TFolder) && !(file instanceof TFile && /^(epub|pdf|md)$/i.test(file.extension))) return;
      if (!this.settings.dashboard || file.path === this.settings.dashboard) return;
      menu.addItem((i) => i.setTitle("Add to book dashboard").setIcon("library").onClick(() => void this.addToDashboard(file.path)));
    }));
    this.registerEvent(this.app.vault.on("rename", (file, old) => {
      this.followRename(old, file.path);
      if (file instanceof TFile && /^md$/i.test(file.extension)) {
        const title = old.split("/").pop()?.replace(/\.[^.]*$/, "") ?? "";
        void this.places.refile({ id: fileId(old), title }, { id: fileId(file.path), title: file.basename, author: "", path: file.path });
      }
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => { if (file.path === this.settings.dashboard) void this.readList(); }));
    this.app.workspace.onLayoutReady(() => void this.readList());
    new Tracker(this).start();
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

  /** Where places are saved unless a vault folder is chosen: next to the plugin, out of sight. */
  defaultProgressFolder(): string { return `${this.ownFolder()}/progress`; }

  /** Small covers for the book dashboard. They can be deleted: they are made again. */
  coverFolder(): string { return `${this.ownFolder()}/covers`; }

  private ownFolder(): string { return this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`; }

  progressFolder(): string {
    return this.settings.progressFolder || this.defaultProgressFolder();
  }

  async updateSettings(patch: Partial<ReaderSettings>) {
    this.settings = cleanSettings({ ...this.settings, ...patch });
    await this.saveData(this.settings);
    // A tab that has not been opened yet (a deferred view) has no reader to update.
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) if (leaf.view instanceof EpubView) leaf.view.onSettingsChanged();
  }
}

const FOLDER_DESC = "Where the small file that remembers your place in each book is kept. Leave empty to keep it in the plugin's own folder, which is deleted if you uninstall the plugin. To keep your places, or to sync them with Obsidian Sync, enter a folder in your vault, the same one on every device. Places you already have are copied there.";
const RESET_DESC = "Back to the default theme, text size, font, spacing and margins.";

class EpubReaderSettingTab extends PluginSettingTab {
  constructor(private plugin: EpubReaderPlugin) {
    super(plugin.app, plugin);
  }

  // Not while the folder is being typed: that would make a folder for every letter.
  hide() {
    super.hide();
    void this.plugin.places.all().then(() => { for (const l of this.plugin.libraries) l.redrawSoon(); });
  }

  private async reset() {
    const { progressFolder, dashboard } = this.plugin.settings;
    await this.plugin.updateSettings({ ...DEFAULT_SETTINGS, mode: Platform.isMobile ? "page" : "scroll", progressFolder, dashboard });
    new Notice("Reading settings reset.");
  }

  // Obsidian 1.13 and later: declarative settings, so they show up in the settings search.
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { name: "Reading place folder", desc: FOLDER_DESC, control: { type: "text", key: "progressFolder", placeholder: this.plugin.defaultProgressFolder() } },
      {
        name: "Reset reading settings",
        desc: RESET_DESC,
        render: (setting) => { setting.addButton((b) => b.setButtonText("Reset").onClick(() => void this.reset())); },
      },
    ];
  }

  setControlValue(key: string, value: unknown): Promise<void> {
    return this.plugin.updateSettings({ [key]: value });
  }

  // Older Obsidian (before 1.13) draws the tab this way instead.
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("Reading place folder")
      .setDesc(FOLDER_DESC)
      .addText((t) =>
        t.setPlaceholder(this.plugin.defaultProgressFolder()).setValue(this.plugin.settings.progressFolder).onChange((v) => this.plugin.updateSettings({ progressFolder: v })),
      );
    new Setting(containerEl)
      .setName("Reset reading settings")
      .setDesc(RESET_DESC)
      .addButton((b) => b.setButtonText("Reset").onClick(() => void this.reset()));
  }
}
