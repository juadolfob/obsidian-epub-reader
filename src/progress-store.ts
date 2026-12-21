// Reads and writes the progress file through Obsidian's vault adapter (works on desktop and Android).
import type { DataAdapter } from "obsidian";
import { parseProgress, progressFileName, serializeProgress } from "./progress.ts";
import type { ProgressFile } from "./progress.ts";

export class ProgressStore {
  constructor(private adapter: DataAdapter, private folder: () => string) {}

  private pathFor(id: string, title: string): string {
    return `${this.folder()}/${progressFileName(title, id)}`;
  }

  async load(id: string, title: string): Promise<ProgressFile | null> {
    const path = this.pathFor(id, title);
    try {
      if (!(await this.adapter.exists(path))) return null;
      return parseProgress(await this.adapter.read(path));
    } catch {
      return null;
    }
  }

  async save(p: ProgressFile): Promise<void> {
    const path = this.pathFor(p.book.id, p.book.title);
    let dir = "";
    for (const part of this.folder().split("/").filter(Boolean)) {
      dir = dir ? `${dir}/${part}` : part;
      if (!(await this.adapter.exists(dir))) await this.adapter.mkdir(dir);
    }
    await this.adapter.write(path, serializeProgress(p));
  }
}
