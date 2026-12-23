import "dotenv/config";
import {
  Client,
  Events,
  GatewayIntentBits,
} from "discord.js";
import {
  executeItemCommand,
  handleItemAutocomplete,
  preloadItemCollections,
} from "./commands/item.js";
import {
  executeExistsCommand,
  handleExistsAutocomplete,
  preloadExistsMetrics,
} from "./commands/exists.js";
import {
  executeRapCommand,
  handleRapAutocomplete,
  preloadRapMetrics,
} from "./commands/rap.js";
import {
  executeMyTracksCommand,
  executeSetTrackChannelCommand,
  executeTrackCommand,
  executeUntrackCommand,
  handleWatchlistAutocomplete,
} from "./commands/watchlist.js";
import { syncApplicationCommands } from "./commands/register.js";
import { executePetCommand, handlePetAutocomplete, preloadPets } from "./commands/pet.js";
import { executeProfileCommand } from "./commands/profile.js";
import { executeInventoryCommand } from "./commands/inventory.js";
import { executeLeaderboardCommand, handleLeaderboardAutocomplete, preloadLeaderboards } from "./commands/leaderboard.js";
import { executeStatusCommand } from "./commands/status.js";
import { BigGamesApiClient } from "./lib/big-games-api.js";
import { GameUpdateMonitor } from "./services/game-update-monitor.js";
import { GameUpdateNotifier } from "./services/game-update-notifier.js";
import { GameUpdateScheduler } from "./services/game-update-scheduler.js";
import { RapWatchMonitor } from "./services/rap-watch-monitor.js";
import { WatchlistNotifier } from "./services/watchlist-notifier.js";
import { GameUpdateStore } from "./storage/game-update-store.js";
import { WatchlistStore } from "./storage/watchlist-store.js";

const token = process.env.DISCORD_TOKEN;
const updateChannelId = process.env.GAME_UPDATE_CHANNEL_ID?.trim();

const DEFAULT_POLL_INTERVAL_MS = 15 * 60 * 1_000;
const MIN_POLL_INTERVAL_MS = 10 * 60 * 1_000;
const RAP_WATCH_POLL_INTERVAL_MS = DEFAULT_POLL_INTERVAL_MS;

function readPollInterval(): number {
  const rawValue = process.env.GAME_UPDATE_POLL_INTERVAL_MS?.trim();

  if (!rawValue) {
    return DEFAULT_POLL_INTERVAL_MS;
  }

  const interval = Number(rawValue);

  if (
    !Number.isSafeInteger(interval) ||
    interval < MIN_POLL_INTERVAL_MS
  ) {
    throw new RangeError(
      "GAME_UPDATE_POLL_INTERVAL_MS must be an integer of at least 600000 (10 minutes).",
    );
  }

  return interval;
}

if (!token) {
  throw new Error("Missing DISCORD_TOKEN environment variable.");
}

const pollIntervalMs = readPollInterval();

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});
const api = new BigGamesApiClient();

