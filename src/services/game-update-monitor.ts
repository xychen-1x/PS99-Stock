import type { ItemChangesPage } from "../lib/big-games-api.js";
import type { GameUpdateStore, ItemChange } from "../storage/game-update-store.js";

export interface ItemChangesApi {
  getItemChanges(
    since: number,
    page: number,
    pageSize: number,
  ): Promise<ItemChangesPage>;
}

export interface GameUpdateMonitorOptions {
  pageSize?: number;
}

export interface GameUpdatePollResult {
  sinceVersion: number;
  latestVersion: number | null;
  pagesFetched: number;
  changesFetched: number;
  changesInserted: number;
}

const DEFAULT_PAGE_SIZE = 500;
const MAX_PAGE_SIZE = 1_000;
const MAX_PAGES_PER_POLL = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isItemChange(value: unknown): value is ItemChange {
  if (!isRecord(value)) {
    return false;
  }

  return (
    Number.isSafeInteger(value.version) &&
    typeof value.collection === "string" &&
    value.collection.trim().length > 0 &&
    (value.change === "added" || value.change === "changed") &&
    typeof value.configName === "string" &&
    value.configName.trim().length > 0 &&
    typeof value.displayName === "string" &&
    isNullableString(value.category) &&
    isNullableString(value.rarity) &&
    typeof value.data === "string" &&
    isNullableString(value.icon) &&
    isNullableString(value.publishedAt) &&
    isNullableString(value.importedAt)
  );
}

function validatePage(
  value: unknown,
  requestedSince: number,
  requestedPage: number,
  requestedPageSize: number,
): ItemChangesPage {
  if (!isRecord(value)) {
    throw new Error("Item changes API returned a non-object page.");
  }

  if (
    !isRecord(value.since) ||
    value.since.version !== requestedSince ||
    !Number.isSafeInteger(value.total) ||
    (value.total as number) < 0 ||
    value.page !== requestedPage ||
    value.pageSize !== requestedPageSize ||
    typeof value.hasMore !== "boolean" ||
    !Array.isArray(value.changes)
  ) {
    throw new Error("Item changes API returned an invalid pagination structure.");
  }

  if (
    value.latestVersion !== null &&
    (!Number.isSafeInteger(value.latestVersion) ||
      (value.latestVersion as number) < 0)
  ) {
    throw new Error("Item changes API returned an invalid latestVersion.");
  }

  if (value.changes.length > requestedPageSize) {
    throw new Error("Item changes API returned more rows than pageSize.");
  }

  if (!value.changes.every(isItemChange)) {
    throw new Error("Item changes API returned an invalid change record.");
  }

  for (const change of value.changes) {
    if (change.version <= requestedSince) {
      throw new Error("Item changes API returned a row at or before since.");
    }
  }

  if (value.latestVersion === null && value.changes.length > 0) {
    throw new Error("Item changes API returned rows without a latestVersion.");
  }

  if (value.hasMore && value.changes.length === 0) {
    throw new Error("Item changes API reported another page but returned no rows.");
  }

  return value as unknown as ItemChangesPage;
}

export class GameUpdateMonitor {
  private readonly pageSize: number;

  constructor(
    private readonly api: ItemChangesApi,
    private readonly store: GameUpdateStore,
    options: GameUpdateMonitorOptions = {},
  ) {
    this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;

    if (
      !Number.isInteger(this.pageSize) ||
      this.pageSize < 1 ||
      this.pageSize > MAX_PAGE_SIZE
    ) {
      throw new RangeError(`pageSize must be between 1 and ${MAX_PAGE_SIZE}.`);
    }
  }

  /**
   * Fetch the complete catch-up feed before writing anything to storage.
   *
   * If any page fails validation or the request rejects, no rows or cursor are
   * committed. A later poll can safely retry from the last saved version.
   */
  async poll(): Promise<GameUpdatePollResult> {
    const previousVersion = this.store.getLastSeenVersion();
    const sinceVersion = previousVersion ?? 0;
    const allChanges: ItemChange[] = [];

    let latestVersion: number | null = null;
    let previousTotal = 0;
    let finalTotal = 0;
    let pageNumber = 1;

    while (true) {
      if (pageNumber > MAX_PAGES_PER_POLL) {
        throw new Error("Item changes pagination exceeded the safety page limit.");
      }

      const rawPage: unknown = await this.api.getItemChanges(
        sinceVersion,
        pageNumber,
        this.pageSize,
      );

      const page = validatePage(
        rawPage,
        sinceVersion,
        pageNumber,
        this.pageSize,
      );

      if (page.total < previousTotal) {
        throw new Error("Item changes total decreased during pagination.");
      }

      if (page.latestVersion !== null) {
        if (
          latestVersion !== null &&
          page.latestVersion < latestVersion
        ) {
          throw new Error("latestVersion decreased during pagination.");
        }

        latestVersion = page.latestVersion;
      }

      previousTotal = page.total;
      finalTotal = page.total;
      allChanges.push(...page.changes);

      if (allChanges.length > finalTotal) {
        throw new Error("Item changes pagination returned more rows than total.");
      }

      if (!page.hasMore) {
        break;
      }

      pageNumber += 1;
    }

    if (allChanges.length !== finalTotal) {
      throw new Error(
        `Item changes pagination was incomplete (fetched ${allChanges.length} of ${finalTotal} rows).`,
      );
    }

    if (
      latestVersion !== null &&
      allChanges.some((change) => change.version > latestVersion!)
    ) {
      throw new Error("A change row is newer than the feed latestVersion.");
    }

    const changesInserted = this.store.commitPoll(
      previousVersion,
      latestVersion,
      allChanges,
    );

    return {
      sinceVersion,
      latestVersion,
      pagesFetched: pageNumber,
      changesFetched: allChanges.length,
      changesInserted,
    };
  }
}
