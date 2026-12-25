import { test } from "node:test";
import assert from "node:assert/strict";
import { ProgressStore } from "../src/progress-store.ts";
import { makeProgress, progressFileName, serializeProgress } from "../src/progress.ts";
import { DEFAULT_SETTINGS, loadSettings, OLD_PROGRESS_FOLDER } from "../src/settings.ts";

const book = { id: "abc", title: "T", author: "A", path: "T.epub" };
const name = progressFileName(book.title, book.id);
const place = (spine: number, at: number) => makeProgress(null, book, { spine, href: "c.xhtml", fraction: 0 }, 0, at);

function memory(files: Record<string, string>) {
  return {
    exists: async (p: string) => p in files || Object.keys(files).some((f) => f.startsWith(p + "/")),
    read: async (p: string) => files[p],
    write: async (p: string, data: string) => { files[p] = data; },
    mkdir: async () => {},
  } as unknown as ConstructorParameters<typeof ProgressStore>[0];
}

test("settings: the old default folder moves to the new one, a chosen folder stays", () => {
  assert.equal(DEFAULT_SETTINGS.progressFolder, "EPUB File Reader/progress");
  assert.equal(loadSettings({ progressFolder: OLD_PROGRESS_FOLDER }).progressFolder, DEFAULT_SETTINGS.progressFolder);
  assert.equal(loadSettings({ progressFolder: "Books/places" }).progressFolder, "Books/places");
  assert.equal(loadSettings(null).progressFolder, DEFAULT_SETTINGS.progressFolder);
});

test("store: a place saved in the old folder is found, the newest wins, saving uses the new folder", async () => {
  const files: Record<string, string> = { [`${OLD_PROGRESS_FOLDER}/${name}`]: serializeProgress(place(3, 2000)) };
  const store = new ProgressStore(memory(files), () => DEFAULT_SETTINGS.progressFolder);
  assert.equal((await store.load(book.id, book.title))?.position.spine, 3);

  await store.save(place(5, 3000));
  assert.ok(`${DEFAULT_SETTINGS.progressFolder}/${name}` in files);
  assert.equal((await store.load(book.id, book.title))?.position.spine, 5);

  files[`${OLD_PROGRESS_FOLDER}/${name}`] = serializeProgress(place(7, 4000)); // an older install wrote later
  assert.equal((await store.load(book.id, book.title))?.position.spine, 7);
});