let updateStore: GameUpdateStore | undefined;
let updateScheduler: GameUpdateScheduler | undefined;
let watchlistStore: WatchlistStore | undefined;
let watchlistNotifier: WatchlistNotifier | undefined;
let rapWatchScheduler: GameUpdateScheduler | undefined;
let shuttingDown = false;

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`PS99 Stock is online as ${readyClient.user.tag}`);

  try {
    await syncApplicationCommands(readyClient);
  } catch (error) {
    console.error("Could not synchronize Discord application commands:", error);
  }

  void preloadRapMetrics(api)
    .then((count) => {
      console.log(`[RAP] Preloaded ${count} RAP records for /rap and /track.`);
    })
    .catch((error: unknown) => {
      console.error(
        "[RAP] Initial data preload failed; RAP commands will retry when requested:",
        error,
      );
    });

  void preloadItemCollections(api)
    .then((count) => {
      console.log(`[Item] Preloaded ${count} catalog collections for /item.`);
    })
    .catch((error: unknown) => {
      console.error("[Item] Initial collection preload failed; /item will retry when requested:", error);
    });

  void preloadExistsMetrics(api)
    .then((count) => {
      console.log(`[Exists] Preloaded ${count} Exists records for /exists.`);
    })
    .catch((error: unknown) => {
      console.error(
        "[Exists] Initial data preload failed; /exists will retry when requested:",
        error,
      );
    });

  void preloadPets(api)
    .then((count) => {
      console.log(`[Pet] Preloaded ${count} pet catalog entries for /pet.`);
    })
    .catch((error: unknown) => {
      console.error("[Pet] Initial catalog preload failed; /pet will retry when requested:", error);
    });

  void preloadLeaderboards(api)
    .then((count) => {
      console.log(`[Leaderboard] Preloaded ${count} leaderboard boards.`);
    })
    .catch((error: unknown) => {
      console.error("[Leaderboard] Initial preload failed; /leaderboard will retry when requested:", error);
    });

  try {
    watchlistStore = new WatchlistStore();
    watchlistNotifier = new WatchlistNotifier(watchlistStore, {
      async sendDirectMessage(userId, options) {
        const user = await readyClient.users.fetch(userId);
        await user.send(options);
      },
      async sendChannelMessage(channelId, options) {
        const channel = await readyClient.channels.fetch(channelId);
        if (!channel || !channel.isSendable()) {
          throw new Error("The configured watchlist channel is no longer sendable.");
        }
        await channel.send(options);
      },
    });

    const rapMonitor = new RapWatchMonitor(api, watchlistStore);
    rapWatchScheduler = new GameUpdateScheduler(
      async () => {
        const result = await rapMonitor.poll();
        if (result.changes.length > 0 && watchlistNotifier) {
          const delivery = await watchlistNotifier.notifyRapChanges(result.changes);
          console.log(
            `[Watchlist] RAP poll processed ${result.metricsProcessed} records; found ${result.changesDetected} tracked changes; sent ${delivery.directMessagesSent} DM(s) and ${delivery.channelMessagesSent} channel message(s).`,
          );
        } else {
          console.log(
            `[Watchlist] RAP baseline/poll processed ${result.metricsProcessed} records; no tracked RAP changes.`,
          );
        }
      },
      {
        intervalMs: RAP_WATCH_POLL_INTERVAL_MS,
        onError: (error) => {
          console.error("[Watchlist] RAP polling failed; it will retry on the next scheduled poll:", error);
        },
      },
    );

    console.log(
      `[Watchlist] RAP monitoring enabled; refresh checks run every ${Math.round(RAP_WATCH_POLL_INTERVAL_MS / 60_000)} minutes, subject to BIG Games' four-hour RAP cache.`,
    );
    rapWatchScheduler.start();
  } catch (error) {
    console.error("Could not initialize watchlist monitoring:", error);
    watchlistStore?.close();
    watchlistStore = undefined;
    watchlistNotifier = undefined;
  }

  if (!updateChannelId) {
    console.warn(
      "Game update monitoring is disabled: GAME_UPDATE_CHANNEL_ID is not configured. RAP watchlist alerts remain enabled.",
    );
    return;
  }

  try {
    const updateChannel = await readyClient.channels.fetch(updateChannelId);

    if (!updateChannel || !updateChannel.isSendable()) {
      throw new Error(
        "GAME_UPDATE_CHANNEL_ID does not identify a sendable Discord channel.",
      );
    }

    updateStore = new GameUpdateStore();
    const monitor = new GameUpdateMonitor(api, updateStore);
    const notifier = new GameUpdateNotifier(
      updateStore,
      async () => updateChannel,
    );

    updateScheduler = new GameUpdateScheduler(
      async () => {
        const poll = await monitor.poll();

        if (poll.initialSync) {
          console.log(
            `Game update baseline complete: ${poll.changesFetched} historical changes imported silently (version ${poll.latestVersion ?? "unknown"}).`,
          );
        } else if (poll.changesInserted > 0) {
          console.log(
            `Game update poll complete: ${poll.changesInserted} new records across ${poll.pagesFetched} page(s), latest version ${poll.latestVersion ?? "unchanged"}.`,
          );
        } else {
          console.log("Game update poll complete: no new item changes.");
        }

        if (!poll.initialSync && poll.changes.length > 0 && watchlistNotifier) {
          const trackedDelivery = await watchlistNotifier.notifyCatalogChanges(poll.changes);
          if (
            trackedDelivery.directMessagesSent > 0 ||
            trackedDelivery.channelMessagesSent > 0
          ) {
            console.log(
              `[Watchlist] Catalog changes sent ${trackedDelivery.directMessagesSent} DM(s) and ${trackedDelivery.channelMessagesSent} channel message(s).`,
            );
          }
        }

        const delivery = await notifier.deliverPending();

        if (delivery.messagesSent > 0) {
          console.log(
            `Delivered ${delivery.changesNotified} game update(s) in ${delivery.messagesSent} Discord message(s).`,
          );
        }
      },
      {
        intervalMs: pollIntervalMs,
        onError: (error) => {
          console.error("Game update cycle failed; pending data will be retried:", error);
        },
      },
    );

    console.log(
      `Game update monitoring enabled for channel ${updateChannelId}; polling every ${Math.round(pollIntervalMs / 60_000)} minutes.`,
    );
    updateScheduler.start();
  } catch (error) {
    console.error("Could not start game update monitoring:", error);
    updateStore?.close();
    updateStore = undefined;
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isAutocomplete()) {
    if (interaction.commandName === "rap") {
      await handleRapAutocomplete(interaction, api);
    } else if (interaction.commandName === "exists") {
      await handleExistsAutocomplete(interaction, api);
    } else if (interaction.commandName === "item") {
      await handleItemAutocomplete(interaction, api);
    } else if (interaction.commandName === "pet") {
      await handlePetAutocomplete(interaction, api);
    } else if (interaction.commandName === "leaderboard") {
      await handleLeaderboardAutocomplete(interaction, api);
    } else if (
      interaction.commandName === "track" ||
      interaction.commandName === "untrack"
    ) {
      if (watchlistStore) {
        await handleWatchlistAutocomplete(interaction, api, watchlistStore);
      } else {
        await interaction.respond([]);
      }
    }
    return;
  }

  if (!interaction.isChatInputCommand()) {
    return;
  }

  if (interaction.commandName === "rap") {
    await executeRapCommand(interaction, api);
  } else if (interaction.commandName === "pet") {
    await executePetCommand(interaction, api);
  } else if (interaction.commandName === "profile") {
    await executeProfileCommand(interaction, api);
  } else if (interaction.commandName === "inventory") {
    await executeInventoryCommand(interaction, api);
  } else if (interaction.commandName === "leaderboard") {
    await executeLeaderboardCommand(interaction, api);
  } else if (interaction.commandName === "status") {
    await executeStatusCommand(interaction, api, {
      gameUpdatesEnabled: updateScheduler !== undefined,
      rapMonitoringEnabled: rapWatchScheduler !== undefined,
      watchlistDatabaseReady: watchlistStore !== undefined,
      gameUpdateDatabaseReady: updateStore !== undefined,
    });
  } else if (interaction.commandName === "exists") {
    await executeExistsCommand(interaction, api);
  } else if (interaction.commandName === "item") {
    await executeItemCommand(interaction, api);
  } else if (
    interaction.commandName === "track" ||
    interaction.commandName === "untrack" ||
    interaction.commandName === "mytracks" ||
    interaction.commandName === "settrackchannel"
  ) {
    if (!watchlistStore) {
      await interaction.reply({
        content: "Watchlist storage is temporarily unavailable. Please try again later.",
        ephemeral: true,
      });
      return;
    }

    if (interaction.commandName === "track") {
      await executeTrackCommand(interaction, api, watchlistStore);
    } else if (interaction.commandName === "untrack") {
      await executeUntrackCommand(interaction, watchlistStore);
    } else if (interaction.commandName === "mytracks") {
      await executeMyTracksCommand(interaction, watchlistStore);
    } else if (interaction.commandName === "settrackchannel") {
      await executeSetTrackChannelCommand(interaction, watchlistStore);
    }
  }
});

client.on(Events.Error, (error) => {
  console.error("Discord client error:", error);
});

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  console.log(`Received ${signal}; shutting down PS99 Stock.`);

  await updateScheduler?.stop();
  await rapWatchScheduler?.stop();
  updateStore?.close();
  watchlistStore?.close();
  client.destroy();
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  await client.login(token);
} catch (error) {
  console.error("Failed to log in to Discord:", error);
  await updateScheduler?.stop();
  await rapWatchScheduler?.stop();
  updateStore?.close();
  watchlistStore?.close();
  process.exitCode = 1;
}
