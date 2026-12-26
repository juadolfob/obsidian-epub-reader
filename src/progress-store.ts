// Reads and writes the progress file through Obsidian's vault adapter (works on desktop and Android).
import type { DataAdapter } from "obsidian";
import { makeProgress, newest, parseProgress, progressFileName, serializeProgress } from "./progress.ts";
import type { ProgressFile } from "./progress.ts";
import { OLD_PROGRESS_FOLDERS } from "./settings.ts";
import type { Mark } from "./shelf.ts";

export class ProgressStore {
  private adapter: DataAdapter;
  private folder: () => string;
  private home: () => string;

  /** `home` is the plugin's own folder: places saved there before another folder was chosen still count. */
  constructor(adapter: DataAdapter, folder: () => string, home: () => string = folder) {
    this.adapter = adapter;
    this.folder = folder;
    this.home = home;
  }

  private others(): string[] { return [this.home(), ...OLD_PROGRESS_FOLDERS].filter((f) => f !== this.folder()); }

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
    for (const old of this.others()) found = newest(found, await this.read(`${old}/${name}`));
    return found;
  }

  /** Every saved place, the newest of each book. Those kept elsewhere are copied to the chosen folder, so a sync carries them. */
  async all(): Promise<ProgressFile[]> {
    const best = new Map<string, ProgressFile>();
    for (const folder of [this.folder(), ...this.others()]) {
      if (!(await this.adapter.exists(folder))) continue;
      const names = (await this.adapter.list(folder)).files.filter((f) => f.endsWith(".json"));
      for (const p of await Promise.all(names.map((f) => this.read(f)))) {
        if (!p) continue;
        const had = best.get(p.book.id);
        if (had && had.updated >= p.updated) continue;
        best.set(p.book.id, p);
        if (folder !== this.folder()) await this.write(p);
      }
    }
    return [...best.values()];
  }

  /** Save where the reader is. A mark may have been set from the dashboard meanwhile: it stays, except that reading on ends a pause. */
  async save(p: ProgressFile): Promise<void> {
    const mark = (await this.load(p.book.id, p.book.title))?.mark;
    const next = { ...p, mark };
    if (mark === "paused" || mark === undefined) delete next.mark;
    await this.write(next);
  }

  /** Mark a book as being read, paused or finished, or take the mark away (null). */
  async setMark(book: ProgressFile["book"], mark: Mark | null): Promise<void> {
    const old = await this.load(book.id, book.title);
    const next = makeProgress(old, book, old?.position ?? { spine: 0, href: "", fraction: 0 }, old?.percent ?? 0, Date.now());
    if (mark) next.mark = mark; else delete next.mark;
    await this.write(next);
  }

  /** A note is filed under its path: when it moves, its place moves along. */
  async refile(from: { id: string; title: string }, book: ProgressFile["book"]): Promise<void> {
    const old = await this.load(from.id, from.title);
    if (old) await this.write({ ...old, book: { ...book, author: old.book.author } });
  }

  private async write(p: ProgressFile): Promise<void> {
    const path = `${this.folder()}/${progressFileName(p.book.title, p.book.id)}`;
    let dir = "";
    for (const part of this.folder().split("/").filter(Boolean)) {
      dir = dir ? `${dir}/${part}` : part;
      if (!(await this.adapter.exists(dir))) await this.adapter.mkdir(dir);
    }
    await this.adapter.write(path, serializeProgress(p));
  }
}
