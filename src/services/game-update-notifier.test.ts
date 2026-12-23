import assert from "node:assert/strict";
import { test } from "node:test";
import type { ItemChange } from "../storage/game-update-store.js";
import { GameUpdateStore } from "../storage/game-update-store.js";
import {
  createGameUpdateEmbed,
  GameUpdateNotifier,
  type NotificationChannel,
} from "./game-update-notifier.js";

function createChange(configName: string, version = 27_583): ItemChange {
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
    data: "https://ps99.biggamesapi.io/api/collection/Pets",
    icon: null,
  };
}

test("creates an update embed with one field per item", () => {
  const embed = createGameUpdateEmbed([
    createChange("Pet A"),
    createChange("Pet B", 27_584),
  ]);
  const json = embed.toJSON();

  assert.equal(json.title, "Pet Simulator 99 — Game Updates");
  assert.equal(json.fields?.length, 2);
  assert.match(json.fields?.[0]?.value ?? "", /Added/);
  assert.match(json.fields?.[0]?.value ?? "", /View item data/);
});

test("delivers pending changes in batches and marks them only after send", async () => {
  const store = new GameUpdateStore({ databasePath: ":memory:" });
  const changes = Array.from({ length: 12 }, (_, index) =>
    createChange(`Pet ${index + 1}`),
  );
  const sent: Array<{ id: string; fieldCount: number }> = [];
  let nextId = 0;

  const channel: NotificationChannel = {
    async send(options) {
      nextId += 1;
      const id = `discord-message-${nextId}`;
      sent.push({
        id,
        fieldCount: options.embeds?.[0] instanceof Object
          ? (options.embeds[0] as { data?: { fields?: unknown[] } }).data?.fields?.length ?? 0
          : 0,
      });
      return { id };
    },
  };

  try {
    store.commitPoll(null, 27_583, changes, true);
    assert.equal(store.getPendingChanges().length, 0);
    store.commitPoll(27_583, 27_584, changes.map((change, index) => ({
      ...change,
      version: 27_584,
      configName: `New Pet ${index + 1}`,
      displayName: `New Pet ${index + 1}`,
    })));

    const notifier = new GameUpdateNotifier(store, async () => channel, {
      batchSize: 10,
      maxMessagesPerRun: 3,
    });
    const result = await notifier.deliverPending();

    assert.equal(result.messagesSent, 2);
    assert.equal(result.changesNotified, 12);
    assert.deepEqual(sent.map((message) => message.fieldCount), [10, 2]);
    assert.equal(store.getPendingChanges(20).length, 0);
  } finally {
    store.close();
  }
});

test("keeps changes pending when Discord send fails", async () => {
  const store = new GameUpdateStore({ databasePath: ":memory:" });

  try {
    const change = createChange("Pet A");
    store.commitPoll(null, 27_583, [], true);
    store.commitPoll(27_583, 27_584, [{ ...change, version: 27_584 }]);

    const notifier = new GameUpdateNotifier(
      store,
      async () => ({
        async send() {
          throw new Error("Discord unavailable");
        },
      }),
    );

    await assert.rejects(() => notifier.deliverPending(), /Discord unavailable/);
    assert.equal(store.getPendingChanges().length, 1);
  } finally {
    store.close();
  }
});
