import {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BigGamesApiClient } from "../lib/big-games-api.js";
import {
  formatRapItemName,
  getRapMetricBySelection,
  buildRapAutocompleteChoices,
} from "../services/rap-search.js";
import {
  getCachedRapMetrics,
  getRapMetrics,
  preloadRapMetrics,
} from "./rap.js";
import {
  MAX_TRACKED_ITEMS_PER_MEMBER,
  type TrackedItem,
  WatchlistStore,
} from "../storage/watchlist-store.js";

export const trackCommandData = new SlashCommandBuilder()
  .setName("track")
  .setDescription("Track an item for catalog updates and RAP changes.")
  .addStringOption((option) =>
    option
      .setName("item")
      .setDescription("Choose an item from the current RAP list.")
      .setRequired(true)
      .setAutocomplete(true),
  );

export const untrackCommandData = new SlashCommandBuilder()
  .setName("untrack")
  .setDescription("Remove an item from your watchlist.")
  .addStringOption((option) =>
    option
      .setName("item")
      .setDescription("Choose an item in your watchlist.")
      .setRequired(true)
      .setAutocomplete(true),
  );

export const myTracksCommandData = new SlashCommandBuilder()
  .setName("mytracks")
  .setDescription("View the items you are tracking.");

export const setTrackChannelCommandData = new SlashCommandBuilder()
  .setName("settrackchannel")
  .setDescription("Set the channel for server-wide tracked-item alerts.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addChannelOption((option) =>
    option
      .setName("channel")
      .setDescription("Text channel where tracked-item alerts will be posted.")
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(true),
  );

function truncateChoice(value: string): string {
  return value.length > 100 ? `${value.slice(0, 97)}...` : value;
}

function getGuildId(interaction: ChatInputCommandInteraction): string | undefined {
  return interaction.guildId ?? undefined;
}

function replyGuildOnly(interaction: ChatInputCommandInteraction): Promise<unknown> {
  return interaction.reply({
    content: "This command can only be used inside a Discord server.",
    ephemeral: true,
  });
}

export async function handleWatchlistAutocomplete(
  interaction: AutocompleteInteraction,
  api: BigGamesApiClient,
  store: WatchlistStore,
): Promise<void> {
  try {
    const focused = interaction.options.getFocused(true);
    const query = String(focused.value).trim().toLowerCase();

    if (focused.name !== "item") {
      await interaction.respond([]);
      return;
    }

    if (interaction.commandName === "track") {
      const metrics = getCachedRapMetrics();

      if (!metrics) {
        void preloadRapMetrics(api).catch((error: unknown) => {
          console.error("[Watchlist] Could not preload RAP autocomplete data:", error);
        });
        await interaction.respond([]);
        return;
      }

      await interaction.respond(buildRapAutocompleteChoices(metrics, query));
      return;
    }

    if (interaction.commandName === "untrack") {
      if (!interaction.guildId) {
        await interaction.respond([]);
        return;
      }

      const choices = store
        .listTrackedItems(interaction.guildId, interaction.user.id)
        .filter((item) =>
          `${item.itemName} ${item.category}`.toLowerCase().includes(query),
        )
        .slice(0, 25)
        .map((item) => ({
          name: truncateChoice(`${item.itemName} · ${item.category}`),
          value: item.itemKey,
        }));

      await interaction.respond(choices);
      return;
    }

    await interaction.respond([]);
  } catch (error) {
    console.error("[Watchlist] Autocomplete failed:", error);
    try {
      await interaction.respond([]);
    } catch {
      // The autocomplete interaction may already have expired.
    }
  }
}

export async function executeTrackCommand(
  interaction: ChatInputCommandInteraction,
  api: BigGamesApiClient,
  store: WatchlistStore,
): Promise<void> {
  const guildId = getGuildId(interaction);
  if (!guildId) {
    await replyGuildOnly(interaction);
    return;
  }

  try {
    await interaction.deferReply({ ephemeral: true });
    const selection = interaction.options.getString("item", true);
    const metrics = await getRapMetrics(api);
    const metric = getRapMetricBySelection(metrics, selection);

    if (!metric) {
      await interaction.editReply(
        "I couldn't resolve that selection. Run /track again and choose an item from the suggestions.",
      );
      return;
    }

    const itemId = metric.configData.id;
    if (typeof itemId !== "string" || !itemId.trim()) {
      await interaction.editReply("That RAP entry does not contain a valid item ID and cannot be tracked.");
      return;
    }

    const itemName = formatRapItemName(metric);
    const result = store.addTrackedItem({
      guildId,
      userId: interaction.user.id,
      itemKey: selection,
      itemId,
      category: metric.category,
      itemName,
    });

    if (result === "already-tracked") {
      await interaction.editReply(`**${itemName}** is already in your watchlist.`);
      return;
    }

    if (result === "limit-reached") {
      await interaction.editReply(
        `Your watchlist is full. You can track up to ${MAX_TRACKED_ITEMS_PER_MEMBER} items in this server.`,
      );
      return;
    }

    await interaction.editReply(
      `Added **${itemName}** to your watchlist. You will receive catalog-update and RAP-change alerts by DM, and in the server alert channel when one is configured.`,
    );
  } catch (error) {
    console.error("[Watchlist] /track failed:", error);
    const message = "The watchlist could not be updated. Please try again shortly.";
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(message);
    } else {
      await interaction.reply({ content: message, ephemeral: true });
    }
  }
}

