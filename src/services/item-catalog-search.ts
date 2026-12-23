import { createHash } from "node:crypto";
import type { CollectionEntry } from "../lib/big-games-api.js";
import { getItemCategoryEmoji } from "./item-metric-search.js";

export interface CatalogChoice {
  name: string;
  value: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCollectionNames(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((entry) => typeof entry === "string" && entry.trim().length > 0)
  ) {
    throw new Error("BIG Games collections endpoint returned an invalid list.");
  }

  return [...new Set(value as string[])].sort((a, b) => a.localeCompare(b));
}

export function parseCollectionEntries(value: unknown): CollectionEntry[] {
  if (!Array.isArray(value)) {
    throw new Error("BIG Games collection endpoint returned a non-array response.");
  }

  const invalidIndex = value.findIndex(
    (entry) =>
      !isRecord(entry) ||
      typeof entry.configName !== "string" ||
      entry.configName.trim().length === 0 ||
      (entry.configData !== undefined && !isRecord(entry.configData)),
  );

  if (invalidIndex !== -1) {
    throw new Error(
      `BIG Games collection endpoint returned an invalid record at index ${invalidIndex}.`,
    );
  }

  return value as CollectionEntry[];
}

export function getCatalogItemName(entry: CollectionEntry): string {
  const configuredName = entry.configData?.name;
  return typeof configuredName === "string" && configuredName.trim()
    ? configuredName.trim()
    : entry.configName;
}

export function getCatalogItemSelectionKey(
  collection: string,
  entry: CollectionEntry,
): string {
  return createHash("sha256")
    .update(`${collection}\u0000${entry.configName}`)
    .digest("hex");
}

export function getCatalogItemBySelection(
  collection: string,
  entries: readonly CollectionEntry[],
  selection: string,
): CollectionEntry | undefined {
  if (!/^[a-f0-9]{64}$/.test(selection)) return undefined;

  return entries.find(
    (entry) => getCatalogItemSelectionKey(collection, entry) === selection,
  );
}

function truncate(value: string): string {
  return value.length > 100 ? `${value.slice(0, 97)}...` : value;
}

export function buildCollectionChoices(
  collections: readonly string[],
  query: string,
): CatalogChoice[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  return collections
    .filter((name) => name.toLowerCase().includes(normalized))
    .slice(0, 25)
    .map((name) => ({
      name: truncate(`${getItemCategoryEmoji(name)} ${name}`),
      value: name,
    }));
}

export function buildCatalogItemChoices(
  collection: string,
  entries: readonly CollectionEntry[],
  query: string,
): CatalogChoice[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  return entries
    .map((entry) => ({
      entry,
      name: getCatalogItemName(entry),
      search: `${getCatalogItemName(entry)} ${entry.configName} ${entry.category ?? ""}`.toLowerCase(),
    }))
    .filter((item) => item.search.includes(normalized))
    .sort((a, b) => {
      const aExact = a.name.toLowerCase() === normalized;
      const bExact = b.name.toLowerCase() === normalized;
      if (aExact !== bExact) return aExact ? -1 : 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, 25)
    .map(({ entry, name }) => ({
      name: truncate(`${getItemCategoryEmoji(entry.category ?? collection)} ${name}`),
      value: getCatalogItemSelectionKey(collection, entry),
    }));
}

function toRobloxAssetId(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") {
    return undefined;
  }

  const match = /^(?:rbxassetid:\/\/)?(\d+)$/.exec(String(value).trim());
  return match?.[1];
}

/**
 * Use the documented catalog thumbnail field, preferring golden artwork only
 * when the caller knows the requested metric is the golden variant.
 */
export function getCatalogThumbnailUrl(
  entry: CollectionEntry,
  preferGolden = false,
): string | undefined {
  const configData = entry.configData;
  if (!configData) return undefined;

  const candidates = preferGolden
    ? [configData.goldenThumbnail, configData.thumbnail]
    : [configData.thumbnail, configData.goldenThumbnail];

  for (const candidate of candidates) {
    const assetId = toRobloxAssetId(candidate);
    if (assetId) {
      return `https://ps99.biggamesapi.io/image/${assetId}`;
    }
  }

  return undefined;
}

export function getCatalogDescription(entry: CollectionEntry): string | undefined {
  const candidates = [
    entry.configData?.indexDesc,
    entry.configData?.description,
    entry.configData?.desc,
  ];

  const description = candidates.find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );

  return description?.trim().slice(0, 900);
}

export function getCatalogCategory(entry: CollectionEntry): string {
  return typeof entry.category === "string" && entry.category.trim()
    ? entry.category
    : "Uncategorized";
}

export function getCatalogRarity(entry: CollectionEntry): string | undefined {
  const rarity = entry.configData?.rarity;
  return typeof rarity === "string" && rarity.trim() ? rarity : undefined;
}
