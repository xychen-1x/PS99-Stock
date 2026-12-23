import { createHash } from "node:crypto";
import type { ItemMetric } from "../lib/big-games-api.js";

export interface RapAutocompleteChoice {
  name: string;
  value: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRapMetric(value: unknown): value is ItemMetric {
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

/**
 * Validate the legacy /api/rap response before using it in Discord output.
 * The documented shape is { category, configData: { id }, value }.
 */
export function parseRapMetrics(value: unknown): ItemMetric[] {
  if (!Array.isArray(value)) {
    throw new Error("BIG Games RAP endpoint returned a non-array response.");
  }

  const invalidIndex = value.findIndex((entry) => !isRapMetric(entry));

  if (invalidIndex !== -1) {
    throw new Error(
      `BIG Games RAP endpoint returned an invalid record at index ${invalidIndex}.`,
    );
  }

  return value as ItemMetric[];
}

export function getRapVariantLabels(configData: Record<string, unknown>): string[] {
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

export function formatRapItemName(metric: ItemMetric): string {
  const id = String(metric.configData.id);
  const variants = getRapVariantLabels(metric.configData);

  return variants.length > 0
    ? `${id} (${variants.join(", ")})`
    : id;
}

/**
 * Produce a stable value for Discord autocomplete. Using an array index could
 * resolve to a different item if the provider changes its response ordering.
 */
function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableSerialize(entry)).join(",")}]`;
  }

  if (isRecord(value)) {
    const entries = Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableSerialize(value[key])}`,
      );
    return `{${entries.join(",")}}`;
  }

  return JSON.stringify(value) ?? "null";
}

export function getRapMetricSelectionKey(metric: ItemMetric): string {
  const identity = `${metric.category}\u0000${stableSerialize(metric.configData)}`;

  return createHash("sha256").update(identity).digest("hex");
}

function truncateChoiceName(value: string): string {
  // Discord autocomplete choice names are limited to 100 characters.
  return value.length > 100 ? `${value.slice(0, 97)}...` : value;
}

/**
 * Return at most 25 matching entries, as required by Discord autocomplete.
 * Each choice value is a stable hash of the category and item configuration.
 */
export function buildRapAutocompleteChoices(
  metrics: readonly ItemMetric[],
  query: string,
): RapAutocompleteChoice[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [];
  }

  return metrics
    .map((metric) => {
      const itemName = formatRapItemName(metric);
      const normalizedItemName = itemName.toLowerCase();
      const searchText = `${itemName} ${metric.category}`.toLowerCase();

      return {
        metric,
        itemName,
        searchText,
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
        `${entry.itemName} · ${entry.metric.category}`,
      ),
      value: getRapMetricSelectionKey(entry.metric),
    }));
}

export function getRapMetricBySelection(
  metrics: readonly ItemMetric[],
  selection: string,
): ItemMetric | undefined {
  if (!/^[a-f0-9]{64}$/.test(selection)) {
    return undefined;
  }

  return metrics.find(
    (metric) => getRapMetricSelectionKey(metric) === selection,
  );
}
