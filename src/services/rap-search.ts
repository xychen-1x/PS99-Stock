import {
  buildItemAutocompleteChoices,
  formatItemMetricName,
  getItemMetricBySelection,
  getItemMetricSelectionKey,
  getItemVariantLabels,
  parseItemMetrics,
  type ItemAutocompleteChoice,
} from "./item-metric-search.js";

export type RapAutocompleteChoice = ItemAutocompleteChoice;

// Keep the existing RAP exports stable while sharing implementation with /exists.
export const parseRapMetrics = (value: unknown) =>
  parseItemMetrics(value, "RAP");

export const getRapVariantLabels = getItemVariantLabels;
export const formatRapItemName = formatItemMetricName;
export const getRapMetricSelectionKey = getItemMetricSelectionKey;
export const buildRapAutocompleteChoices = buildItemAutocompleteChoices;
export const getRapMetricBySelection = getItemMetricBySelection;
