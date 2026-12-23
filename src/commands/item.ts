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
  getCatalogItemBySelection,
  getCatalogItemName,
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

const CATALOG_CACHE_TTL_MS = 5 * 60 * 1_000;
let cachedCollections: string[] | undefined;
let collectionsExpiresAt = 0;
let collectionsLoad: Promise<string[]> | undefined;

const collectionCache = new Map<
  string,
  { entries: CollectionEntry[]; expiresAt: number }
>();
const collectionLoads = new Map<string, Promise<CollectionEntry[]>>();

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
        collectionsExpiresAt = Date.now() + CATALOG_CACHE_TTL_MS;
        return collections;
      })
      .finally(() => {
        collectionsLoad = undefined;
      });
  }

  return collectionsLoad;
}

async function loadCollection(
  api: BigGamesApiClient,
  collection: string,
): Promise<CollectionEntry[]> {
  const cached = collectionCache.get(collection);
  if (cached && cached.expiresAt > Date.now()) return cached.entries;

  const pending = collectionLoads.get(collection);
  if (pending) return pending;

  const request = api
    .getCollection(collection)
    .then(parseCollectionEntries)
    .then((entries) => {
      collectionCache.set(collection, {
        entries,
        expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
      });
      return entries;
    })
    .finally(() => {
      collectionLoads.delete(collection);
    });

  collectionLoads.set(collection, request);
  return request;
}

export async function handleItemAutocomplete(
  interaction: AutocompleteInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    const focused = interaction.options.getFocused(true);

    if (focused.name === "collection") {
      const collections = await loadCollections(api);
      await interaction.respond(
        buildCollectionChoices(collections, String(focused.value)),
      );
      return;
    }

    if (focused.name === "name") {
      const collection = interaction.options.getString("collection");
      if (!collection) {
        await interaction.respond([]);
        return;
      }

      const collections = await loadCollections(api);
      if (!collections.includes(collection)) {
        await interaction.respond([]);
        return;
      }

      const entries = await loadCollection(api, collection);
      await interaction.respond(
        buildCatalogItemChoices(collection, entries, String(focused.value)),
      );
      return;
    }

    await interaction.respond([]);
  } catch (error) {
    console.error("[Item] Autocomplete failed:", error);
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
    const selection = interaction.options.getString("name", true);
    const collections = await loadCollections(api);

    if (!collections.includes(collection)) {
      await interaction.editReply("That catalog collection is no longer available. Please run /item again.");
      return;
    }

    const entries = await loadCollection(api, collection);
    const entry = getCatalogItemBySelection(collection, entries, selection);

    if (!entry) {
      await interaction.editReply("I couldn't resolve that item. Please run /item again and choose an item from autocomplete.");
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

    embed.setFooter({ text: "BIG Games PS99 game data · Catalog information, not live stock." });

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error("[Item] Command execution failed:", error);
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply("Catalog data is temporarily unavailable. Please try again shortly.");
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
