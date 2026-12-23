import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GameUpdateStore, type ItemChange } from "./game-update-store.js";

function createChange(configName: string): ItemChange {
  return {
    version: 27_583,
    publishedAt: "2026-12-23T10:00:00.000Z",
    importedAt: "2026-12-23T10:01:00.000Z",
    collection: "Pets",
    change: "added",
    configName,
    displayName: configName,
    category: "Pets",
    rarity: "Exclusive",
    data: "https://ps99.biggamesapi.io/api/collection/Pets",
    icon: null,
  };
}

test("persists the cursor and item changes across database reopen", () => {
  const directory = mkdtempSync(join(tmpdir(), "ps99-stock-test-"));
  const databasePath = join(directory, "monitor.sqlite");

  try {
    const firstStore = new GameUpdateStore({ databasePath });

    try {
      assert.equal(firstStore.getLastSeenVersion(), null);
      assert.equal(
        firstStore.commitPoll(null, 27_583, [createChange("Pet A")]),
        1,
      );
    } finally {
      firstStore.close();
    }

    const reopenedStore = new GameUpdateStore({ databasePath });

    try {
      assert.equal(reopenedStore.getLastSeenVersion(), 27_583);
      assert.equal(reopenedStore.getChangeCount(), 1);
    } finally {
      reopenedStore.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("uses a unique key to ignore duplicate change rows", () => {
  const store = new GameUpdateStore({ databasePath: ":memory:" });
  const change = createChange("Pet A");

  try {
    assert.equal(store.commitPoll(null, 27_583, [change]), 1);
    assert.equal(store.commitPoll(27_583, 27_583, [change]), 0);
    assert.equal(store.getChangeCount(), 1);
  } finally {
    store.close();
  }
});

test("rejects a stale cursor and leaves the committed transaction unchanged", () => {
  const store = new GameUpdateStore({ databasePath: ":memory:" });

  try {
    store.commitPoll(null, 27_583, [createChange("Pet A")]);

    assert.throws(
      () => store.commitPoll(null, 27_584, [createChange("Pet B")]),
      /cursor changed during polling/,
    );

    assert.equal(store.getLastSeenVersion(), 27_583);
    assert.equal(store.getChangeCount(), 1);
  } finally {
    store.close();
  }
});
