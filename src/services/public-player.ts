import type {
  PublicPlayerResponse,
  PublicPlayerViewEnvelope,
  PublicPlayerViewKey,
} from "../lib/big-games-api.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseViewEnvelope(value: unknown, key: string): PublicPlayerViewEnvelope {
  if (!isRecord(value) || typeof value.available !== "boolean") {
    throw new Error("BIG Games public player response contains an invalid " + key + " view.");
  }

  if (value.reason !== undefined && typeof value.reason !== "string") {
    throw new Error("BIG Games public player response contains an invalid view reason.");
  }
  if (value.isStale !== undefined && typeof value.isStale !== "boolean") {
    throw new Error("BIG Games public player response contains an invalid stale flag.");
  }
  if (
    value.fetchedAt !== undefined &&
    value.fetchedAt !== null &&
    typeof value.fetchedAt !== "string"
  ) {
    throw new Error("BIG Games public player response contains an invalid fetch timestamp.");
  }

  return value as unknown as PublicPlayerViewEnvelope;
}

/** Validate the documented /v1/players/:slug response before rendering it. */
export function parsePublicPlayerResponse(value: unknown): PublicPlayerResponse {
  if (!isRecord(value) || !isRecord(value.account)) {
    throw new Error("BIG Games public player endpoint returned an invalid account.");
  }

  const account = value.account;
  if (
    typeof account.robloxUserId !== "string" ||
    typeof account.username !== "string" ||
    (account.displayName !== null && typeof account.displayName !== "string") ||
    !isRecord(account.publicViews)
  ) {
    throw new Error("BIG Games public player endpoint returned invalid account fields.");
  }

  if (!Object.values(account.publicViews).every((enabled) => enabled === true)) {
    throw new Error("BIG Games public player endpoint returned invalid public-view settings.");
  }

  let views: PublicPlayerResponse["views"];
  if (value.views !== undefined) {
    if (!isRecord(value.views)) {
      throw new Error("BIG Games public player endpoint returned an invalid views map.");
    }

    const parsed: Partial<Record<PublicPlayerViewKey, PublicPlayerViewEnvelope>> = {};
    for (const key of ["profile", "inventory"] as const) {
      if (value.views[key] !== undefined) {
        parsed[key] = parseViewEnvelope(value.views[key], key);
      }
    }
    views = parsed;
  }

  return {
    account: {
      robloxUserId: account.robloxUserId,
      username: account.username,
      displayName: account.displayName,
      publicViews: account.publicViews as Record<string, boolean>,
    },
    ...(views ? { views } : {}),
  };
}

export function getPublicPlayerView(
  player: PublicPlayerResponse,
  key: PublicPlayerViewKey,
): PublicPlayerViewEnvelope | undefined {
  return player.views?.[key];
}

export function getNumericField(
  record: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function formatPlayerNumber(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}
