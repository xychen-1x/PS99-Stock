import assert from "node:assert/strict";
import { test } from "node:test";
import type { ItemMetric } from "../lib/big-games-api.js";
import { buildItemMetricEmbed } from "./item-metric-embed.js";

const metric: ItemMetric = {
  category: "Pet",
  configData: { id: "Huge Cat", pt: 1, sh: true },
  value: 1_456_980,
};

test("builds a compact RAP embed with attribution and a thumbnail", () => {
  const embed = buildItemMetricEmbed(
    metric,
    "RAP",
    "https://ps99.biggamesapi.io/image/15201636161",
  ).toJSON();

  assert.equal(embed.title, "🐾 Huge Cat (Golden, Shiny)");
  assert.deepEqual(embed.fields?.[0], {
    name: "💎 RAP",
    value: "1,456,980 diamonds",
    inline: true,
  });
  assert.deepEqual(embed.fields?.[1], {
    name: "Category",
    value: "🐾 Pet",
    inline: true,
  });
  assert.equal(embed.thumbnail?.url, "https://ps99.biggamesapi.io/image/15201636161");
  assert.equal(embed.footer?.text, "BIG Games · Cached up to 4 hours");
  assert.equal(embed.description, undefined);
});

test("builds a compact Exists embed without a thumbnail when none is available", () => {
  const embed = buildItemMetricEmbed(metric, "Exists").toJSON();

  assert.deepEqual(embed.fields?.[0], {
    name: "📊 Exists",
    value: "1,456,980 copies",
    inline: true,
  });
  assert.equal(embed.thumbnail, undefined);
  assert.equal(embed.footer?.text, "BIG Games · Cached up to 1 minute");
});
