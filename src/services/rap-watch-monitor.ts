import type { BigGamesApiClient } from "../lib/big-games-api.js";
import {
  formatRapItemName,
  getRapMetricSelectionKey,
  parseRapMetrics,
} from "./rap-search.js";
import type { RapWatchChange, WatchlistStore } from "../storage/watchlist-store.js";

export interface RapWatchMonitorResult {
  metricsProcessed: number;
  changesDetected: number;
  changes: RapWatchChange[];
}

export class RapWatchMonitor {
  constructor(
    private readonly api: Pick<BigGamesApiClient, "getRap">,
    private readonly store: WatchlistStore,
  ) {}

  async poll(): Promise<RapWatchMonitorResult> {
    const response: unknown = await this.api.getRap();
    const metrics = parseRapMetrics(response);
    const snapshots = metrics.map((metric) => ({
      itemKey: getRapMetricSelectionKey(metric),
      itemId: String(metric.configData.id),
      category: metric.category,
      itemName: formatRapItemName(metric),
      value: metric.value,
    }));
    const changes = this.store.recordRapSnapshots(snapshots);

    return {
      metricsProcessed: snapshots.length,
      changesDetected: changes.length,
      changes,
    };
  }
}
