import assert from "node:assert/strict";
import { test } from "node:test";
import type { ItemMetric } from "../lib/big-games-api.js";
import {
  buildItemAutocompleteChoices,
  formatItemMetricName,
  getItemCategoryEmoji,
  getItemMetricBySelection,
  parseItemMetrics,
} from "./item-metric-search.js";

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

test("validates the shared RAP and Exists metric response shape", () => {
  assert.deepEqual(parseItemMetrics(sampleMetrics, "Exists"), sampleMetrics);
  assert.deepEqual(parseItemMetrics([], "RAP"), []);
});

test("rejects non-array and malformed metric responses with endpoint context", () => {
  assert.throws(
    () => parseItemMetrics({ data: [] }, "Exists"),
    /BIG Games Exists endpoint returned a non-array response/,
  );

  assert.throws(
    () =>
      parseItemMetrics(
        [{ category: "Pet", configData: {}, value: 10 }],
        "Exists",
      ),
    /invalid record at index 0/,
  );

  assert.throws(
    () =>
      parseItemMetrics(
        [{ category: "Pet", configData: { id: "Cat" }, value: Number.NaN }],
        "RAP",
      ),
    /BIG Games RAP endpoint returned an invalid record/,
  );
});

test("formats item names with recognized variant flags", () => {
  assert.equal(
    formatItemMetricName(sampleMetrics[0]!),
    "Huge Cat (Golden, Shiny)",
  );
  assert.equal(formatItemMetricName(sampleMetrics[2]!), "Turtle (Rainbow)");
});

test("maps known categories to readable emojis", () => {
  assert.equal(getItemCategoryEmoji("Pet"), "🐾");
  assert.equal(getItemCategoryEmoji("Egg"), "🥚");
  assert.equal(getItemCategoryEmoji("XPPotion"), "🧪");
  assert.equal(getItemCategoryEmoji("Enchant"), "✨");
  assert.equal(getItemCategoryEmoji("UnknownCategory"), "📦");
});

test("autocomplete searches item and category names and returns a stable selection", () => {
  const choices = buildItemAutocompleteChoices(sampleMetrics, "golden");
  assert.equal(choices.length, 1);
  assert.match(choices[0]!.name, /^🐾 Huge Cat \(Golden, Shiny\) · Pet$/);
  assert.equal(
    getItemMetricBySelection(sampleMetrics, choices[0]!.value),
    sampleMetrics[0],
  );

  const categoryChoice = buildItemAutocompleteChoices(sampleMetrics, "xppotion");
  assert.equal(categoryChoice.length, 1);
  assert.equal(
    getItemMetricBySelection(sampleMetrics, categoryChoice[0]!.value),
    sampleMetrics[1],
  );

  assert.deepEqual(buildItemAutocompleteChoices(sampleMetrics, "   "), []);
});

test("autocomplete respects Discord's 25-choice and 100-character limits", () => {
  const metrics = Array.from({ length: 30 }, (_, index) => ({
    category: "Pet",
    configData: { id: `Cat ${index}` },
    value: index,
  }));

  const choices = buildItemAutocompleteChoices(metrics, "cat");
  assert.equal(choices.length, 25);
  assert.ok(choices.every((choice) => choice.value.length === 64));
  assert.ok(choices.every((choice) => choice.name.length <= 100));
  assert.ok(
    choices.every((choice) =>
      getItemMetricBySelection(metrics, choice.value) !== undefined,
    ),
  );
});

test("stable selections remain valid if API rows are reordered", () => {
  const choice = buildItemAutocompleteChoices(sampleMetrics, "turtle")[0];

  assert.ok(choice);
  assert.equal(
    getItemMetricBySelection([...sampleMetrics].reverse(), choice.value),
    sampleMetrics[2],
  );
});

test("selection rejects malformed or unknown keys", () => {
  assert.equal(getItemMetricBySelection(sampleMetrics, "0"), undefined);
  assert.equal(
    getItemMetricBySelection(sampleMetrics, "f".repeat(64)),
    undefined,
  );
  assert.equal(getItemMetricBySelection(sampleMetrics, "not-a-key"), undefined);
});
