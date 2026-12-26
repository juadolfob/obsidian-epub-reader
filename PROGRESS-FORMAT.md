# Reading-place file (shared by EPUB File Reader and Read Faster)

One small JSON file per book, kept **inside the vault**. The default folder is
`.obsidian/plugins/epub-reader/progress/` (under the vault's config folder); a different vault folder can be chosen in
EPUB File Reader's settings. The defaults of earlier versions, `EPUB File Reader/progress/` (0.1.5) and
`Read Faster/progress/` (up to 0.1.4), are still read. It is not kept in `data.json`, so that books do not share one file.

File name: `<title-slug>-<book id>.json`, for example `the-time-machine-k3j9x0a1b2.json`.
The book id is a hash of the book's own identifier and title, so the same book has the same file on every
device, whatever the `.epub` file is called or where it is stored.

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

They use the same file, with `position.href` set to `"pdf"` or `"note"`. For a PDF, `spine` is the page (0 is the first), the
title is always `PDF`, and the id is a hash of the fingerprint inside the PDF and its number of pages. For a note,
`fraction` is the line at the top of the screen as a share of all lines, and the id is a hash of its path.

## Rules for anything that writes this file

- Read the existing file first and keep every field you do not know. Read Faster adds its own fields
  (for example a `readFaster` object with the word number, the words around it and the speed); EPUB File Reader
  leaves them alone.
- Change `updated` whenever you change `position` or `percent`.
- Write the whole file in one go (it is a few hundred bytes).
