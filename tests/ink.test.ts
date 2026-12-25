import { test } from "node:test";
import assert from "node:assert/strict";
import { contrast, css, isPaper, over, parseColor, readableInk } from "../src/ink.ts";
import type { Rgb } from "../src/ink.ts";

const DARK: Rgb = [30, 30, 30], DARK_FG: Rgb = [214, 214, 214];
const SEPIA: Rgb = [244, 236, 216], SEPIA_FG: Rgb = [75, 59, 42];

test("ink: reads the colours a browser reports", () => {
  assert.deepEqual(parseColor("rgb(0, 10, 255)"), [0, 10, 255, 1]);
  assert.deepEqual(parseColor("rgba(1, 2, 3, 0.5)"), [1, 2, 3, 0.5]);
  assert.deepEqual(parseColor("rgb(1 2 3 / 50%)"), [1, 2, 3, 0.5]);
  assert.deepEqual(parseColor("color(srgb 1 0 0.2)"), [255, 0, 51, 1]);
  assert.equal(parseColor("oklch(0.5 0.1 20)"), null);
  assert.equal(parseColor("transparent"), null);
  assert.deepEqual(over([255, 255, 255, 0.5], [0, 0, 0]), [127.5, 127.5, 127.5]);
});

test("ink: black book text takes the theme's text colour on dark and sepia", () => {
  assert.deepEqual(readableInk([0, 0, 0], DARK, DARK_FG, true), DARK_FG);
  assert.deepEqual(readableInk([34, 34, 34], SEPIA, SEPIA_FG, true), SEPIA_FG);
  assert.deepEqual(readableInk([90, 90, 90], DARK, DARK_FG, true), DARK_FG);
  assert.equal(readableInk(DARK_FG, DARK, DARK_FG, true), null);
});

test("ink: coloured text keeps its hue and becomes readable; readable colours stay as made", () => {
  const red = readableInk([139, 0, 0], DARK, DARK_FG, true)!;
  assert.ok(contrast(red, DARK) >= 4.5 && red[0] > red[1] + 40, css(red));
  assert.equal(readableInk([255, 170, 120], DARK, DARK_FG, true), null);
  assert.equal(readableInk([139, 0, 0], SEPIA, SEPIA_FG, true), null);
});

test("ink: inside the book's own light box the text goes dark, not light", () => {
  const box: Rgb = [255, 240, 200];
  assert.equal(readableInk([0, 0, 0], box, DARK_FG, false), null);
  assert.deepEqual(readableInk(DARK_FG, box, DARK_FG, false), [0, 0, 0]);
});

test("ink: only white counts as paper", () => {
  assert.ok(isPaper([255, 255, 255, 1]) && isPaper([250, 248, 240, 1]));
  assert.ok(!isPaper([255, 240, 200, 1]) && !isPaper([255, 255, 255, 0]));
});
