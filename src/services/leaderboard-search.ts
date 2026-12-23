import type {
  LeaderboardEntry,
  LeaderboardMeta,
  LeaderboardPage,
  LeaderboardsResponse,
} from "../lib/big-games-api.js";

export interface LeaderboardChoice {
  name: string;
  value: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function parseLeaderboardMeta(value: unknown): LeaderboardMeta {
  if (!isRecord(value)) {
    throw new Error("BIG Games leaderboard metadata is not an object.");
  }

  const validStates = ["live", "ended", "final", "inactive"];
  if (
    typeof value.id !== "string" ||
    !/^[A-Za-z0-9_]{1,64}$/.test(value.id) ||
    typeof value.state !== "string" ||
    !validStates.includes(value.state) ||
    !isNullableNumber(value.scoringEndsAt) ||
    !isNullableNumber(value.listSize) ||
    (value.codec !== null && typeof value.codec !== "string")
  ) {
    throw new Error("BIG Games leaderboard metadata contains invalid fields.");
  }

  let live: LeaderboardMeta["live"] = null;
  if (value.live !== null) {
    if (!isRecord(value.live) || !isNullableNumber(value.live.updatedAt)) {
      throw new Error("BIG Games leaderboard contains invalid live metadata.");
    }
    live = { updatedAt: value.live.updatedAt };
  }

  let final: LeaderboardMeta["final"] = null;
  if (value.final !== null) {
    if (
      !isRecord(value.final) ||
      !isNullableNumber(value.final.endedAt) ||
      !isNullableNumber(value.final.capturedAt) ||
      !isNullableNumber(value.final.entries) ||
      !isNullableNumber(value.final.rewardedThroughRank)
    ) {
      throw new Error("BIG Games leaderboard contains invalid final metadata.");
    }
    final = {
      endedAt: value.final.endedAt,
      capturedAt: value.final.capturedAt,
      entries: value.final.entries,
      rewardedThroughRank: value.final.rewardedThroughRank,
    };
  }

  return {
    id: value.id,
    state: value.state as LeaderboardMeta["state"],
    scoringEndsAt: value.scoringEndsAt,
    listSize: value.listSize,
    codec: value.codec,
    live,
    final,
  };
}

/** Validate the board index before it is used for autocomplete. */
export function parseLeaderboards(value: unknown): LeaderboardsResponse {
  if (!isRecord(value) || !Array.isArray(value.leaderboards)) {
    throw new Error("BIG Games leaderboard index returned an invalid response.");
  }
  return {
    leaderboards: value.leaderboards.map(parseLeaderboardMeta),
  };
}

export function buildLeaderboardChoices(
  leaderboards: readonly LeaderboardMeta[],
  query: string,
): LeaderboardChoice[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  const stateIcon: Record<LeaderboardMeta["state"], string> = {
    live: "🟢",
    ended: "🟡",
    final: "🏁",
    inactive: "⚪",
  };

  return leaderboards
    .filter((board) => board.id.toLowerCase().includes(normalized))
    .slice(0, 25)
    .map((board) => {
      const label = stateIcon[board.state] + " " + board.id + " · " + board.state;
      return {
        name: label.length > 100 ? label.slice(0, 97) + "..." : label,
        value: board.id,
      };
    });
}

/** Validate a single standings page before displaying names or scores. */
export function parseLeaderboardPage(value: unknown): LeaderboardPage {
  if (
    !isRecord(value) ||
    !isRecord(value.leaderboard) ||
    (value.source !== "live" && value.source !== "final") ||
    !isNullableNumber(value.updatedAt) ||
    typeof value.total !== "number" ||
    !Number.isInteger(value.total) ||
    value.total < 0 ||
    typeof value.page !== "number" ||
    !Number.isInteger(value.page) ||
    value.page < 1 ||
    typeof value.pageSize !== "number" ||
    !Number.isInteger(value.pageSize) ||
    value.pageSize < 1 ||
    !Array.isArray(value.entries)
  ) {
    throw new Error("BIG Games leaderboard endpoint returned an invalid page.");
  }

  const entries: LeaderboardEntry[] = value.entries.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      typeof entry.Rank !== "number" ||
      !Number.isInteger(entry.Rank) ||
      entry.Rank < 1 ||
      (entry.UserID !== null &&
        (typeof entry.UserID !== "number" || !Number.isFinite(entry.UserID))) ||
      (entry.Name !== null && typeof entry.Name !== "string") ||
      (entry.DisplayName !== null && typeof entry.DisplayName !== "string") ||
      typeof entry.Value !== "number" ||
      !Number.isFinite(entry.Value) ||
      (entry.RewardTier !== undefined &&
        entry.RewardTier !== null &&
        (typeof entry.RewardTier !== "number" || !Number.isFinite(entry.RewardTier)))
    ) {
      throw new Error("BIG Games leaderboard contains an invalid standings row.");
    }

    return {
      Rank: entry.Rank,
      UserID: entry.UserID as number | null,
      Name: entry.Name as string | null,
      DisplayName: entry.DisplayName as string | null,
      Value: entry.Value,
      ...(entry.RewardTier !== undefined
        ? { RewardTier: entry.RewardTier as number | null }
        : {}),
    };
  });

  return {
    leaderboard: parseLeaderboardMeta(value.leaderboard),
    source: value.source,
    updatedAt: value.updatedAt,
    total: value.total,
    page: value.page,
    pageSize: value.pageSize,
    entries,
  };
}

export function formatLeaderboardTimestamp(value: number | null): string | undefined {
  if (value === null) return undefined;
  const date = new Date(value * 1_000);
  return Number.isNaN(date.getTime()) ? undefined : date.toLocaleString("en-US");
}
