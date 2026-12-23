import type { BigGamesApiClient, CollectionEntry, ItemMetric } from "../lib/big-games-api.js";
import { getCatalogThumbnailUrl, parseCollectionEntries, parseCollectionNames } from "./item-catalog-search.js";

const COLLECTION_INDEX_TTL_MS = 15 * 60 * 1_000;
const THUMBNAIL_CACHE_TTL_MS = 15 * 60 * 1_000;

const CATEGORY_COLLECTION_ALIASES: Record<string, string> = {
  pet: "Pets",
  egg: "Eggs",
  potion: "Potions",
  enchant: "Enchants",
  fruit: "Fruits",
  xppotion: "XPPotions",
  miscitem: "MiscItems",
  carditem: "CardItems",
  fishingrod: "FishingRods",
  hoverboard: "Hoverboards",
  wateringcan: "WateringCans",
  sprinkler: "Sprinklers",
  seed: "Seeds",
  charm: "Charms",
  shovel: "Shovels",
  box: "Boxes",
  ultimate: "Ultimates",
  upgrade: "Upgrades",
};

interface TimedValue<T> {
  value: T;
  expiresAt: number;
}

let cachedCollections: TimedValue<string[]> | undefined;
let collectionsLoad: Promise<string[]> | undefined;

const thumbnailCache = new Map<string, TimedValue<string | undefined>>();
const thumbnailLoads = new Map<string, Promise<string | undefined>>();

function normalize(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

/**
 * Resolve an API metric category to an existing collection name.
 * Only an exact collection name or a small explicit alias is accepted.
 */
export function resolveMetricCollection(
  category: string,
  collections: readonly string[],
): string | undefined {
  const byNormalizedName = new Map(
    collections.map((collection) => [normalize(collection), collection]),
  );
  const explicitAlias = CATEGORY_COLLECTION_ALIASES[normalize(category)];
  if (explicitAlias) {
    const match = byNormalizedName.get(normalize(explicitAlias));
    if (match) return match;
  }

  return byNormalizedName.get(normalize(category));
}

async function loadCollections(api: BigGamesApiClient): Promise<string[]> {
  if (cachedCollections && cachedCollections.expiresAt > Date.now()) {
    return cachedCollections.value;
  }

  if (!collectionsLoad) {
    collectionsLoad = api
      .getCollections()
      .then(parseCollectionNames)
      .then((collections) => {
        cachedCollections = {
          value: collections,
          expiresAt: Date.now() + COLLECTION_INDEX_TTL_MS,
        };
        return collections;
      })
      .finally(() => {
        collectionsLoad = undefined;
      });
  }

  return collectionsLoad;
}

function isValidAssetId(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^(?:rbxassetid:\/\/)?\d+$/.test(value.trim())
  );
}

function getThumbnailFromEntry(entry: CollectionEntry): string | undefined {
  const thumbnail = entry.configData?.thumbnail;
  if (!isValidAssetId(thumbnail)) return undefined;
  return getCatalogThumbnailUrl(entry);
}

/**
 * Enrich a RAP/Exists metric with a catalog thumbnail where the matching
 * collection and item are explicitly resolvable. Thumbnail failures never
 * prevent the metric lookup itself from succeeding.
 */
export async function resolveMetricThumbnailUrl(
  api: BigGamesApiClient,
  metric: ItemMetric,
): Promise<string | undefined> {
  const itemId = metric.configData.id;
  if (typeof itemId !== "string" || !itemId.trim()) return undefined;

  const cacheKey = `${metric.category.toLowerCase()}\u0000${itemId.toLowerCase()}`;
  const cached = thumbnailCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const pending = thumbnailLoads.get(cacheKey);
  if (pending) return pending;

  const request = (async (): Promise<string | undefined> => {
    const collections = await loadCollections(api);
    const collection = resolveMetricCollection(metric.category, collections);
    if (!collection) return undefined;

    const rawEntries: unknown = await api.getCollection(collection, {
      configName: itemId,
    });
    const entries = parseCollectionEntries(rawEntries);
    const entry = entries.find((candidate) => candidate.configName === itemId);
    return entry ? getThumbnailFromEntry(entry) : undefined;
  })()
    .catch((error: unknown) => {
      console.warn(
        `[Thumbnail] Could not resolve artwork for ${metric.category}/${itemId}:`,
        error instanceof Error ? error.message : error,
      );
      return undefined;
    })
    .then((thumbnail) => {
      thumbnailCache.set(cacheKey, {
        value: thumbnail,
        expiresAt: Date.now() + THUMBNAIL_CACHE_TTL_MS,
      });
      return thumbnail;
    })
    .finally(() => {
      thumbnailLoads.delete(cacheKey);
    });

  thumbnailLoads.set(cacheKey, request);
  return request;
}

export function clearMetricThumbnailCacheForTests(): void {
  cachedCollections = undefined;
  collectionsLoad = undefined;
  thumbnailCache.clear();
  thumbnailLoads.clear();
}
