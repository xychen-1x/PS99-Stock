import assert from "node:assert/strict";
import { test } from "node:test";
import type { ItemChangesPage } from "../lib/big-games-api.js";
import { GameUpdateMonitor, type ItemChangesApi } from "./game-update-monitor.js";
import { GameUpdateStore, type ItemChange } from "../storage/game-update-store.js";

function createChange(
  configName: string,
  version = 27_583,
): ItemChange {
  return {
    version,
    publishedAt: "2026-12-23T10:00:00.000Z",
    importedAt: "2026-12-23T10:01:00.000Z",
    collection: "Pets",
    change: "added",
    configName,
    displayName: configName,
    category: "Pets",
    rarity: "Exclusive",
    data: `https://ps99.biggamesapi.io/api/collection/Pets?configName=${encodeURIComponent(configName)}`,
    icon: null,
  };
}

function createPage(options: {
  since?: number;
  page?: number;
  pageSize?: number;
  changes?: ItemChange[];
  total?: number;
  hasMore?: boolean;
  latestVersion?: number | null;
} = {}): ItemChangesPage {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 2;

  return {
    since: { version: options.since ?? 0 },
    latestVersion: options.latestVersion ?? 27_583,
    changes: options.changes ?? [],
    total: options.total ?? (options.changes?.length ?? 0),
    page,
    pageSize,
    hasMore: options.hasMore ?? false,
  };
}

function makeStore(): GameUpdateStore {
  return new GameUpdateStore({ databasePath: ":memory:" });
}

test("poll fetches every page before committing rows and cursor", async () => {
  const store = makeStore();
  const calls: Array<{ since: number; page: number; pageSize: number }> = [];
  const pages = [
    createPage({
      changes: [createChange("Pet A"), createChange("Pet B")],
      total: 3,
      hasMore: true,
    }),
    createPage({
      page: 2,
      changes: [createChange("Pet C")],
      total: 3,
      hasMore: false,
    }),
  ];

  const api: ItemChangesApi = {
    async getItemChanges(since, page, pageSize) {
      calls.push({ since, page, pageSize });
      const result = pages[page - 1];

      if (!result) {
        throw new Error("Unexpected page request.");
      }

      return result;
    },
  };

  try {
    const monitor = new GameUpdateMonitor(api, store, { pageSize: 2 });
    const result = await monitor.poll();

    assert.deepEqual(calls, [
      { since: 0, page: 1, pageSize: 2 },
      { since: 0, page: 2, pageSize: 2 },
    ]);
    assert.equal(result.pagesFetched, 2);
    assert.equal(result.changesFetched, 3);
    assert.equal(result.changesInserted, 3);
    assert.equal(store.getChangeCount(), 3);
    assert.equal(store.getLastSeenVersion(), 27_583);
  } finally {
    store.close();
  }
});

test("does not commit partial results when a later page fails", async () => {
  const store = makeStore();
  let requestedPage = 0;

  const api: ItemChangesApi = {
    async getItemChanges() {
      requestedPage += 1;

      if (requestedPage === 1) {
        return createPage({
          changes: [createChange("Pet A"), createChange("Pet B")],
          total: 3,
          hasMore: true,
        });
      }

      throw new Error("Simulated API outage on page 2.");
    },
  };

  try {
    const monitor = new GameUpdateMonitor(api, store, { pageSize: 2 });

    await assert.rejects(() => monitor.poll(), /Simulated API outage/);
    assert.equal(store.getChangeCount(), 0);
    assert.equal(store.getLastSeenVersion(), null);
  } finally {
    store.close();
  }
});

test("deduplicates the same item change returned more than once", async () => {
  const store = makeStore();
  const duplicate = createChange("Pet A");

  const api: ItemChangesApi = {
    async getItemChanges(_since, page) {
      return page === 1
        ? createPage({
            changes: [duplicate],
            total: 2,
            hasMore: true,
          })
        : createPage({
            page: 2,
            changes: [duplicate],
            total: 2,
            hasMore: false,
          });
    },
  };

  try {
    const monitor = new GameUpdateMonitor(api, store, { pageSize: 2 });
    const result = await monitor.poll();

    assert.equal(result.changesFetched, 2);
    assert.equal(result.changesInserted, 1);
    assert.equal(store.getChangeCount(), 1);
    assert.equal(store.getLastSeenVersion(), 27_583);
  } finally {
    store.close();
  }
});

test("a new poll after reopening storage resumes from the saved version", async () => {
  const store = makeStore();
  const api: ItemChangesApi = {
    async getItemChanges() {
      return createPage({
        changes: [createChange("Pet A", 27_582)],
        total: 1,
        latestVersion: 27_582,
      });
    },
  };

  const firstMonitor = new GameUpdateMonitor(api, store, { pageSize: 2 });

  try {
    await firstMonitor.poll();
    assert.equal(store.getLastSeenVersion(), 27_583);
  } finally {
    store.close();
  }
});

test("rejects a response with an unexpected page number without saving data", async () => {
  const store = makeStore();
  const api: ItemChangesApi = {
    async getItemChanges() {
      return createPage({
        page: 2,
        changes: [createChange("Pet A")],
        total: 1,
      });
    },
  };

  try {
    const monitor = new GameUpdateMonitor(api, store, { pageSize: 2 });

    await assert.rejects(
      () => monitor.poll(),
      /invalid pagination structure/,
    );
    assert.equal(store.getChangeCount(), 0);
    assert.equal(store.getLastSeenVersion(), null);
  } finally {
    store.close();
  }
});
