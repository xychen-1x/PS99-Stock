import assert from "node:assert/strict";
import { test } from "node:test";
import type { CollectionEntry } from "../lib/big-games-api.js";
import {
  buildCatalogItemChoices,
  buildCollectionChoices,
  getCatalogDescription,
  getCatalogItemBySelection,
  getCatalogThumbnailUrl,
  parseCollectionEntries,
  parseCollectionNames,
} from "./item-catalog-search.js";

const pets: CollectionEntry[] = [
  {
    configName: "Huge Cosmic Axolotl",
    category: "Huge",
    configData: {
      name: "Huge Cosmic Axolotl",
      indexDesc: "Found in the Exclusive Cosmic Egg!",
      thumbnail: "rbxassetid://15201636161",
    },
    collection: "Pets",
  },
  {
    configName: "Turtle",
    category: "Basic",
    configData: { name: "Turtle" },
    collection: "Pets",
  },
];

test("validates and normalizes collection names", () => {
  assert.deepEqual(parseCollectionNames(["Pets", "Eggs", "Pets"]), ["Eggs", "Pets"]);
  assert.throws(() => parseCollectionNames(["Pets", 1]), /invalid list/);
});

test("validates collection entries and rejects malformed records", () => {
  assert.deepEqual(parseCollectionEntries(pets), pets);
  assert.throws(() => parseCollectionEntries({ data: [] }), /non-array/);
  assert.throws(
    () => parseCollectionEntries([{ configName: 42 }]),
    /invalid record at index 0/,
  );
});

test("collection autocomplete filters and uses category icons", () => {
  assert.deepEqual(buildCollectionChoices(["Pets", "Eggs"], "pet"), [
    { name: "🐾 Pets", value: "Pets" },
  ]);
  assert.deepEqual(buildCollectionChoices(["Pets"], ""), []);
});

test("item autocomplete returns stable keys and resolves selected entries", () => {
  const choices = buildCatalogItemChoices("Pets", pets, "cosmic");
  assert.equal(choices.length, 1);
  assert.match(choices[0]!.name, /Huge Cosmic Axolotl/);
  assert.equal(
    getCatalogItemBySelection("Pets", pets, choices[0]!.value),
    pets[0],
  );
  assert.equal(
    getCatalogItemBySelection("Pets", [...pets].reverse(), choices[0]!.value),
    pets[0],
  );
});

test("rejects selection keys from another collection", () => {
  const choice = buildCatalogItemChoices("Pets", pets, "turtle")[0]!;
  assert.equal(getCatalogItemBySelection("Eggs", pets, choice.value), undefined);
});

test("uses only validated Roblox asset ids for thumbnail URLs", () => {
  assert.equal(
    getCatalogThumbnailUrl(pets[0]!),
    "https://ps99.biggamesapi.io/image/15201636161",
  );
  assert.equal(getCatalogThumbnailUrl(pets[1]!), undefined);
  assert.equal(
    getCatalogThumbnailUrl({
      configName: "Bad",
      configData: { thumbnail: "https://example.com/image.png" },
    }),
    undefined,
  );
});


test("resolves artwork from alternate catalog asset fields", () => {
  assert.equal(
    getCatalogThumbnailUrl({
      configName: "Alternate artwork",
      configData: { iconId: 123456789 },
    }),
    "https://ps99.biggamesapi.io/image/123456789",
  );
  assert.equal(
    getCatalogThumbnailUrl({
      configName: "Top-level artwork",
      icon: "rbxassetid://987654321",
    }),
    "https://ps99.biggamesapi.io/image/987654321",
  );
});

test("extracts a concise catalog description", () => {
  assert.equal(getCatalogDescription(pets[0]!), "Found in the Exclusive Cosmic Egg!");
  assert.equal(getCatalogDescription(pets[1]!), undefined);
});
