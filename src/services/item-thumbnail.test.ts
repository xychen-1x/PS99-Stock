import assert from "node:assert/strict";
import { test } from "node:test";
import type { BigGamesApiClient, ItemMetric } from "../lib/big-games-api.js";
import {
  clearMetricThumbnailCacheForTests,
  resolveMetricCollection,
  resolveMetricThumbnailUrl,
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

test("resolves a validated catalog thumbnail and reuses its cache", async () => {
  clearMetricThumbnailCacheForTests();

  let collectionsCalls = 0;
  let collectionCalls = 0;
  const api = {
    async getCollections() {
      collectionsCalls += 1;
      return ["Pets"];
    },
    async getCollection(collection: string, query: { configName?: string }) {
      collectionCalls += 1;
      assert.equal(collection, "Pets");
      assert.equal(query.configName, "Huge Cat");
      return [{
        configName: "Huge Cat",
        category: "Huge",
        configData: {
          name: "Huge Cat",
          thumbnail: "rbxassetid://15201636161",
          goldenThumbnail: "rbxassetid://15201636162",
        },
        collection: "Pets",
      }];
    },
  } as unknown as BigGamesApiClient;

  const regularMetric: ItemMetric = {
    category: "Pet",
    configData: { id: "Huge Cat" },
    value: 100,
  };
  const goldenMetric: ItemMetric = {
    category: "Pet",
    configData: { id: "Huge Cat", pt: 1 },
    value: 100,
  };

  assert.equal(
    await resolveMetricThumbnailUrl(api, regularMetric),
    "https://ps99.biggamesapi.io/image/15201636161",
  );
  assert.equal(
    await resolveMetricThumbnailUrl(api, goldenMetric),
    "https://ps99.biggamesapi.io/image/15201636162",
  );
  assert.equal(collectionsCalls, 1);
  assert.equal(collectionCalls, 2);
});

test("returns no thumbnail for missing or invalid catalog artwork", async () => {
  clearMetricThumbnailCacheForTests();

  const api = {
    async getCollections() {
      return ["Pets"];
    },
    async getCollection() {
      return [{
        configName: "Cat",
        configData: { thumbnail: "https://example.com/cat.png" },
      }];
    },
  } as unknown as BigGamesApiClient;

  assert.equal(
    await resolveMetricThumbnailUrl(api, {
      category: "Pet",
      configData: { id: "Cat" },
      value: 1,
    }),
    undefined,
  );
});
