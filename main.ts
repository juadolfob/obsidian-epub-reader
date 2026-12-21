import { Notice, Platform, Plugin, PluginSettingTab, Setting } from "obsidian";
import { EpubView, VIEW_TYPE } from "./src/view.ts";
import { cleanSettings, DEFAULT_SETTINGS } from "./src/settings.ts";
import type { ReaderSettings } from "./src/settings.ts";

export default class EpubReaderPlugin extends Plugin {
  settings: ReaderSettings = DEFAULT_SETTINGS;

  async onload() {
    // Phones read in pages by default; desktop scrolls. The saved choice wins.
    const defaults = { ...DEFAULT_SETTINGS, mode: Platform.isMobile ? "page" : "scroll" } as ReaderSettings;
    this.settings = cleanSettings(await this.loadData(), defaults);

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

  async updateSettings(patch: Partial<ReaderSettings>) {
    this.settings = cleanSettings({ ...this.settings, ...patch });
    await this.saveData(this.settings);
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) (leaf.view as EpubView).onSettingsChanged();
  }
}

class EpubReaderSettingTab extends PluginSettingTab {
  constructor(private plugin: EpubReaderPlugin) {
    super(plugin.app, plugin);
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("Reading place folder")
      .setDesc("Where the small file that remembers your place in each book is kept. It is inside your vault, so it syncs with it. See PROGRESS-FORMAT.md in the plugin's source for the format.")
      .addText((t) =>
        t.setPlaceholder(DEFAULT_SETTINGS.progressFolder).setValue(this.plugin.settings.progressFolder).onChange((v) => this.plugin.updateSettings({ progressFolder: v })),
      );
    new Setting(containerEl)
      .setName("Reset reading settings")
      .setDesc("Back to the default theme, text size, font, spacing and margins.")
      .addButton((b) => b.setButtonText("Reset").onClick(async () => {
        const keep = this.plugin.settings.progressFolder;
        await this.plugin.updateSettings({ ...DEFAULT_SETTINGS, mode: Platform.isMobile ? "page" : "scroll", progressFolder: keep });
        new Notice("Reading settings reset.");
      }));
  }
}