export async function executeUntrackCommand(
  interaction: ChatInputCommandInteraction,
  store: WatchlistStore,
): Promise<void> {
  const guildId = getGuildId(interaction);
  if (!guildId) {
    await replyGuildOnly(interaction);
    return;
  }

  try {
    const itemKey = interaction.options.getString("item", true);
    const removed = store.removeTrackedItem(guildId, interaction.user.id, itemKey);

    await interaction.reply({
      content: removed
        ? "The item was removed from your watchlist."
        : "That item is no longer in your watchlist. Run /untrack again and choose an available item.",
      ephemeral: true,
    });
  } catch (error) {
    console.error("[Watchlist] /untrack failed:", error);
    await interaction.reply({
      content: "The watchlist could not be updated. Please try again shortly.",
      ephemeral: true,
    });
  }
}

function buildMyTracksEmbed(items: readonly TrackedItem[]): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle("Your PS99 watchlist")
    .setDescription(
      items.length === 0
        ? "You are not tracking any items in this server. Use /track to add one."
        : `Tracking **${items.length}/${MAX_TRACKED_ITEMS_PER_MEMBER}** items in this server.`,
    )
    .setFooter({
      text: "Alerts are sent by DM and to the configured server alert channel.",
    });

  if (items.length > 0) {
    embed.addFields(
      items.map((item) => ({
        name: truncateChoice(`${item.itemName} · ${item.category}`),
        value: "Catalog updates and RAP changes",
      })),
    );
  }

  return embed;
}

export async function executeMyTracksCommand(
  interaction: ChatInputCommandInteraction,
  store: WatchlistStore,
): Promise<void> {
  const guildId = getGuildId(interaction);
  if (!guildId) {
    await replyGuildOnly(interaction);
    return;
  }

  try {
    const items = store.listTrackedItems(guildId, interaction.user.id);
    await interaction.reply({
      embeds: [buildMyTracksEmbed(items)],
      ephemeral: true,
    });
  } catch (error) {
    console.error("[Watchlist] /mytracks failed:", error);
    await interaction.reply({
      content: "Your watchlist could not be loaded. Please try again shortly.",
      ephemeral: true,
    });
  }
}

export async function executeSetTrackChannelCommand(
  interaction: ChatInputCommandInteraction,
  store: WatchlistStore,
): Promise<void> {
  const guildId = getGuildId(interaction);
  if (!guildId) {
    await replyGuildOnly(interaction);
    return;
  }

  const permissions = interaction.memberPermissions;
  const canManage =
    permissions?.has(PermissionFlagsBits.ManageGuild) === true ||
    permissions?.has(PermissionFlagsBits.Administrator) === true;

  if (!canManage) {
    await interaction.reply({
      content: "You need the Manage Server permission to configure this channel.",
      ephemeral: true,
    });
    return;
  }

  try {
    const selectedChannel = interaction.options.getChannel("channel", true);
    const guild = interaction.guild;

    if (!guild) {
      await replyGuildOnly(interaction);
      return;
    }

    // Resolve the selected ID through this guild to guarantee it belongs to
    // the current server and to obtain a fully typed, sendable channel object.
    const channel = await guild.channels.fetch(selectedChannel.id);

    if (!channel || !channel.isSendable()) {
      await interaction.reply({
        content: "Choose a sendable text channel from this server.",
        ephemeral: true,
      });
      return;
    }

    store.setTrackingChannel(guildId, channel.id);
    await interaction.reply({
      content: `Tracked-item alerts will be sent to <#${channel.id}>. Members will still receive their personal alerts by DM.`,
      allowedMentions: { parse: [] },
      ephemeral: true,
    });
  } catch (error) {
    console.error("[Watchlist] /settrackchannel failed:", error);
    await interaction.reply({
      content: "The alert channel could not be saved. Please try again shortly.",
      ephemeral: true,
    });
  }
}
