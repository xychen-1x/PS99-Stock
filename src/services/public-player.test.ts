import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getPublicPlayerView,
  parsePublicPlayerResponse,
} from "./public-player.js";

test("parses an opted-in public profile and inventory", () => {
  const player = parsePublicPlayerResponse({
    account: {
      robloxUserId: "12345",
      username: "ExamplePlayer",
      displayName: "Example",
      publicViews: { profile: true, inventory: true },
    },
    views: {
      profile: {
        available: true,
        isStale: false,
        fetchedAt: "2026-12-23T00:00:00.000Z",
        data: { Rank: 25, Rebirths: 4 },
      },
      inventory: {
        available: true,
        isStale: false,
        fetchedAt: "2026-12-23T00:00:00.000Z",
        data: { items: [], equipped: {} },
      },
    },
  });

  assert.equal(player.account.username, "ExamplePlayer");
  assert.equal(getPublicPlayerView(player, "profile")?.available, true);
  assert.equal(getPublicPlayerView(player, "inventory")?.available, true);
});

test("preserves a not-public view without treating it as an API failure", () => {
  const player = parsePublicPlayerResponse({
    account: {
      robloxUserId: "12345",
      username: "ExamplePlayer",
      displayName: null,
      publicViews: { profile: true },
    },
    views: {
      inventory: { available: false, reason: "not_public" },
    },
  });

  assert.equal(getPublicPlayerView(player, "inventory")?.available, false);
  assert.equal(getPublicPlayerView(player, "inventory")?.reason, "not_public");
});

test("rejects malformed account and view structures", () => {
  assert.throws(
    () => parsePublicPlayerResponse({ account: { username: "bad" } }),
    /invalid account fields/,
  );
  assert.throws(
    () =>
      parsePublicPlayerResponse({
        account: {
          robloxUserId: "1",
          username: "Example",
          displayName: null,
          publicViews: {},
        },
        views: { profile: { available: "yes" } },
      }),
    /invalid profile view/,
  );
});
