import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BigGamesApiClient,
  BigGamesApiError,
} from "./big-games-api.js";

function jsonResponse(data: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify({ status: "ok", data }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

test("caches successful responses", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse(["Pets"]);
  }) as typeof fetch;

  try {
    const api = new BigGamesApiClient({ minRequestIntervalMs: 0 });
    assert.deepEqual(await api.getCollections(), ["Pets"]);
    assert.deepEqual(await api.getCollections(), ["Pets"]);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("deduplicates concurrent identical requests", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let releaseResponse: (() => void) | undefined;
  const responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });

  globalThis.fetch = (async () => {
    calls += 1;
    await responseGate;
    return jsonResponse(["Pets"]);
  }) as typeof fetch;

  try {
    const api = new BigGamesApiClient({ minRequestIntervalMs: 0 });
    const first = api.getCollections();
    const second = api.getCollections();

    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(calls, 1);

    releaseResponse?.();
    assert.deepEqual(await Promise.all([first, second]), [["Pets"], ["Pets"]]);
    assert.equal(calls, 1);
  } finally {
    releaseResponse?.();
    globalThis.fetch = originalFetch;
  }
});

test("surfaces HTTP status and Retry-After for failed requests", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ status: "error" }), {
      status: 429,
      headers: { "Retry-After": "3" },
    })) as typeof fetch;

  try {
    const api = new BigGamesApiClient({ minRequestIntervalMs: 0 });
    await assert.rejects(
      () => api.getCollections(),
      (error: unknown) =>
        error instanceof BigGamesApiError &&
        error.statusCode === 429 &&
        error.retryAfterMs === 3_000,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects invalid pagination before making a request", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse({ releases: [], total: 0, page: 1, pageSize: 20 });
  }) as typeof fetch;

  try {
    const api = new BigGamesApiClient({ minRequestIntervalMs: 0 });
    await assert.rejects(() => api.getReleases(0, 20), RangeError);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("requests public player views with a validated Roblox username", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl: URL | undefined;

  globalThis.fetch = (async (input: string | URL | Request) => {
    requestedUrl = new URL(input.toString());
    return jsonResponse({
      account: {
        robloxUserId: "12345",
        username: "ExamplePlayer",
        displayName: "Example",
        publicViews: { profile: true, inventory: true },
      },
      views: {
        profile: { available: true, data: { Rank: 10 } },
        inventory: { available: false, reason: "not_public" },
      },
    });
  }) as typeof fetch;

  try {
    const api = new BigGamesApiClient({ minRequestIntervalMs: 0 });
    const player = await api.getPublicPlayer("ExamplePlayer", ["profile", "inventory"]);

    assert.equal(requestedUrl?.pathname, "/v1/players/ExamplePlayer");
    assert.equal(requestedUrl?.searchParams.get("include"), "profile,inventory");
    assert.equal(player.account.username, "ExamplePlayer");
    assert.equal(player.views?.inventory?.available, false);

    await assert.rejects(
      () => api.getPublicPlayer("invalid username", ["profile"]),
      TypeError,
    );
    await assert.rejects(
      () => api.getPublicPlayer("ExamplePlayer", []),
      TypeError,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("requests leaderboard pages with validated pagination and source", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl: URL | undefined;

  globalThis.fetch = (async (input: string | URL | Request) => {
    requestedUrl = new URL(input.toString());
    return jsonResponse({
      leaderboard: {
        id: "EggsHatched",
        state: "live",
        scoringEndsAt: null,
        listSize: 1000,
        codec: "Integer",
        live: { updatedAt: 1_800_000_000 },
        final: null,
      },
      source: "live",
      updatedAt: 1_800_000_000,
      total: 0,
      page: 2,
      pageSize: 10,
      entries: [],
    });
  }) as typeof fetch;

  try {
    const api = new BigGamesApiClient({ minRequestIntervalMs: 0 });
    const result = await api.getLeaderboard("EggsHatched", 2, 10, "live");

    assert.equal(requestedUrl?.pathname, "/v1/leaderboards/EggsHatched");
    assert.equal(requestedUrl?.searchParams.get("page"), "2");
    assert.equal(requestedUrl?.searchParams.get("pageSize"), "10");
    assert.equal(requestedUrl?.searchParams.get("source"), "live");
    assert.equal(result.page, 2);

    await assert.rejects(
      () => api.getLeaderboard("../invalid", 1, 10),
      TypeError,
    );
    await assert.rejects(
      () => api.getLeaderboard("EggsHatched", 1, 101),
      RangeError,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("force refresh bypasses the local cache", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse({ leaderboards: [] });
  }) as typeof fetch;

  try {
    const api = new BigGamesApiClient({ minRequestIntervalMs: 0 });
    await api.getLeaderboards();
    await api.getLeaderboards();
    assert.equal(calls, 1);

    await api.getLeaderboards(true);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
