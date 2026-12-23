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
