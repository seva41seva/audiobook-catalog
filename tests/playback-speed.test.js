"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { buildDomHarness } = require("./helpers/dom-harness");

const EXPECTED_RATES = ["0.5", "0.75", "1", "1.1", "1.15", "1.25", "1.35", "1.5"];

test("player speed select offers exactly the new playback rates", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../index.html"), "utf8");
  const m = html.match(/<select id="speedSelect"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(m, "speedSelect markup should exist");

  const options = [...m[1].matchAll(/<option value="([^"]+)"([^>]*)>([^<]*)<\/option>/g)]
    .map(([, value, attrs, label]) => ({ value, selected: /\bselected\b/.test(attrs), label: label.trim() }));

  assert.deepEqual(options.map((o) => o.value), EXPECTED_RATES);
  assert.deepEqual(options.map((o) => o.label), EXPECTED_RATES.map((v) => `${v}×`));
  // Default speed stays 1x.
  assert.deepEqual(options.filter((o) => o.selected).map((o) => o.value), ["1"]);
  // Removed speeds must not reappear anywhere in the select.
  for (const removed of ["1.75", "2", "2.5", "3"]) {
    assert.equal(options.some((o) => o.value === removed), false, `unexpected speed ${removed}`);
  }
});

test("saved legacy speed falls back to 1x, new speeds are preserved", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../index.html"), "utf8");
  const { T, localStorage } = buildDomHarness(html, { apiBaseUrlOverride: "" });
  const settingsKey = T.storageKeyFor("settings");

  const applyRate = (rate) => {
    localStorage.setItem(settingsKey, JSON.stringify({ volume: 1, rate, autoResume: true, autoNext: true }));
    T.applySettingsToUI();
    return { playbackRate: T.dom.audio.playbackRate, selectValue: T.dom.speedSelect.value };
  };

  // Speeds from the old list (or garbage) are no longer offered -> fall back to 1x
  // instead of leaving the select blank while audio plays at the old rate.
  for (const legacy of [1.75, 2, 2.5, 3, 0, -1]) {
    assert.deepEqual(applyRate(legacy), { playbackRate: 1, selectValue: "1" }, `rate ${legacy}`);
  }
  assert.deepEqual(applyRate(undefined), { playbackRate: 1, selectValue: "1" });

  // Every new speed round-trips through settings -> audio + select.
  for (const value of EXPECTED_RATES) {
    const rate = parseFloat(value);
    assert.deepEqual(applyRate(rate), { playbackRate: rate, selectValue: value }, `rate ${value}`);
  }
});
