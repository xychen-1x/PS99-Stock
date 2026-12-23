import assert from "node:assert/strict";
import { test } from "node:test";
import type { BigGamesApiClient, ItemMetric } from "../lib/big-games-api.js";
import { getRapMetricSelectionKey } from "./rap-search.js";
import { RapWatchMonitor } from "./rap-watch-monitor.js";
import { WatchlistStore } from "../storage/watchlist-store.js";

test("uses a silent RAP baseline and alerts only on later tracked value changes", async () => {
  const store = new WatchlistStore({ databasePath: ":memory:" });
  let value = 1_000;

  const metric: ItemMetric = {
    category: "Pet",
    configData: { id: "Huge Cat" },
    value,
  };

  store.addTrackedItem({
    guildId: "guild-1",
    userId: "member-1",
    itemKey: getRapMetricSelectionKey(metric),
    itemId: "Huge Cat",
    category: "Pet",
    itemName: "Huge Cat",
  });

  const api = {
    async getRap() {
      return [{ ...metric, value }];
    },
  };

  try {
    const monitor = new RapWatchMonitor(api as Pick<BigGamesApiClient, "getRap">, store);

    const baseline = await monitor.poll();
    assert.equal(baseline.metricsProcessed, 1);
    assert.equal(baseline.changesDetected, 0);

    value = 1_250;
    const changed = await monitor.poll();
    assert.equal(changed.changesDetected, 1);
    assert.equal(changed.changes[0]?.previousValue, 1_000);
    assert.equal(changed.changes[0]?.currentValue, 1_250);

    const unchanged = await monitor.poll();
    assert.equal(unchanged.changesDetected, 0);
  } finally {
    store.close();
  }
});
