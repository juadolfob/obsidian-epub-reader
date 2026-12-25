import { Notice, Platform, Plugin, PluginSettingTab, Setting } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import { EpubView, VIEW_TYPE } from "./src/view.ts";
import { cleanSettings, DEFAULT_SETTINGS, loadSettings } from "./src/settings.ts";
import type { ReaderSettings } from "./src/settings.ts";

export default class EpubReaderPlugin extends Plugin {
  settings: ReaderSettings = DEFAULT_SETTINGS;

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

  /** Where places are saved unless a vault folder is chosen: next to the plugin, out of sight. */
  defaultProgressFolder(): string {
    return `${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/progress`;
  }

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

const FOLDER_DESC = "Where the small file that remembers your place in each book is kept. Leave empty to keep it in the plugin's own folder, which is deleted if you uninstall the plugin. To keep your places, or to sync them with Obsidian Sync, enter a folder in your vault.";
const RESET_DESC = "Back to the default theme, text size, font, spacing and margins.";

class EpubReaderSettingTab extends PluginSettingTab {
  constructor(private plugin: EpubReaderPlugin) {
    super(plugin.app, plugin);
  }

  private async reset() {
    const keep = this.plugin.settings.progressFolder;
    await this.plugin.updateSettings({ ...DEFAULT_SETTINGS, mode: Platform.isMobile ? "page" : "scroll", progressFolder: keep });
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
