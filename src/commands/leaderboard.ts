import {
  EmbedBuilder,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BigGamesApiClient, LeaderboardMeta } from "../lib/big-games-api.js";
import {
  buildLeaderboardChoices,
  formatLeaderboardTimestamp,
  parseLeaderboardPage,
  parseLeaderboards,
} from "../services/leaderboard-search.js";

export const leaderboardCommandData = new SlashCommandBuilder()
  .setName("leaderboard")
  .setDescription("View PS99 in-game leaderboard standings.")
  .addStringOption((option) =>
    option
      .setName("board")
      .setDescription("Search for an in-game leaderboard.")
      .setRequired(true)
      .setAutocomplete(true),
  )
  .addIntegerOption((option) =>
    option
      .setName("page")
      .setDescription("Standings page (10 players per page).")
      .setMinValue(1)
      .setMaxValue(1_000)
      .setRequired(false),
  )
  .addStringOption((option) =>
    option
      .setName("source")
      .setDescription("Choose live or final standings. Automatic uses the API default.")
      .addChoices(
        { name: "Automatic", value: "auto" },
        { name: "Live", value: "live" },
        { name: "Final", value: "final" },
      )
      .setRequired(false),
  );

const LEADERBOARD_CACHE_TTL_MS = 5 * 60 * 1_000;
let cachedBoards: LeaderboardMeta[] | undefined;
let cachedBoardsExpiresAt = 0;
let boardsLoad: Promise<LeaderboardMeta[]> | undefined;

async function loadBoards(api: BigGamesApiClient): Promise<LeaderboardMeta[]> {
  if (cachedBoards && Date.now() < cachedBoardsExpiresAt) return cachedBoards;
  if (!boardsLoad) {
    boardsLoad = api
      .getLeaderboards()
      .then(parseLeaderboards)
      .then((response) => {
        cachedBoards = response.leaderboards;
        cachedBoardsExpiresAt = Date.now() + LEADERBOARD_CACHE_TTL_MS;
        return response.leaderboards;
      })
      .finally(() => {
        boardsLoad = undefined;
      });
  }
  return boardsLoad;
}

export async function preloadLeaderboards(api: BigGamesApiClient): Promise<number> {
  return (await loadBoards(api)).length;
}

export async function handleLeaderboardAutocomplete(
  interaction: AutocompleteInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    if (!cachedBoards || Date.now() >= cachedBoardsExpiresAt) {
      void loadBoards(api).catch((error: unknown) => {
        console.error("[Leaderboard] Could not preload leaderboard metadata:", error);
      });
      await interaction.respond([]);
      return;
    }

    await interaction.respond(
      buildLeaderboardChoices(cachedBoards, String(interaction.options.getFocused())),
    );
  } catch (error) {
    console.error("[Leaderboard] Autocomplete failed:", error);
    try {
      await interaction.respond([]);
    } catch {
      // The autocomplete interaction may already have expired.
    }
  }
}

function formatCount(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

export async function executeLeaderboardCommand(
  interaction: ChatInputCommandInteraction,
  api: BigGamesApiClient,
): Promise<void> {
  try {
    await interaction.deferReply();

    const boardId = interaction.options.getString("board", true);
    const pageNumber = interaction.options.getInteger("page") ?? 1;
    const sourceOption = interaction.options.getString("source") ?? "auto";
    const requestedSource = sourceOption === "auto"
      ? undefined
      : sourceOption as "live" | "final";

    await loadBoards(api);
    if (!cachedBoards?.some((board) => board.id.toLowerCase() === boardId.toLowerCase())) {
      await interaction.editReply("That leaderboard is not in the current PS99 leaderboard index. Run /leaderboard again and choose a board from autocomplete.");
      return;
    }

    const raw = await api.getLeaderboard(boardId, pageNumber, 10, requestedSource);
    const result = parseLeaderboardPage(raw);
    const board = result.leaderboard;
    const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));

    const lines = result.entries.map((entry) => {
      const playerName = entry.DisplayName || entry.Name ||
        (entry.UserID !== null ? "Player " + entry.UserID : "Unknown player");
      const score = board.codec === "Integer"
        ? " — " + formatCount(entry.Value)
        : "";
      const reward = result.source === "final" && entry.RewardTier !== undefined && entry.RewardTier !== null
        ? " · Reward tier " + entry.RewardTier
        : "";
      return "**" + entry.Rank + ".** " + playerName + score + reward;
    });

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("🏆 " + board.id)
      .setDescription(
        lines.length > 0
          ? lines.join("\n").slice(0, 4_000)
          : "No standings are available on this page.",
      )
      .addFields(
        { name: "Status", value: board.state, inline: true },
        { name: "Source", value: result.source, inline: true },
        {
          name: "Page",
          value: result.page + "/" + totalPages + " · " + formatCount(result.total) + " entries",
          inline: true,
        },
      );

    if (board.codec !== "Integer") {
      embed.addFields({
        name: "Score display",
        value: "This board uses a special or undocumented score format. Raw scores are hidden to avoid showing an incorrect value.",
        inline: false,
      });
    } else {
      embed.addFields({
        name: "Score",
        value: "Integer score values as provided by BIG Games.",
        inline: false,
      });
    }

    const updated = formatLeaderboardTimestamp(result.updatedAt);
    embed.setFooter({
      text: updated
        ? "BIG Games PS99 · Updated " + updated
        : "BIG Games PS99 · Public leaderboard data",
    });

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error("[Leaderboard] Command failed:", error);
    const message = error instanceof Error && error.message.includes("HTTP 404")
      ? "No standings are available for that leaderboard and source."
      : "Leaderboard data is temporarily unavailable. Please try again shortly.";
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(message);
      } else {
        await interaction.reply({ content: message, ephemeral: true });
      }
    } catch (responseError) {
      console.error("[Leaderboard] Could not send the command error response:", responseError);
    }
  }
}
