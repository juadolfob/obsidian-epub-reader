// Reads and writes the progress file through Obsidian's vault adapter (works on desktop and Android).
import type { DataAdapter } from "obsidian";
import { newest, parseProgress, progressFileName, serializeProgress } from "./progress.ts";
import type { ProgressFile } from "./progress.ts";
import { OLD_PROGRESS_FOLDERS } from "./settings.ts";

export class ProgressStore {
  private adapter: DataAdapter;
  private folder: () => string;

  constructor(adapter: DataAdapter, folder: () => string) {
    this.adapter = adapter;
    this.folder = folder;
  }

  private async read(path: string): Promise<ProgressFile | null> {
    try {
      if (!(await this.adapter.exists(path))) return null;
      return parseProgress(await this.adapter.read(path));
    } catch {
      return null;
    }
  }

  /** The newest saved place, also looking in the folders used by earlier versions (a device may still write there). */
  async load(id: string, title: string): Promise<ProgressFile | null> {
    const name = progressFileName(title, id);
    let found = await this.read(`${this.folder()}/${name}`);
    for (const old of OLD_PROGRESS_FOLDERS) found = newest(found, await this.read(`${old}/${name}`));
    return found;
  }

  async save(p: ProgressFile): Promise<void> {
    const path = `${this.folder()}/${progressFileName(p.book.title, p.book.id)}`;
    let dir = "";
    for (const part of this.folder().split("/").filter(Boolean)) {
      dir = dir ? `${dir}/${part}` : part;
      if (!(await this.adapter.exists(dir))) await this.adapter.mkdir(dir);
    }
    await this.adapter.write(path, serializeProgress(p));
  }
}
