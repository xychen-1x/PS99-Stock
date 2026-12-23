import {
  EmbedBuilder,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BigGamesApiClient } from "../lib/big-games-api.js";
import { parseLeaderboards } from "../services/leaderboard-search.js";

export const statusCommandData = new SlashCommandBuilder()
  .setName("status")
  .setDescription("Check PS99 Stock bot, API, database, and monitor status.");

export interface BotStatusState {
  gameUpdatesEnabled: boolean;
  rapMonitoringEnabled: boolean;
  watchlistDatabaseReady: boolean;
  gameUpdateDatabaseReady: boolean;
}

function formatUptime(milliseconds: number): string {
  const totalSeconds = Math.floor(milliseconds / 1_000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(days + "d");
  if (hours > 0) parts.push(hours + "h");
  if (minutes > 0) parts.push(minutes + "m");
  parts.push(seconds + "s");
  return parts.join(" ");
}

export async function executeStatusCommand(
  interaction: ChatInputCommandInteraction,
  api: BigGamesApiClient,
  state: BotStatusState,
): Promise<void> {
  await interaction.deferReply({ ephemeral: true });

  const client = interaction.client;
  const connected = client.isReady();
  const ping = client.ws.ping;
  const apiStartedAt = Date.now();
  let apiLine = "Unavailable";
  try {
    const result = parseLeaderboards(await api.getLeaderboards(true));
    apiLine = "Reachable · " + (Date.now() - apiStartedAt) + " ms · " +
      result.leaderboards.length + " boards";
  } catch (error) {
    console.warn("[Status] API health check failed:", error);
    apiLine = "Unavailable · request failed";
  }

  const embed = new EmbedBuilder()
    .setColor(connected ? 0x57f287 : 0xed4245)
    .setTitle("PS99 Stock · System Status")
    .addFields(
      {
        name: "Discord",
        value: connected
          ? "Connected · " + (Number.isFinite(ping) && ping >= 0 ? ping + " ms" : "latency unavailable")
          : "Disconnected",
        inline: true,
      },
      {
        name: "Uptime",
        value: formatUptime(process.uptime() * 1_000),
        inline: true,
      },
      { name: "BIG Games API", value: apiLine, inline: false },
      {
        name: "Game update monitor",
        value: state.gameUpdatesEnabled ? "Enabled" : "Disabled",
        inline: true,
      },
      {
        name: "RAP watch monitor",
        value: state.rapMonitoringEnabled ? "Enabled" : "Disabled",
        inline: true,
      },
      {
        name: "Watchlist database",
        value: state.watchlistDatabaseReady ? "Ready" : "Unavailable",
        inline: true,
      },
      {
        name: "Game update database",
        value: state.gameUpdateDatabaseReady ? "Ready" : "Disabled / not initialized",
        inline: true,
      },
    )
    .setFooter({ text: "Status is a point-in-time check; it does not guarantee future API availability." });

  await interaction.editReply({ embeds: [embed] });
}
