import { test } from "node:test";
import assert from "node:assert/strict";
import { ProgressStore } from "../src/progress-store.ts";
import { makeProgress, parseShared, progressFileName, serializeProgress } from "../src/progress.ts";
import { DEFAULT_SETTINGS, loadSettings, OLD_PROGRESS_FOLDERS } from "../src/settings.ts";

const book = { id: "abc", title: "T", author: "A", path: "T.epub" }, other = { id: "xyz", title: "O", author: "B", path: "O.epub" };
const name = progressFileName(book.title, book.id);
const place = (spine: number, at: number, of = book) => makeProgress(null, of, { spine, href: "c.xhtml", fraction: 0 }, 0, at);

const OWN = "config/plugins/epub-reader/progress", SHARED = "config/epub-reader-progress.json";

/** A device: its files, and how often the shared file was written or asked for. */
function device(files: Record<string, string> = {}, old: string[] = OLD_PROGRESS_FOLDERS) {
  const count = { writes: 0, asked: 0 };
  const write = async (p: string, data: string) => { if (p === SHARED) count.writes++; files[p] = data; };
  const adapter = {
    exists: async (p: string) => p in files || Object.keys(files).some((f) => f.startsWith(p + "/")),
    read: async (p: string) => files[p],
    write,
    process: async (p: string, fn: (text: string) => string) => { const next = fn(files[p]); if (next !== files[p]) await write(p, next); return next; },
    list: async (p: string) => ({ files: Object.keys(files).filter((f) => f.startsWith(p + "/")), folders: [] }),
    mkdir: async () => {},
  } as unknown as ConstructorParameters<typeof ProgressStore>[0];
  const start = () => new ProgressStore(adapter, () => ({ shared: SHARED, own: OWN, old }), () => { count.asked++; });
  return { files, count, start, store: start() };
}
const spine = async (s: ProgressStore, id = book.id) => (await s.load(id))?.position.spine;

test("settings: an old default folder is forgotten, a chosen one is still read", () => {
  assert.equal(DEFAULT_SETTINGS.progressFolder, "");
  for (const old of OLD_PROGRESS_FOLDERS) assert.equal(loadSettings({ progressFolder: old }).progressFolder, "");
  assert.equal(loadSettings({ progressFolder: "Books/places" }).progressFolder, "Books/places");
  assert.equal(loadSettings(null).progressFolder, "");
});

test("store: places of earlier versions and of a chosen folder are gathered, the newest of each", async () => {
  const [v5, v4] = OLD_PROGRESS_FOLDERS;
  const d = device({
    [`${v4}/${name}`]: serializeProgress(place(2, 1000)), [`${v5}/${name}`]: serializeProgress(place(3, 2000)),
    [`Books/Places/${name}`]: serializeProgress(place(4, 3000)), [`${OWN}/${name}`]: serializeProgress(place(1, 500)),
  }, ["Books/Places", ...OLD_PROGRESS_FOLDERS]);
  assert.equal(await spine(d.store), 4);
  assert.equal(JSON.parse(d.files[`${OWN}/${name}`]).position.spine, 4);
  assert.ok(d.count.asked > 0);
  await d.store.share();
  assert.equal(parseShared(d.files[SHARED]).get(book.id)?.position.spine, 4);
});

test("store: a place saved on one device is found on the other, and nothing is written when nothing is new", async () => {
  const pc = device(), phone = device();
  await pc.store.save(place(5, 1000));
  await pc.store.share();
  phone.files[SHARED] = pc.files[SHARED];
  assert.equal(await spine(phone.store), 5);
  assert.ok(`${OWN}/${name}` in phone.files);
  await phone.store.share();
  assert.deepEqual([phone.count.writes, phone.count.asked], [0, 0]);
  await phone.store.save(place(9, 2000));
  await phone.store.share();
  pc.files[SHARED] = phone.files[SHARED];
  assert.equal(await spine(pc.store), 9);
});

test("store: both devices wrote before syncing: each keeps its own newer places, and no book is lost", async () => {
  const pc = device(), phone = device();
  await pc.store.save(place(6, 1000));
  await pc.store.save(place(3, 5000, other));
  await pc.store.share();
  await phone.store.save(place(8, 2000));          // read offline, later
  await phone.store.save(place(1, 1000, other));   // read offline, earlier
  await phone.store.share();
  phone.files[SHARED] = pc.files[SHARED];          // Obsidian Sync: what is online wins, book by book
  assert.deepEqual([await spine(phone.store), await spine(phone.store, other.id)], [8, 3]);
  assert.ok(phone.count.asked > 0);
  await phone.store.share();
  pc.files[SHARED] = phone.files[SHARED];
  assert.deepEqual([await spine(pc.store), await spine(pc.store, other.id)], [8, 3]);
});

test("store: a damaged or deleted shared file is made again from this device's copies", async () => {
  const d = device();
  await d.store.save(place(6, 1000));
  await d.store.save(place(3, 1000, other));
  for (const damage of ["{ \"abc\": <<<<<<< HEAD", "", "[]", null]) {
    if (damage === null) delete d.files[SHARED]; else d.files[SHARED] = damage;
    const store = d.start();
    assert.equal(await spine(store), 6);
    await store.share();
    assert.deepEqual([...parseShared(d.files[SHARED]).keys()].sort(), ["abc", "xyz"]);
  }
});

test("store: entries this version does not understand, and unknown fields, are left alone", async () => {
  const d = device({ [SHARED]: JSON.stringify({ later: { format: "something-new" }, abc: { ...place(1, 1000), readFaster: { word: 7 } } }) });
  await d.store.save({ ...makeProgress(await d.store.load("abc"), book, { spine: 2, href: "c.xhtml", fraction: 0 }, 0, 2000) });
  await d.store.share();
  const raw = JSON.parse(d.files[SHARED]);
  assert.deepEqual([raw.later, raw.abc.readFaster, raw.abc.position.spine], [{ format: "something-new" }, { word: 7 }, 2]);
});

test("store: reading on here counts, even if the other device's clock runs ahead", async () => {
  const d = device({ [SHARED]: JSON.stringify({ abc: place(4, 9000) }) });
  const saved = await d.store.save(place(5, 2000));
  assert.deepEqual([saved.updated, await spine(d.store)], [9001, 5]);
});

test("store: a note that moves takes its place along", async () => {
  const d = device();
  await d.store.save(place(0, 1000));
  await d.store.refile(book.id, { ...other, author: "" });
  const p = await d.store.load(other.id);
  assert.deepEqual([p?.updated, p?.book.path, p?.book.author], [1000, "O.epub", "A"]);
});

test("store: a mark survives reading on, but a pause ends", async () => {
  const { store } = device();
  await store.save(place(1, 1000));
  await store.setMark(book, "reading");
  assert.equal(await spine(store), 1);
  await store.save(place(2, Date.now() + 1));
  assert.equal((await store.load(book.id))?.mark, "reading");
  await store.setMark(book, "paused");
  await store.save(place(3, Date.now() + 2));
  const now = await store.load(book.id);
  assert.deepEqual([now?.position.spine, now?.mark], [3, undefined]);
});
