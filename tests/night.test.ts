import { test } from "node:test";
import assert from "node:assert/strict";
import { nightNow } from "../src/night.ts";
import type { NightSettings } from "../src/night.ts";
import { cleanSettings, DEFAULT_SETTINGS } from "../src/settings.ts";

const s = (patch: Partial<NightSettings> = {}): NightSettings => ({ ...DEFAULT_SETTINGS, ...patch });
const at = (h: number, m = 0, day = 10) => new Date(2026, 5, day, h, m);

test("night light: by hand it stays as it was set", () => {
  assert.equal(nightNow(s(), at(23)), "off");
  assert.equal(nightNow(s({ nightOn: true, night: "red" }), at(12)), "red");
});

test("night light: by the clock, also past midnight and within one day", () => {
  const auto = s({ nightAuto: true });
  assert.deepEqual([20, 21, 23, 0, 6, 7, 12].map((h) => nightNow(auto, at(h))), ["off", "amber", "amber", "amber", "amber", "off", "off"]);
  const nap = s({ nightAuto: true, nightFrom: "13:00", nightTo: "15:30" });
  assert.deepEqual([nightNow(nap, at(12, 59)), nightNow(nap, at(13)), nightNow(nap, at(15, 29)), nightNow(nap, at(15, 30)), nightNow(nap, at(1))], ["off", "amber", "amber", "off", "off"]);
});

test("night light: a choice by hand counts until the clock would switch next", () => {
  const off = s({ nightAuto: true, nightOn: false, nightSet: at(22).getTime() });
  assert.deepEqual([nightNow(off, at(23)), nightNow(off, at(6, 0, 11)), nightNow(off, at(12, 0, 11)), nightNow(off, at(21, 1, 11))], ["off", "off", "off", "amber"]);
  const early = s({ nightAuto: true, nightOn: true, night: "red", nightSet: at(18).getTime() });
  assert.deepEqual([nightNow(early, at(19)), nightNow(early, at(22)), nightNow(early, at(8, 0, 11))], ["red", "red", "off"]);
});

test("night light: times that make no sense are repaired, and equal times mean by hand", () => {
  const c = cleanSettings({ nightFrom: "25:00", nightTo: "7", night: "blue", nightAuto: "yes" });
  assert.deepEqual([c.nightFrom, c.nightTo, c.night, c.nightAuto], ["21:00", "07:00", "amber", false]);
  assert.equal(nightNow(s({ nightAuto: true, nightFrom: "08:00", nightTo: "08:00" }), at(9)), "off");
});
