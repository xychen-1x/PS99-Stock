import { createHash } from "node:crypto";
import type { ItemMetric } from "../lib/big-games-api.js";

export interface ItemAutocompleteChoice {
  name: string;
  value: string;
}

export type ItemMetricSource = "RAP" | "Exists";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isItemMetric(value: unknown): value is ItemMetric {
  if (!isRecord(value) || !isRecord(value.configData)) {
    return false;
  }

  return (
    typeof value.category === "string" &&
    value.category.trim().length > 0 &&
    typeof value.configData.id === "string" &&
    value.configData.id.trim().length > 0 &&
    typeof value.value === "number" &&
    Number.isFinite(value.value) &&
    value.value >= 0
  );
}

/** Validate the shared { category, configData: { id }, value } API shape. */
export function parseItemMetrics(
  value: unknown,
  source: ItemMetricSource,
): ItemMetric[] {
  if (!Array.isArray(value)) {
    throw new Error(`BIG Games ${source} endpoint returned a non-array response.`);
  }

  const invalidIndex = value.findIndex((entry) => !isItemMetric(entry));

  if (invalidIndex !== -1) {
    throw new Error(
      `BIG Games ${source} endpoint returned an invalid record at index ${invalidIndex}.`,
    );
  }

  return value as ItemMetric[];
}

export function getItemVariantLabels(
  configData: Record<string, unknown>,
): string[] {
  const labels: string[] = [];

  if (configData.pt === 1) {
    labels.push("Golden");
  } else if (configData.pt === 2) {
    labels.push("Rainbow");
  } else if (typeof configData.pt === "number") {
    labels.push(`pt ${configData.pt}`);
  }

  if (configData.sh === true) {
    labels.push("Shiny");
  }

  if (typeof configData.tn === "number" && Number.isFinite(configData.tn)) {
    labels.push(`Tier ${configData.tn}`);
  }

  return labels;
}

export function formatItemMetricName(metric: ItemMetric): string {
  const id = String(metric.configData.id);
  const variants = getItemVariantLabels(metric.configData);

  return variants.length > 0
    ? `${id} (${variants.join(", ")})`
    : id;
}

/** Use a recognizable icon in autocomplete without changing the API category. */
export function getItemCategoryEmoji(category: string): string {
  const normalized = category.toLowerCase();

  if (normalized.includes("pet")) return "🐾";
  if (normalized.includes("egg")) return "🥚";
  if (normalized.includes("potion")) return "🧪";
  if (normalized.includes("enchant")) return "✨";
  if (normalized.includes("fruit")) return "🍎";
  if (normalized.includes("gift")) return "🎁";
  if (normalized.includes("hoverboard")) return "🛹";
  if (normalized.includes("toy")) return "🧸";
  if (normalized.includes("seed")) return "🌱";

  return "📦";
}

/** Produce a stable key so changed API row order cannot select another item. */
export function getItemMetricSelectionKey(metric: ItemMetric): string {
  const stableSerialize = (value: unknown): string => {
    if (Array.isArray(value)) {
      return `[${value.map((entry) => stableSerialize(entry)).join(",")}]`;
    }

    if (isRecord(value)) {
      const entries = Object.keys(value)
        .sort()
        .map(
          (key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`,
        );
      return `{${entries.join(",")}}`;
    }

    return JSON.stringify(value) ?? "null";
  };

  const identity = `${metric.category}\u0000${stableSerialize(metric.configData)}`;
  return createHash("sha256").update(identity).digest("hex");
}

function truncateChoiceName(value: string): string {
  // Discord autocomplete choice names are limited to 100 characters.
  return value.length > 100 ? `${value.slice(0, 97)}...` : value;
}

/** Return at most 25 matching entries, as required by Discord autocomplete. */
export function buildItemAutocompleteChoices(
  metrics: readonly ItemMetric[],
  query: string,
): ItemAutocompleteChoice[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [];
  }

  return metrics
    .map((metric) => {
      const itemName = formatItemMetricName(metric);
      const normalizedItemName = itemName.toLowerCase();

      return {
        metric,
        itemName,
        searchText: `${itemName} ${metric.category}`.toLowerCase(),
        exactMatch: normalizedItemName === normalizedQuery,
        prefixMatch: normalizedItemName.startsWith(normalizedQuery),
      };
    })
    .filter((entry) => entry.searchText.includes(normalizedQuery))
    .sort((left, right) => {
      if (left.exactMatch !== right.exactMatch) {
        return left.exactMatch ? -1 : 1;
      }

      if (left.prefixMatch !== right.prefixMatch) {
        return left.prefixMatch ? -1 : 1;
      }

      return left.itemName.localeCompare(right.itemName);
    })
    .slice(0, 25)
    .map((entry) => ({
      name: truncateChoiceName(
        `${getItemCategoryEmoji(entry.metric.category)} ${entry.itemName} · ${entry.metric.category}`,
      ),
      value: getItemMetricSelectionKey(entry.metric),
    }));
}

export function getItemMetricBySelection(
  metrics: readonly ItemMetric[],
  selection: string,
): ItemMetric | undefined {
  if (!/^[a-f0-9]{64}$/.test(selection)) {
    return undefined;
  }

  return metrics.find(
    (metric) => getItemMetricSelectionKey(metric) === selection,
  );
}
