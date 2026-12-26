# Reading places (EPUB File Reader)

Kept in two places inside the vault:

- **`.obsidian/epub-reader-progress.json`** (in the vault's config folder) is shared by all devices: one JSON object with an
  entry per book, under the book's id. It is directly in the config folder because Obsidian Sync skips folders in there.
- **`.obsidian/plugins/epub-reader/progress/`** has this device's own copy of each place, one file per book, named
  `<title-slug>-<book id>.json`. When two devices change the shared file before syncing, one of them can lose a place in it;
  that device then puts it back from its own copy.

For each book the newest `updated` wins. The shared file is written about 20 seconds after a place changes, and when the
app goes to the background. A place stays when its book is deleted, so the book opens there if it comes back.

Folders of earlier versions are read once at each start: the one chosen in the settings (up to 0.5.0),
`EPUB File Reader/progress/` (0.1.5) and `Read Faster/progress/` (up to 0.1.4).

The book id is a hash of the book's own identifier and title, so the same book has the same id on every device, whatever the
`.epub` file is called or where it is stored. An entry, which is also what each copy contains:

```json
{
  "format": "read-faster-progress",
  "version": 1,
  "book": { "id": "k3j9x0a1b2", "title": "The Time Machine", "author": "H. G. Wells", "path": "Books/The Time Machine.epub" },
  "position": { "spine": 2, "href": "OEBPS/text/chapter-2.xhtml", "fraction": 0.42 },
  "percent": 0.31,
  "updated": 1797823550069
}
```

| Field | Meaning |
|---|---|
| `format`, `version` | Always `"read-faster-progress"` and `1`. A reader must ignore files it does not understand. |
| `book.id` / `title` / `author` / `path` | Who the book is. `path` is only a hint (the vault path when last saved). |
| `position.spine` | Index of the chapter in the book's reading order (0 is the first). |
| `position.href` | That chapter's file inside the EPUB. If the index no longer matches, the reader finds the chapter by this. |
| `position.fraction` | 0 to 1, how far into the chapter the top of the page is. |
| `percent` | 0 to 1 over the whole book, weighting each chapter by its size: 0 on the first screen, 1 on the last. |
| `mark` | Optional: `"reading"`, `"paused"` or `"finished"`, set by the reader on the book dashboard. |
| `updated` | Milliseconds since 1970 (UTC). **The newest file wins** when two devices disagree. |

## PDFs and notes

They use the same entries, with `position.href` set to `"pdf"` or `"note"`. For a PDF, `spine` is the page (0 is the first), the
title is always `PDF`, and the id is a hash of the fingerprint inside the PDF and its number of pages. For a note,
`fraction` is the line at the top of the screen as a share of all lines, and the id is a hash of its path.

## Rules for anything that writes the shared file

- Read it first, change only the entries you mean to, and keep every entry and field you do not know.
- Change `updated` whenever you change something in an entry.
- Write the whole file in one go.
