import {
  EmbedBuilder,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import { BigGamesApiError, type BigGamesApiClient } from "../lib/big-games-api.js";
import {
  formatPlayerNumber,
  getPublicPlayerView,
  parsePublicPlayerResponse,
} from "../services/public-player.js";

export const inventoryCommandData = new SlashCommandBuilder()
  .setName("inventory")
  .setDescription("View a player's public PS99 inventory.")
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

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function snapshotText(view: { fetchedAt?: string | null; isStale?: boolean }): string {
  const parts: string[] = [];
  if (view.fetchedAt) {
    const date = new Date(view.fetchedAt);
    if (!Number.isNaN(date.getTime())) parts.push("Snapshot " + date.toLocaleString("en-US"));
  }
  if (view.isStale) parts.push("Data may be stale");
  return parts.join(" · ");
}

export async function executeInventoryCommand(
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
    const raw = await api.getPublicPlayer(slug, ["inventory"]);
    const player = parsePublicPlayerResponse(raw);
    const view = getPublicPlayerView(player, "inventory");

    if (!view || !view.available) {
      const reason = view?.reason;
      await interaction.editReply(
        reason === "no_recent_data"
          ? "This player's inventory is public, but the API currently has no recent inventory snapshot."
          : "This player's inventory is not public. They must enable public inventory visibility in their game dashboard.",
      );
      return;
    }

    if (!isRecord(view.data) || !Array.isArray(view.data.items)) {
      await interaction.editReply("The public inventory response did not contain a valid item list.");
      return;
    }

    const items = view.data.items.filter(isRecord);
    const ranked = [...items].sort((left, right) => {
      const leftScore = numberOr(left.rap, 0) * numberOr(left.count, 1);
      const rightScore = numberOr(right.rap, 0) * numberOr(right.count, 1);
      return rightScore - leftScore;
    });

    const lines = ranked.slice(0, 10).map((item) => {
      const name = typeof item.displayName === "string"
        ? item.displayName
        : typeof item.id === "string" ? item.id : "Unknown item";
      const count = numberOr(item.count, 1);
      const rap = typeof item.rap === "number" && Number.isFinite(item.rap)
        ? " · RAP " + (item.rapApproximate === true ? "~" : "") + formatPlayerNumber(item.rap)
        : "";
      const exists = typeof item.exists === "number" && Number.isFinite(item.exists)
        ? " · Exists " + formatPlayerNumber(item.exists)
        : "";
      return "• **" + name.slice(0, 90) + "** ×" + formatPlayerNumber(count) + rap + exists;
    });

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("🎒 " + (player.account.displayName || player.account.username) + "'s inventory")
      .setDescription(
        lines.length > 0
          ? "Top items by reported RAP. Values marked ~ are approximate.\n\n" + lines.join("\n").slice(0, 3_900)
          : "No inventory items were returned.",
      )
      .addFields({
        name: "Inventory items",
        value: formatPlayerNumber(items.length),
        inline: true,
      });

    if (isRecord(view.data.equipped)) {
      const equipped = view.data.equipped;
      if (isRecord(equipped.pets)) {
        const count = numberOr(equipped.pets.equippedCount, 0);
        const max = numberOr(equipped.pets.maxEquipped, 0);
        embed.addFields({
          name: "Equipped pets",
          value: formatPlayerNumber(count) + (max > 0 ? "/" + formatPlayerNumber(max) : ""),
          inline: true,
        });
      }
    }

    const snapshot = snapshotText(view);
    embed.setFooter({
      text: snapshot ? "BIG Games · " + snapshot : "BIG Games · Public inventory data",
    });
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error("[Inventory] Command failed:", error);
    if (error instanceof BigGamesApiError && error.statusCode === 404) {
      await interaction.editReply(
        "No public PS99 profile was found for that player. The username may be incorrect, or the player may have all public views disabled.",
      );
      return;
    }
    await interaction.editReply("Public inventory data is temporarily unavailable. Please try again shortly.");
  }
}
