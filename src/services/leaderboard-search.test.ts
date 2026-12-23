import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLeaderboardChoices,
  parseLeaderboardPage,
  parseLeaderboards,
} from "./leaderboard-search.js";

const board = {
  id: "EggsHatched",
  state: "live",
  scoringEndsAt: 1_800_000_000,
  listSize: 10_000,
  codec: "Integer",
  live: { updatedAt: 1_799_000_000 },
  final: null,
};

test("parses boards and builds limited autocomplete choices", () => {
  const parsed = parseLeaderboards({ leaderboards: [board] });
  assert.equal(parsed.leaderboards.length, 1);
  assert.deepEqual(buildLeaderboardChoices(parsed.leaderboards, "eggs"), [
    { name: "🟢 EggsHatched · live", value: "EggsHatched" },
  ]);
  assert.deepEqual(buildLeaderboardChoices(parsed.leaderboards, ""), [
    { name: "🟢 EggsHatched · live", value: "EggsHatched" },
  ]);
});

test("parses integer leaderboard standings", () => {
  const page = parseLeaderboardPage({
    leaderboard: board,
    source: "live",
    updatedAt: 1_799_000_000,
    total: 1,
    page: 1,
    pageSize: 10,
    entries: [{
      Rank: 1,
      UserID: 12345,
      Name: "Player",
      DisplayName: "Player Display",
      Value: 999,
    }],
  });

  assert.equal(page.entries[0]?.Rank, 1);
  assert.equal(page.entries[0]?.Value, 999);
});

test("rejects malformed board metadata and standings rows", () => {
  assert.throws(() => parseLeaderboards({ leaderboards: [{ ...board, state: "unknown" }] }));
  assert.throws(() =>
    parseLeaderboardPage({
      leaderboard: board,
      source: "live",
      updatedAt: null,
      total: 1,
      page: 1,
      pageSize: 10,
      entries: [{ Rank: 1, UserID: null, Name: null, DisplayName: null, Value: "many" }],
    }),
  );
});
