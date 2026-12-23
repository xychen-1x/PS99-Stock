import assert from "node:assert/strict";
import { test } from "node:test";
import type { MessageCreateOptions } from "discord.js";
import type { ItemChange } from "../storage/game-update-store.js";
import { WatchlistStore } from "../storage/watchlist-store.js";
import {
  WatchlistNotifier,
  type WatchlistDeliveryAdapter,
} from "./watchlist-notifier.js";

const itemKey = "a".repeat(64);

function createChange(): ItemChange {
  return {
    version: 27_584,
    publishedAt: "2026-12-23T10:00:00.000Z",
    importedAt: "2026-12-23T10:01:00.000Z",
    collection: "Pets",
    change: "changed",
    configName: "Huge Cat",
    displayName: "Huge Cat",
    category: "Huge",
    rarity: "Exclusive",
    data: "https://ps99.biggamesapi.io/api/collection/Pets?configName=Huge%20Cat",
    icon: null,
  };
}

test("sends matching catalog changes to the member DM and configured guild channel", async () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });
  const deliveries: Array<{ type: "dm" | "channel"; id: string; options: MessageCreateOptions }> = [];

  const adapter: WatchlistDeliveryAdapter = {
    async sendDirectMessage(userId, options) {
      deliveries.push({ type: "dm", id: userId, options });
    },
    async sendChannelMessage(channelId, options) {
      deliveries.push({ type: "channel", id: channelId, options });
    },
  };

  try {
    store.addTrackedItem({
      guildId: "guild-1",
      userId: "member-1",
      itemKey,
      itemId: "Huge Cat",
      category: "Pet",
      itemName: "Huge Cat",
    });
    store.setTrackingChannel("guild-1", "channel-1");

    const notifier = new WatchlistNotifier(store, adapter);
    const result = await notifier.notifyCatalogChanges([createChange()]);

    assert.deepEqual(result, {
      directMessagesSent: 1,
      channelMessagesSent: 1,
    });
    assert.deepEqual(
      deliveries.map((delivery) => [delivery.type, delivery.id]),
      [["dm", "member-1"], ["channel", "channel-1"]],
    );
    assert.equal(deliveries[0]?.options.embeds?.length, 1);
  } finally {
    store.close();
  }
});

test("does not send catalog changes when the item's category does not map to the collection", async () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });
  let deliveries = 0;

  const adapter: WatchlistDeliveryAdapter = {
    async sendDirectMessage() {
      deliveries += 1;
    },
    async sendChannelMessage() {
      deliveries += 1;
    },
  };

  try {
    store.addTrackedItem({
      guildId: "guild-1",
      userId: "member-1",
      itemKey,
      itemId: "Huge Cat",
      category: "UnknownType",
      itemName: "Huge Cat",
    });

    const notifier = new WatchlistNotifier(store, adapter);
    const result = await notifier.notifyCatalogChanges([createChange()]);

    assert.deepEqual(result, {
      directMessagesSent: 0,
      channelMessagesSent: 0,
    });
    assert.equal(deliveries, 0);
  } finally {
    store.close();
  }
});

test("sends RAP changes to DMs and the server alert channel", async () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });
  const deliveries: Array<"dm" | "channel"> = [];
  const adapter: WatchlistDeliveryAdapter = {
    async sendDirectMessage() {
      deliveries.push("dm");
    },
    async sendChannelMessage() {
      deliveries.push("channel");
    },
  };

  try {
    store.addTrackedItem({
      guildId: "guild-1",
      userId: "member-1",
      itemKey,
      itemId: "Huge Cat",
      category: "Pet",
      itemName: "Huge Cat",
    });
    store.setTrackingChannel("guild-1", "channel-1");

    store.recordRapSnapshots([{
      itemKey,
      itemId: "Huge Cat",
      category: "Pet",
      itemName: "Huge Cat",
      value: 1_000,
    }]);
    const changes = store.recordRapSnapshots([{
      itemKey,
      itemId: "Huge Cat",
      category: "Pet",
      itemName: "Huge Cat",
      value: 1_500,
    }]);

    const notifier = new WatchlistNotifier(store, adapter);
    const result = await notifier.notifyRapChanges(changes);

    assert.deepEqual(result, {
      directMessagesSent: 1,
      channelMessagesSent: 1,
    });
    assert.deepEqual(deliveries, ["dm", "channel"]);
  } finally {
    store.close();
  }
});
