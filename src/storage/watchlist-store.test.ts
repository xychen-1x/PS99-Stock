import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_TRACKED_ITEMS_PER_MEMBER,
  WatchlistStore,
} from "./watchlist-store.js";

function itemKey(number: number): string {
  return number.toString(16).padStart(64, "0");
}

function trackedItem(number: number) {
  return {
    guildId: "guild-1",
    userId: "member-1",
    itemKey: itemKey(number),
    itemId: `Pet ${number}`,
    category: "Pet",
    itemName: `Pet ${number}`,
  };
}

test("stores member watchlists and tracking channels", () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });

  try {
    assert.equal(store.addTrackedItem(trackedItem(1)), "added");
    assert.equal(store.addTrackedItem(trackedItem(1)), "already-tracked");
    assert.equal(store.listTrackedItems("guild-1", "member-1").length, 1);

    store.setTrackingChannel("guild-1", "channel-1");

    const subscribers = store.getTrackedSubscribersForItem("Pet 1");
    assert.equal(subscribers.length, 1);
    assert.equal(subscribers[0]?.guildId, "guild-1");
    assert.equal(subscribers[0]?.userId, "member-1");
    assert.equal(subscribers[0]?.channelId, "channel-1");
  } finally {
    store.close();
  }
});

test("enforces the per-member watchlist limit without blocking other members", () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });

  try {
    for (let index = 1; index <= MAX_TRACKED_ITEMS_PER_MEMBER; index += 1) {
      assert.equal(store.addTrackedItem(trackedItem(index)), "added");
    }

    assert.equal(
      store.addTrackedItem(trackedItem(MAX_TRACKED_ITEMS_PER_MEMBER + 1)),
      "limit-reached",
    );
    assert.equal(
      store.addTrackedItem({
        ...trackedItem(MAX_TRACKED_ITEMS_PER_MEMBER + 1),
        userId: "member-2",
      }),
      "added",
    );
  } finally {
    store.close();
  }
});

test("records RAP baselines silently and reports only subsequent value changes", () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });
  const snapshot = {
    itemKey: itemKey(1),
    itemId: "Huge Cat",
    category: "Pet",
    itemName: "Huge Cat",
    value: 1_000,
  };

  try {
    store.addTrackedItem({
      guildId: "guild-1",
      userId: "member-1",
      itemKey: snapshot.itemKey,
      itemId: snapshot.itemId,
      category: snapshot.category,
      itemName: snapshot.itemName,
    });
    store.setTrackingChannel("guild-1", "channel-1");

    assert.deepEqual(store.recordRapSnapshots([snapshot]), []);

    const changes = store.recordRapSnapshots([
      { ...snapshot, value: 1_250 },
    ]);

    assert.equal(changes.length, 1);
    assert.equal(changes[0]?.previousValue, 1_000);
    assert.equal(changes[0]?.currentValue, 1_250);
    assert.equal(changes[0]?.channelId, "channel-1");

    assert.deepEqual(
      store.recordRapSnapshots([{ ...snapshot, value: 1_250 }]),
      [],
    );
  } finally {
    store.close();
  }
});

test("removes only the selected member's watchlist entry", () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });
  const first = trackedItem(1);

  try {
    store.addTrackedItem(first);
    store.addTrackedItem({ ...first, userId: "member-2" });

    assert.equal(store.removeTrackedItem("guild-1", "member-1", first.itemKey), true);
    assert.equal(store.removeTrackedItem("guild-1", "member-1", first.itemKey), false);
    assert.equal(store.listTrackedItems("guild-1", "member-1").length, 0);
    assert.equal(store.listTrackedItems("guild-1", "member-2").length, 1);
  } finally {
    store.close();
  }
});

test("rejects malformed metric keys and invalid RAP values", () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });

  try {
    assert.throws(
      () => store.addTrackedItem({ ...trackedItem(1), itemKey: "not-a-hash" }),
      /64-character hexadecimal/,
    );
    assert.throws(
      () =>
        store.recordRapSnapshots([{
          itemKey: itemKey(1),
          itemId: "Pet",
          category: "Pet",
          itemName: "Pet",
          value: Number.NaN,
        }]),
      /non-negative finite number/,
    );
  } finally {
    store.close();
  }
});
