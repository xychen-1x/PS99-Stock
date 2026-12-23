import assert from "node:assert/strict";
import { test } from "node:test";
import type { ItemMetric } from "../lib/big-games-api.js";
import {
  buildRapAutocompleteChoices,
  formatRapItemName,
  getRapMetricBySelection,
  parseRapMetrics,
} from "./rap-search.js";

const sampleMetrics: ItemMetric[] = [
  {
    category: "Pet",
    configData: { id: "Huge Cat", pt: 1, sh: true },
    value: 1_456_980,
  },
  {
    category: "XPPotion",
    configData: { id: "Huge" },
    value: 250_000,
  },
  {
    category: "Pet",
    configData: { id: "Turtle", pt: 2 },
    value: 90_000,
  },
];

test("validates the documented RAP metric response shape", () => {
  assert.deepEqual(parseRapMetrics(sampleMetrics), sampleMetrics);
  assert.deepEqual(parseRapMetrics([]), []);
});

test("rejects non-array and malformed RAP responses", () => {
  assert.throws(
    () => parseRapMetrics({ data: [] }),
    /non-array response/,
  );

  assert.throws(
    () => parseRapMetrics([{ category: "Pet", configData: {}, value: 10 }]),
    /invalid record at index 0/,
  );

  assert.throws(
    () =>
      parseRapMetrics([
        { category: "Pet", configData: { id: "Cat" }, value: Number.NaN },
      ]),
    /invalid record at index 0/,
  );
});

test("formats known RAP variant flags without changing the item ID", () => {
  assert.equal(formatRapItemName(sampleMetrics[0]!), "Huge Cat (Golden, Shiny)");
  assert.equal(formatRapItemName(sampleMetrics[2]!), "Turtle (Rainbow)");
});

test("autocomplete filters by item name, category, and known variants", () => {
  assert.deepEqual(
    buildRapAutocompleteChoices(sampleMetrics, "golden"),
    [{ name: "Huge Cat (Golden, Shiny) · Pet", value: "0" }],
  );

  assert.deepEqual(
    buildRapAutocompleteChoices(sampleMetrics, "xppotion"),
    [{ name: "Huge · XPPotion", value: "1" }],
  );

  assert.deepEqual(buildRapAutocompleteChoices(sampleMetrics, "   "), []);
});

test("autocomplete returns no more than Discord's 25-choice limit", () => {
  const metrics = Array.from({ length: 30 }, (_, index) => ({
    category: "Pet",
    configData: { id: `Cat ${index}` },
    value: index,
  }));

  const choices = buildRapAutocompleteChoices(metrics, "cat");
  assert.equal(choices.length, 25);
  assert.equal(choices[0]?.value, "0");
});

test("selection accepts only an in-range non-negative integer index", () => {
  assert.equal(getRapMetricBySelection(sampleMetrics, "1"), sampleMetrics[1]);
  assert.equal(getRapMetricBySelection(sampleMetrics, "0"), sampleMetrics[0]);
  assert.equal(getRapMetricBySelection(sampleMetrics, "-1"), undefined);
  assert.equal(getRapMetricBySelection(sampleMetrics, "1.5"), undefined);
  assert.equal(getRapMetricBySelection(sampleMetrics, "99"), undefined);
  assert.equal(getRapMetricBySelection(sampleMetrics, "not-a-number"), undefined);
});
