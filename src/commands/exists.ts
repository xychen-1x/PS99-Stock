import {
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BigGamesApiClient, ItemMetric } from "../lib/big-games-api.js";
import {
  buildItemAutocompleteChoices,
  getItemMetricBySelection,
  parseItemMetrics,
} from "../services/item-metric-search.js";
import { buildItemMetricEmbed } from "../services/item-metric-embed.js";
import { resolveMetricThumbnailUrl } from "../services/item-thumbnail.js";

export const existsCommandData = new SlashCommandBuilder()
  .setName("exists")
  .setDescription("Look up how many copies of a pet or item exist in-game.")
  .addStringOption((option) =>
    option
      .setName("item")
      .setDescription("Search for a pet or item.")
      .setRequired(true)
      .setAutocomplete(true),
  );

const EXISTS_DATA_CACHE_TTL_MS = 60 * 1_000;

let cachedExistsMetrics: ItemMetric[] | undefined;
let cachedExistsMetricsExpiresAt = 0;
let existsMetricsLoad: Promise<ItemMetric[]> | undefined;

async function loadExistsMetrics(api: BigGamesApiClient): Promise<ItemMetric[]> {
  if (cachedExistsMetrics && Date.now() < cachedExistsMetricsExpiresAt) {
    return cachedExistsMetrics;
  }

  if (!existsMetricsLoad) {
    existsMetricsLoad = api
      .getExists()
      .then((response) => parseItemMetrics(response, "Exists"))
      .then((metrics) => {
        cachedExistsMetrics = metrics;
        cachedExistsMetricsExpiresAt = Date.now() + EXISTS_DATA_CACHE_TTL_MS;
        return metrics;
      })
      .finally(() => {
        existsMetricsLoad = undefined;
      });
  }

  return existsMetricsLoad;
}

/** Warm the API client's Exists cache before members use autocomplete. */
export async function preloadExistsMetrics(
  api: BigGamesApiClient,
): Promise<number> {
  const metrics = await loadExistsMetrics(api);
  return metrics.length;
}

export async function handleExistsAutocomplete(
  interaction: AutocompleteInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    if (
      !cachedExistsMetrics ||
      Date.now() >= cachedExistsMetricsExpiresAt
    ) {
      void loadExistsMetrics(api).catch((error: unknown) => {
        console.error("[Exists] Could not preload autocomplete data:", error);
      });
      await interaction.respond([]);
      return;
    }

    const query = interaction.options.getFocused();
    await interaction.respond(
      buildItemAutocompleteChoices(cachedExistsMetrics, String(query)),
    );
  } catch (error) {
    console.error("[Exists] Autocomplete failed:", error);

    try {
      await interaction.respond([]);
    } catch {
      // The autocomplete interaction may already have expired.
    }
  }
}

export async function executeExistsCommand(
  interaction: ChatInputCommandInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    await interaction.deferReply();

    const metrics = await loadExistsMetrics(api);

    if (metrics.length === 0) {
      await interaction.editReply(
        "The BIG Games API currently returned no Exists entries.",
      );
      return;
    }

    const selection = interaction.options.getString("item", true);
    const metric = getItemMetricBySelection(metrics, selection);

    if (!metric) {
      await interaction.editReply(
        "I couldn't resolve that item selection. Please run /exists again and choose an item from the autocomplete suggestions.",
      );
      return;
    }

    const thumbnailUrl = await resolveMetricThumbnailUrl(api, metric);
    const embed = buildItemMetricEmbed(metric, "Exists", thumbnailUrl);

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error("[Exists] Command execution failed:", error);

    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(
          "Exists data is temporarily unavailable. Please try again shortly.",
        );
      } else {
        await interaction.reply({
          content: "Exists data is temporarily unavailable. Please try again shortly.",
          ephemeral: true,
        });
      }
    } catch (responseError) {
      console.error(
        "[Exists] Could not send the command error response:",
        responseError,
      );
    }
  }
}
