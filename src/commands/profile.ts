import {
  EmbedBuilder,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import { BigGamesApiError, type BigGamesApiClient } from "../lib/big-games-api.js";
import {
  formatPlayerNumber,
  getNumericField,
  getPublicPlayerView,
  parsePublicPlayerResponse,
} from "../services/public-player.js";

export const profileCommandData = new SlashCommandBuilder()
  .setName("profile")
  .setDescription("View a player's public PS99 profile.")
  .addStringOption((option) =>
    option
      .setName("player")
      .setDescription("Roblox username or numeric user ID.")
      .setRequired(true)
      .setMinLength(1)
      .setMaxLength(64),
  );

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatSnapshot(view: { fetchedAt?: string | null; isStale?: boolean }): string {
  const parts: string[] = [];
  if (view.fetchedAt) {
    const date = new Date(view.fetchedAt);
    if (!Number.isNaN(date.getTime())) parts.push("Snapshot " + date.toLocaleString("en-US"));
  }
  if (view.isStale) parts.push("Data may be stale");
  return parts.join(" · ");
}

export async function executeProfileCommand(
  interaction: ChatInputCommandInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  await interaction.deferReply({ ephemeral: true });

  const slug = interaction.options.getString("player", true).trim();
  if (!/^[A-Za-z0-9_]{1,64}$/.test(slug)) {
    await interaction.editReply("Enter a valid Roblox username or numeric user ID.");
    return;
  }

  try {
    const raw = await api.getPublicPlayer(slug, ["profile"]);
    const player = parsePublicPlayerResponse(raw);
    const view = getPublicPlayerView(player, "profile");

    if (!view || !view.available) {
      const reason = view?.reason;
      await interaction.editReply(
        reason === "no_recent_data"
          ? "This player's profile is public, but the API currently has no recent profile snapshot."
          : "This player's PS99 profile is not public. They must enable public profile visibility in their game dashboard.",
      );
      return;
    }

    if (!isRecord(view.data)) {
      await interaction.editReply("The public profile is available, but it contains no readable statistics.");
      return;
    }

    const data = view.data;
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("👤 " + (player.account.displayName || player.account.username))
      .setDescription(
        "@" + player.account.username + " · Roblox ID " + player.account.robloxUserId,
      );

    const fields: Array<{ name: string; value: string; inline: boolean }> = [];
    const stats: Array<[string, string]> = [
      ["Rank", "Rank"],
      ["Rank Stars", "RankStars"],
      ["Rebirths", "Rebirths"],
      ["Eggs Hatched", "EggsHatched"],
      ["Total Sessions", "TotalSessions"],
      ["Goals Completed", "GoalsCompleted"],
    ];

    for (const [label, key] of stats) {
      const value = getNumericField(data, key);
      if (value !== undefined) {
        fields.push({ name: label, value: formatPlayerNumber(value), inline: true });
      }
    }

    const currencies = data.Currency;
    if (isRecord(currencies) && isRecord(currencies.Diamonds)) {
      const diamonds = getNumericField(currencies.Diamonds, "_am");
      if (diamonds !== undefined) {
        fields.push({
          name: "💎 Diamonds",
          value: formatPlayerNumber(diamonds),
          inline: true,
        });
      }
    }

    const statistics = data.Statistics;
    if (isRecord(statistics)) {
      const eggsOpened = getNumericField(statistics, "Eggs Opened");
      const hugeOpened = getNumericField(statistics, "Huge Pets Opened");
      if (eggsOpened !== undefined) {
        fields.push({
          name: "Eggs Opened",
          value: formatPlayerNumber(eggsOpened),
          inline: true,
        });
      }
      if (hugeOpened !== undefined) {
        fields.push({
          name: "Huge Pets Opened",
          value: formatPlayerNumber(hugeOpened),
          inline: true,
        });
      }
    }

    if (fields.length > 0) {
      embed.addFields(fields.slice(0, 12));
    } else {
      embed.setDescription(
        "@" + player.account.username + " · Public profile is enabled, but no supported statistics were found.",
      );
    }

    const snapshot = formatSnapshot(view);
    embed.setFooter({
      text: snapshot ? "BIG Games · " + snapshot : "BIG Games · Public profile data",
    });
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error("[Profile] Command failed:", error);
    if (error instanceof BigGamesApiError && error.statusCode === 404) {
      await interaction.editReply(
        "No public PS99 profile was found for that player. The username may be incorrect, or the player may have all public views disabled.",
      );
      return;
    }
    await interaction.editReply("Public profile data is temporarily unavailable. Please try again shortly.");
  }
}
