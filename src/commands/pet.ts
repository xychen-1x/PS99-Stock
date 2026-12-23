import {
  EmbedBuilder,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BigGamesApiClient, CollectionEntry, ItemMetric } from "../lib/big-games-api.js";
import { getRapMetrics } from "./rap.js";
import {
  buildCatalogItemChoices,
  getCatalogCategory,
  getCatalogDescription,
  getCatalogItemBySelection,
  getCatalogItemName,
  getCatalogRarity,
  getCatalogThumbnailUrl,
  parseCollectionEntries,
} from "../services/item-catalog-search.js";
import {
  formatItemMetricName,
  getItemVariantLabels,
  parseItemMetrics,
} from "../services/item-metric-search.js";

export const petCommandData = new SlashCommandBuilder()
  .setName("pet")
  .setDescription("Look up a PS99 pet, its variants, RAP, and Exists data.")
  .addStringOption((option) =>
    option
      .setName("name")
      .setDescription("Search for a pet in the PS99 catalog.")
      .setRequired(true)
      .setAutocomplete(true),
  );

const PET_CACHE_TTL_MS = 5 * 60 * 1_000;
let cachedPets: CollectionEntry[] | undefined;
let cachedPetsExpiresAt = 0;
let petsLoad: Promise<CollectionEntry[]> | undefined;

async function loadPets(api: BigGamesApiClient): Promise<CollectionEntry[]> {
  if (cachedPets && Date.now() < cachedPetsExpiresAt) return cachedPets;
  if (!petsLoad) {
    petsLoad = api
      .getCollection("Pets")
      .then(parseCollectionEntries)
      .then((entries) => {
        cachedPets = entries;
        cachedPetsExpiresAt = Date.now() + PET_CACHE_TTL_MS;
        return entries;
      })
      .finally(() => {
        petsLoad = undefined;
      });
  }
  return petsLoad;
}

export async function preloadPets(api: BigGamesApiClient): Promise<number> {
  return (await loadPets(api)).length;
}

export async function handlePetAutocomplete(
  interaction: AutocompleteInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    const pets = cachedPets && Date.now() < cachedPetsExpiresAt
      ? cachedPets
      : undefined;

    if (!pets) {
      void loadPets(api).catch((error: unknown) => {
        console.error("[Pet] Could not preload the pet catalog:", error);
      });
      await interaction.respond([]);
      return;
    }

    await interaction.respond(
      buildCatalogItemChoices("Pets", pets, String(interaction.options.getFocused())),
    );
  } catch (error) {
    console.error("[Pet] Autocomplete failed:", error);
    try {
      await interaction.respond([]);
    } catch {
      // The autocomplete interaction may already have expired.
    }
  }
}

function sameVariant(left: ItemMetric, right: ItemMetric): boolean {
  return (
    getItemVariantLabels(left.configData).join("|") ===
    getItemVariantLabels(right.configData).join("|")
  );
}

function findMetrics(
  metrics: readonly ItemMetric[],
  itemId: string,
): ItemMetric[] {
  return metrics
    .filter((metric) =>
      metric.category.toLowerCase().includes("pet") &&
      typeof metric.configData.id === "string" &&
      metric.configData.id.toLowerCase() === itemId.toLowerCase(),
    )
    .sort((left, right) => {
      const leftBase = getItemVariantLabels(left.configData).length === 0;
      const rightBase = getItemVariantLabels(right.configData).length === 0;
      if (leftBase !== rightBase) return leftBase ? -1 : 1;
      return right.value - left.value;
    });
}

function formatMetricValue(value: number, suffix: string): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value) + suffix;
}

export async function executePetCommand(
  interaction: ChatInputCommandInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    await interaction.deferReply();

    const pets = await loadPets(api);
    const selection = interaction.options.getString("name", true);
    const pet = getCatalogItemBySelection("Pets", pets, selection);

    if (!pet) {
      await interaction.editReply(
        "I couldn't resolve that pet selection. Run /pet again and choose a pet from autocomplete.",
      );
      return;
    }

    const itemId = pet.configName;
    const [rapMetrics, existsResponse] = await Promise.all([
      getRapMetrics(api),
      api.getExists(),
    ]);
    const existsMetrics = parseItemMetrics(existsResponse, "Exists");
    const rapMatches = findMetrics(rapMetrics, itemId);
    const existsMatches = findMetrics(existsMetrics, itemId);

    const category = getCatalogCategory(pet);
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("🐾 " + getCatalogItemName(pet))
      .addFields(
        { name: "Category", value: category, inline: true },
        { name: "Collection", value: "Pets", inline: true },
      );

    const rarity = getCatalogRarity(pet);
    if (rarity) embed.addFields({ name: "Rarity", value: rarity, inline: true });

    const description = getCatalogDescription(pet);
    if (description) embed.setDescription(description);

    const thumbnail = getCatalogThumbnailUrl(pet);
    if (thumbnail) embed.setThumbnail(thumbnail);

    const variantRows = (rapMatches.length > 0 ? rapMatches : existsMatches).slice(0, 6);
    const rapLines = rapMatches.slice(0, 6).map((metric) =>
      formatItemMetricName(metric) + ": " + formatMetricValue(metric.value, " diamonds"),
    );
    const existsLines = variantRows.map((metric) => {
      const existsMetric = existsMatches.find((candidate) => sameVariant(candidate, metric));
      return formatItemMetricName(metric) + ": " +
        (existsMetric
          ? formatMetricValue(existsMetric.value, " copies")
          : "Not available");
    });

    const preferredMetric = rapMatches.find((metric) => metric.configData.pt === 1) ?? rapMatches[0];
    const thumbnail =
      getCatalogThumbnailUrl(pet, preferredMetric?.configData.pt === 1) ??
      getCatalogThumbnailUrl(pet);
    if (thumbnail) embed.setThumbnail(thumbnail);

    embed.addFields(
      {
        name: "💎 RAP",
        value: rapLines.length > 0 ? rapLines.join("\n").slice(0, 1_024) : "No RAP data available.",
        inline: false,
      },
      {
        name: "📊 Exists",
        value: existsLines.length > 0 ? existsLines.join("\n").slice(0, 1_024) : "No Exists data available.",
        inline: false,
      },
    );

    embed.setFooter({
      text: "BIG Games PS99 · RAP may be cached for up to 4 hours.",
    });

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error("[Pet] Command execution failed:", error);
    const message = "Pet data is temporarily unavailable. Please try again shortly.";
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(message);
      } else {
        await interaction.reply({ content: message, ephemeral: true });
      }
    } catch (responseError) {
      console.error("[Pet] Could not send the command error response:", responseError);
    }
  }
}
