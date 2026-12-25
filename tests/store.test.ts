import { test } from "node:test";
import assert from "node:assert/strict";
import { ProgressStore } from "../src/progress-store.ts";
import { makeProgress, progressFileName, serializeProgress } from "../src/progress.ts";
import { DEFAULT_SETTINGS, loadSettings, OLD_PROGRESS_FOLDERS } from "../src/settings.ts";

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

const HERE = "config/plugins/epub-reader/progress";

test("settings: old default folders move to the current default, a chosen folder stays", () => {
  assert.equal(DEFAULT_SETTINGS.progressFolder, "");
  for (const old of OLD_PROGRESS_FOLDERS) assert.equal(loadSettings({ progressFolder: old }).progressFolder, "");
  assert.equal(loadSettings({ progressFolder: "Books/places" }).progressFolder, "Books/places");
  assert.equal(loadSettings(null).progressFolder, "");
});

test("store: places saved by earlier versions are found, the newest wins, saving uses the current folder", async () => {
  const [v5, v4] = OLD_PROGRESS_FOLDERS;
  const files: Record<string, string> = { [`${v4}/${name}`]: serializeProgress(place(2, 1000)), [`${v5}/${name}`]: serializeProgress(place(3, 2000)) };
  const store = new ProgressStore(memory(files), () => HERE);
  assert.equal((await store.load(book.id, book.title))?.position.spine, 3);

  await store.save(place(5, 3000));
  assert.ok(`${HERE}/${name}` in files);
  assert.equal((await store.load(book.id, book.title))?.position.spine, 5);

  files[`${v4}/${name}`] = serializeProgress(place(7, 4000)); // an older install wrote later
  assert.equal((await store.load(book.id, book.title))?.position.spine, 7);
});
