# Pacing plugins

EPUB File Reader can be driven by a pacing plugin: one that moves a highlight over the text at a set speed, such as
Read Faster. The reader works the same without one.

An open book's view (type `epub-reader-view`) has a `pacerPort`. Check `pacerPort.version === 1` before using it: the
number goes up when a change would break a pacer written for the version before.

| | |
|---|---|
| `doc` | The document of the chapter on show, or `null` while there is nothing to pace (still loading, or text written top to bottom) |
| `paged`, `page`, `pageOf(rect)`, `goPage(n)` | In page mode the text moves a page at a time. `pageOf` takes a rectangle in the chapter's window. In scroll mode, scroll `doc.documentElement` |
| `nextChapter()` | Opens the next chapter at its start. Resolves to `false` at the end of the book |
| `onChange(fn)` | `"chapter"`: another chapter was drawn, so `doc` is new. `"layout"`: same words, new places. `"moved"`: the reader went elsewhere in the chapter. Returns a function that stops it |
| `busy` | A panel, footnote or picture is open over the page |
| `dock` | An empty strip under the page for the pacer's controls. The page makes room for what is put in it |
| `addButton(icon, label, run)` | Adds a button to the reader's bar, under the page. Returns a function that removes it |
| `setPacing(on)` | On phones, puts the reader's own bars away when pacing begins |

The reader saves the place as the pacer turns pages. The full types are in `src/pacer.ts`.
