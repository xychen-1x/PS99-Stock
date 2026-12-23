import {
  EmbedBuilder,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BigGamesApiClient, CollectionEntry } from "../lib/big-games-api.js";
import {
  buildCatalogItemChoices,
  buildCollectionChoices,
  getCatalogCategory,
  getCatalogDescription,
  getCatalogItemName,
  getCatalogItemBySelection,
  getCatalogRarity,
  getCatalogThumbnailUrl,
  parseCollectionEntries,
  parseCollectionNames,
} from "../services/item-catalog-search.js";
import { getItemCategoryEmoji } from "../services/item-metric-search.js";

export const itemCommandData = new SlashCommandBuilder()
  .setName("item")
  .setDescription("Look up an item in the PS99 game catalog.")
  .addStringOption((option) =>
    option
      .setName("collection")
      .setDescription("Choose the item category or collection.")
      .setRequired(true)
      .setAutocomplete(true),
  )
  .addStringOption((option) =>
    option
      .setName("name")
      .setDescription("Search for an item in the selected collection.")
      .setRequired(true)
      .setAutocomplete(true),
  );

const COLLECTIONS_CACHE_TTL_MS = 5 * 60 * 1_000;
const COLLECTION_ENTRIES_CACHE_TTL_MS = 5 * 60 * 1_000;
let cachedCollections: string[] | undefined;
let collectionsExpiresAt = 0;
let collectionsLoad: Promise<string[]> | undefined;
const collectionEntriesCache = new Map<string, { entries: CollectionEntry[]; expiresAt: number }>();
const collectionEntriesLoads = new Map<string, Promise<CollectionEntry[]>>();

async function loadCollections(api: BigGamesApiClient): Promise<string[]> {
  if (cachedCollections && Date.now() < collectionsExpiresAt) {
    return cachedCollections;
  }

  if (!collectionsLoad) {
    collectionsLoad = api
      .getCollections()
      .then(parseCollectionNames)
      .then((collections) => {
        cachedCollections = collections;
        collectionsExpiresAt = Date.now() + COLLECTIONS_CACHE_TTL_MS;
        return collections;
      })
      .finally(() => {
        collectionsLoad = undefined;
      });
  }

  return collectionsLoad;
}

/** Preload the small collection index so Discord autocomplete responds quickly. */
export async function preloadItemCollections(
  api: BigGamesApiClient,
): Promise<number> {
  return (await loadCollections(api)).length;
}

async function loadCollectionEntries(
  api: BigGamesApiClient,
  collection: string,
): Promise<CollectionEntry[]> {
  const cached = collectionEntriesCache.get(collection);
  if (cached && cached.expiresAt > Date.now()) return cached.entries;
  const pending = collectionEntriesLoads.get(collection);
  if (pending) return pending;
  const request = api
    .getCollection(collection)
    .then(parseCollectionEntries)
    .then((entries) => {
      collectionEntriesCache.set(collection, {
        entries,
        expiresAt: Date.now() + COLLECTION_ENTRIES_CACHE_TTL_MS,
      });
      return entries;
    })
    .finally(() => collectionEntriesLoads.delete(collection));
  collectionEntriesLoads.set(collection, request);
  return request;
}

export async function handleItemAutocomplete(
  interaction: AutocompleteInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    const focused = interaction.options.getFocused(true);

    if (focused.name === "name") {
      const collection = interaction.options.getString("collection");
      if (!collection) {
        await interaction.respond([]);
        return;
      }
      const cached = collectionEntriesCache.get(collection);
      if (!cached || cached.expiresAt <= Date.now()) {
        void loadCollectionEntries(api, collection).catch((error: unknown) => {
          console.error("[Item] Catalog autocomplete preload failed:", error);
        });
        await interaction.respond([]);
        return;
      }
      await interaction.respond(
        buildCatalogItemChoices(collection, cached.entries, String(focused.value)),
      );
      return;
    }

    if (focused.name !== "collection") {
      await interaction.respond([]);
      return;
    }

    if (!cachedCollections || Date.now() >= collectionsExpiresAt) {
      void loadCollections(api).catch((error: unknown) => {
        console.error("[Item] Could not preload collection index:", error);
      });
      await interaction.respond([]);
      return;
    }

    await interaction.respond(
      buildCollectionChoices(cachedCollections, String(focused.value)),
    );
  } catch (error) {
    console.error("[Item] Collection autocomplete failed:", error);
    try {
      await interaction.respond([]);
    } catch {
      // The autocomplete interaction may already have expired.
    }
  }
}

export async function executeItemCommand(
  interaction: ChatInputCommandInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    await interaction.deferReply();

    const collection = interaction.options.getString("collection", true);
    const itemSelection = interaction.options.getString("name", true).trim();

    if (!itemSelection || itemSelection.length > 120) {
      await interaction.editReply("Enter an item name between 1 and 120 characters.");
      return;
    }

    const collections = await loadCollections(api);
    if (!collections.includes(collection)) {
      await interaction.editReply("That catalog collection is no longer available. Please run /item again.");
      return;
    }

    const entries = await loadCollectionEntries(api, collection);
    const entry = getCatalogItemBySelection(collection, entries, itemSelection);

    if (!entry) {
      await interaction.editReply(
        `That item selection is no longer available in the ${collection} collection. Please run /item again and choose an item from autocomplete.`,
      );
      return;
    }

    const category = getCatalogCategory(entry);
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`${getItemCategoryEmoji(category)} ${getCatalogItemName(entry)}`)
      .addFields(
        { name: "Collection", value: collection, inline: true },
        { name: "Category", value: category, inline: true },
      );

    const rarity = getCatalogRarity(entry);
    if (rarity) {
      embed.addFields({ name: "Rarity", value: rarity, inline: true });
    }

    const description = getCatalogDescription(entry);
    if (description) embed.setDescription(description);

    const thumbnail = getCatalogThumbnailUrl(entry);
    if (thumbnail) embed.setThumbnail(thumbnail);

    embed.setFooter({
      text: "BIG Games PS99 game data · Catalog information, not live stock.",
    });

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error("[Item] Command execution failed:", error);
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(
          "Catalog data is temporarily unavailable. Please try again shortly.",
        );
      } else {
        await interaction.reply({
          content: "Catalog data is temporarily unavailable. Please try again shortly.",
          ephemeral: true,
        });
      }
    } catch (responseError) {
      console.error("[Item] Could not send the command error response:", responseError);
    }
  }
}
