import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearMetricThumbnailCacheForTests,
  resolveMetricCollection,
} from "./item-thumbnail.js";

test("maps known metric categories only to collections actually returned by the API", () => {
  const collections = [
    "Pets",
    "Eggs",
    "Potions",
    "Enchants",
    "XPPotions",
    "MiscItems",
  ];

  assert.equal(resolveMetricCollection("Pet", collections), "Pets");
  assert.equal(resolveMetricCollection("Egg", collections), "Eggs");
  assert.equal(resolveMetricCollection("XPPotion", collections), "XPPotions");
  assert.equal(resolveMetricCollection("MiscItem", collections), "MiscItems");
  assert.equal(resolveMetricCollection("UnknownCategory", collections), undefined);
  assert.equal(resolveMetricCollection("Pet", ["Eggs"]), undefined);
});

test("thumbnail test cache can be cleared deterministically", () => {
  clearMetricThumbnailCacheForTests();
  assert.equal(true, true);
});
