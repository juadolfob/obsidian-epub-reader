import { test } from "node:test";
import assert from "node:assert/strict";
import { addToBlock, fromFileName, groupBooks, isListed, listedIn, renameInBlocks, shelfOptions, shortTitle, tidyAuthor } from "../src/shelf.ts";
import type { ShelfBook } from "../src/shelf.ts";

const book = (path: string, percent: number | null, updated = 0): ShelfBook => ({ path, title: path, author: "", kind: path.endsWith(".pdf") ? "pdf" : "epub", mark: null, percent, updated });

test("shelf: names are tidied", () => {
  assert.equal(tidyAuthor("Reilly, Tanya;"), "Tanya Reilly");
  assert.equal(tidyAuthor("Harold Lamb"), "Harold Lamb");
  assert.equal(tidyAuthor("Heath, Chip, Heath, Dan"), "Heath, Chip, Heath, Dan");
  assert.equal(shortTitle("The Charisma Myth: How Anyone Can"), "The Charisma Myth");
  assert.equal(shortTitle("2666"), "2666");
  assert.deepEqual(fromFileName("The Prince - Machiavelli"), { title: "The Prince", author: "Machiavelli" });
  assert.deepEqual(fromFileName("Hamlet"), { title: "Hamlet", author: "" });
});

test("shelf: the block lists folders and files", () => {
  assert.deepEqual(shelfOptions("", "Books"), { paths: ["Books"], now: 6 });
  assert.deepEqual(shelfOptions("now: 3\n", "Books"), { paths: ["Books"], now: 3 });
  assert.deepEqual(shelfOptions("/My books/\n- [[Notes/A.md|A]]\nMy books\nfolder: Old\nnow: 9", "x"), { paths: ["My books", "Notes/A.md", "Old"], now: 9 });
  assert.ok(isListed("Books/sub/a.epub", ["Books"]) && isListed("Books/a.PDF", ["Books"]) && isListed("Notes/A.md", ["Notes/A.md"]) && isListed("a.epub", [""]));
  assert.ok(!isListed("Books/A.md", ["Books"]) && !isListed("Books 2/a.epub", ["Books"]));
});

test("shelf: adding and renaming change only the block", () => {
  const f = "```", note = (body: string) => `# Mine\n\n${f}epub-library\n${body}${f}\n\nBooks stay\n`;
  assert.equal(addToBlock(note(""), "a.epub", "Books"), note("Books\na.epub\n"));
  assert.equal(addToBlock(note("now: 4\n"), "Notes/A.md", ""), note("now: 4\n/\nNotes/A.md\n"));
  assert.equal(addToBlock(note("Books\n"), "Books/x.epub", "Books"), note("Books\n"));
  assert.equal(addToBlock(note("Books\n"), "Notes/A.md", "Books"), note("Books\nNotes/A.md\n"));
  assert.equal(renameInBlocks(note("Books\nBooks/a.epub\nBooks 2\n"), "Books", "Library"), note("Library\nLibrary/a.epub\nBooks 2\n"));
  assert.deepEqual(listedIn(note("Books\nNotes/A.md\n"), "x"), ["Books", "Notes/A.md"]);
  assert.deepEqual(listedIn("no block", "x"), []);
  assert.equal(renameInBlocks("no block, Books", "Books", "Library"), "no block, Books");
});

test("shelf: marks win, the rest is guessed, the last read first", () => {
  const paused = { ...book("p.epub", 0.5, 9), mark: "paused" as const }, done = { ...book("d.epub", 0.3, 1), mark: "finished" as const };
  const chosen = { ...book("n.pdf", null, 0), mark: "reading" as const };
  const groups = groupBooks([book("a.epub", 0.2, 1), book("b.epub", 0.5, 3), book("new.epub", null), book("zero.epub", 0, 9), book("full.epub", 1, 5), book("x.pdf", null), paused, done, chosen], 2);
  assert.deepEqual(groups.map((g) => [g.name, g.books.map((b) => b.path)]), [
    ["Reading now", ["b.epub", "n.pdf"]], ["Also started", ["a.epub"]], ["Paused", ["p.epub"]],
    ["Not started", ["new.epub", "x.pdf", "zero.epub"]], ["Finished", ["full.epub", "d.epub"]],
  ]);
  assert.deepEqual(groupBooks([], 6), []);
});
