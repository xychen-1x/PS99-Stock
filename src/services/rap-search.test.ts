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
  const goldenChoice = buildRapAutocompleteChoices(sampleMetrics, "golden");
  assert.equal(goldenChoice.length, 1);
  assert.equal(
    getRapMetricBySelection(sampleMetrics, goldenChoice[0]!.value),
    sampleMetrics[0],
  );

  const categoryChoice = buildRapAutocompleteChoices(sampleMetrics, "xppotion");
  assert.equal(categoryChoice.length, 1);
  assert.equal(
    getRapMetricBySelection(sampleMetrics, categoryChoice[0]!.value),
    sampleMetrics[1],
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
  assert.ok(choices.every((choice) => choice.value.length === 64));
  assert.ok(
    choices.every((choice) =>
      getRapMetricBySelection(metrics, choice.value) !== undefined,
    ),
  );
});

test("stable selection still resolves the same item if API row order changes", () => {
  const turtleChoice = buildRapAutocompleteChoices(sampleMetrics, "turtle")[0];

  assert.ok(turtleChoice);
  assert.equal(
    getRapMetricBySelection([...sampleMetrics].reverse(), turtleChoice.value),
    sampleMetrics[2],
  );
});

test("selection rejects malformed or unknown stable keys", () => {
  assert.equal(getRapMetricBySelection(sampleMetrics, "0"), undefined);
  assert.equal(getRapMetricBySelection(sampleMetrics, "f".repeat(64)), undefined);
  assert.equal(getRapMetricBySelection(sampleMetrics, "not-a-key"), undefined);
});
