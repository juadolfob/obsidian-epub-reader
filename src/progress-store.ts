// Where reading places are kept: one shared file in the vault's config folder, which Obsidian Sync carries, and a copy of each
// place in the plugin's own folder, so nothing is lost when two devices write the shared file at the same time.
import type { DataAdapter } from "obsidian";
import { makeProgress, mergeShared, parseProgress, parseShared, progressFileName, serializeProgress } from "./progress.ts";
import type { ProgressFile } from "./progress.ts";
import type { Mark } from "./shelf.ts";

export interface PlacePaths {
  shared: string;      // the one file for all devices. Obsidian Sync only takes files that are directly in the config folder
  own: string;         // the folder with this device's copies
  old: string[];       // folders used by earlier versions: their places still count
}

export class ProgressStore {
  private adapter: DataAdapter;
  private paths: () => PlacePaths;
  private unshared: () => void;
  private mine: Promise<Map<string, ProgressFile>> | null = null;   // this device's copies, read once

  /** `unshared` is called when a place is not in the shared file yet; `share` puts it there. */
  constructor(adapter: DataAdapter, paths: () => PlacePaths, unshared: () => void = () => {}) {
    this.adapter = adapter;
    this.paths = paths;
    this.unshared = unshared;
  }

  private async readCopies(): Promise<Map<string, ProgressFile>> {
    const { own, old } = this.paths(), best = new Map<string, ProgressFile>(), elsewhere = new Set<string>();
    for (const folder of [own, ...old]) {
      if (!(await this.adapter.exists(folder))) continue;
      const names = (await this.adapter.list(folder)).files.filter((f) => f.endsWith(".json"));
      const read = await Promise.all(names.map((f) => this.adapter.read(f).then(parseProgress, () => null)));
      for (const p of read) {
        if (!p || p.updated <= (best.get(p.book.id)?.updated ?? -1)) continue;
        best.set(p.book.id, p);
        if (folder !== own) elsewhere.add(p.book.id);
      }
    }
    for (const id of elsewhere) await this.keep(best, id);
    return best;
  }

  /** Every known place, the newest of each book, whichever device it comes from. */
  private async known(): Promise<Map<string, ProgressFile>> {
    const mine = await (this.mine ??= this.readCopies().catch((e) => { this.mine = null; throw e; }));
    const { shared: path } = this.paths();
    const shared = parseShared((await this.adapter.exists(path)) ? await this.adapter.read(path).catch(() => "") : "");
    for (const [id, p] of shared) {
      if (p.updated <= (mine.get(id)?.updated ?? -1)) continue;
      mine.set(id, p);
      await this.keep(mine, id);
    }
    if ([...mine].some(([id, p]) => p.updated > (shared.get(id)?.updated ?? -1))) this.unshared();
    return mine;
  }

  async load(id: string): Promise<ProgressFile | null> { return (await this.known()).get(id) ?? null; }

  async all(): Promise<ProgressFile[]> { return [...(await this.known()).values()]; }

  /** Put what is newer here into the shared file. Nothing is written if it has everything. */
  async share(): Promise<void> {
    const mine = await this.known(), { shared } = this.paths();
    if (!(await this.adapter.exists(shared))) await this.adapter.write(shared, "{}\n");
    await this.adapter.process(shared, (text) => mergeShared(text, mine.values()));
  }

  /** Save where the reader is. A mark may have been set from the dashboard meanwhile: it stays, except that reading on ends a pause. */
  async save(p: ProgressFile): Promise<ProgressFile> {
    const mark = (await this.load(p.book.id))?.mark;
    const next = { ...p, mark };
    if (mark === "paused" || mark === undefined) delete next.mark;
    return this.put(next);
  }

  /** Mark a book as being read, paused or finished, or take the mark away (null). */
  async setMark(book: ProgressFile["book"], mark: Mark | null): Promise<void> {
    const old = await this.load(book.id);
    const next = makeProgress(old, book, old?.position ?? { spine: 0, href: "", fraction: 0 }, old?.percent ?? 0, Date.now());
    if (mark) next.mark = mark; else delete next.mark;
    await this.put(next);
  }

  /** A note is filed under its path: when it moves, its place moves along. */
  async refile(from: string, book: ProgressFile["book"]): Promise<void> {
    const old = await this.load(from);
    if (old) await this.put({ ...old, book: { ...book, author: old.book.author } });
  }

  private async put(p: ProgressFile): Promise<ProgressFile> {
    const mine = await this.known(), old = mine.get(p.book.id);
    // The clock of another device may run ahead: what is saved here now is still the newest.
    const next = old && old.updated >= p.updated ? { ...p, updated: old.updated + 1 } : p;
    mine.set(p.book.id, next);
    await this.keep(mine, p.book.id);
    this.unshared();
    return next;
  }

  /** Write this device's copy of one place. */
  private async keep(places: Map<string, ProgressFile>, id: string): Promise<void> {
    const { own } = this.paths();
    let dir = "";
    for (const part of own.split("/").filter(Boolean)) {
      dir = dir ? `${dir}/${part}` : part;
      if (!(await this.adapter.exists(dir))) await this.adapter.mkdir(dir);
    }
    const p = places.get(id);   // looked up last: a newer one may have come in meanwhile
    if (p) await this.adapter.write(`${own}/${progressFileName(p.book.title, id)}`, serializeProgress(p));
  }
}
