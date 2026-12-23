import {
  EmbedBuilder,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BigGamesApiClient, ItemMetric } from "../lib/big-games-api.js";
import {
  buildRapAutocompleteChoices,
  formatRapItemName,
  getRapMetricBySelection,
  parseRapMetrics,
} from "../services/rap-search.js";

export const rapCommandData = new SlashCommandBuilder()
  .setName("rap")
  .setDescription("Look up an item's Recent Average Price (RAP).")
  .addStringOption((option) =>
    option
      .setName("item")
      .setDescription("Search for a pet or item.")
      .setRequired(true)
      .setAutocomplete(true),
  );

const RAP_DATA_CACHE_TTL_MS = 4 * 60 * 60 * 1_000;

let cachedRapMetrics: ItemMetric[] | undefined;
let cachedRapMetricsExpiresAt = 0;
let rapMetricsLoad: Promise<ItemMetric[]> | undefined;

async function loadRapMetrics(api: BigGamesApiClient): Promise<ItemMetric[]> {
  if (cachedRapMetrics && Date.now() < cachedRapMetricsExpiresAt) {
    return cachedRapMetrics;
  }

  if (!rapMetricsLoad) {
    rapMetricsLoad = api
      .getRap()
      .then((response) => parseRapMetrics(response))
      .then((metrics) => {
        cachedRapMetrics = metrics;
        cachedRapMetricsExpiresAt = Date.now() + RAP_DATA_CACHE_TTL_MS;
        return metrics;
      })
      .finally(() => {
        rapMetricsLoad = undefined;
      });
  }

  return rapMetricsLoad;
}

/**
 * Warm the API client's four-hour RAP cache so Discord autocomplete can
 * respond immediately rather than waiting for the initial network request.
 */
export async function preloadRapMetrics(api: BigGamesApiClient): Promise<number> {
  const metrics = await loadRapMetrics(api);
  return metrics.length;
}

export async function handleRapAutocomplete(
  interaction: AutocompleteInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    // Discord autocomplete has a short response deadline. Never wait for the
    // first API fetch here; startup preloading normally populates this cache.
    if (!cachedRapMetrics || Date.now() >= cachedRapMetricsExpiresAt) {
      void loadRapMetrics(api).catch((error: unknown) => {
        console.error("[RAP] Could not preload autocomplete data:", error);
      });
      await interaction.respond([]);
      return;
    }

    const query = interaction.options.getFocused();
    await interaction.respond(
      buildRapAutocompleteChoices(cachedRapMetrics, String(query)),
    );
  } catch (error) {
    console.error("[RAP] Autocomplete failed:", error);

    try {
      await interaction.respond([]);
    } catch {
      // The autocomplete interaction may already have expired.
    }
  }
}

export async function executeRapCommand(
  interaction: ChatInputCommandInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    await interaction.deferReply();

    const metrics = await loadRapMetrics(api);

    if (metrics.length === 0) {
      await interaction.editReply("The BIG Games API currently returned no RAP entries.");
      return;
    }

    const selection = interaction.options.getString("item", true);
    const metric = getRapMetricBySelection(metrics, selection);

    if (!metric) {
      await interaction.editReply(
        "I couldn't resolve that item selection. Please run /rap again and choose an item from the autocomplete suggestions.",
      );
      return;
    }

    const rapValue = new Intl.NumberFormat("en-US", {
      maximumFractionDigits: 0,
    }).format(metric.value);

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(formatRapItemName(metric))
      .setDescription(
        "Recent Average Price (RAP) reported by the BIG Games PS99 Public API.",
      )
      .addFields(
        {
          name: "RAP",
          value: `${rapValue} diamonds`,
          inline: true,
        },
        {
          name: "Category",
          value: metric.category,
          inline: true,
        },
      )
      .setFooter({
        text: "Source: BIG Games PS99 Public API · RAP data may be cached for up to 4 hours.",
      });

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error("[RAP] Command execution failed:", error);

    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(
          "RAP data is temporarily unavailable. Please try again shortly.",
        );
      } else {
        await interaction.reply({
          content: "RAP data is temporarily unavailable. Please try again shortly.",
          ephemeral: true,
        });
      }
    } catch (responseError) {
      console.error("[RAP] Could not send the command error response:", responseError);
    }
  }
}
