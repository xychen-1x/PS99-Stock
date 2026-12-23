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
import { syncApplicationCommands } from "./commands/register.js";
import { BigGamesApiClient } from "./lib/big-games-api.js";
import { GameUpdateMonitor } from "./services/game-update-monitor.js";
import { GameUpdateNotifier } from "./services/game-update-notifier.js";
import { GameUpdateScheduler } from "./services/game-update-scheduler.js";
import { GameUpdateStore } from "./storage/game-update-store.js";

const token = process.env.DISCORD_TOKEN;
const updateChannelId = process.env.GAME_UPDATE_CHANNEL_ID?.trim();

const DEFAULT_POLL_INTERVAL_MS = 15 * 60 * 1_000;
const MIN_POLL_INTERVAL_MS = 10 * 60 * 1_000;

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
      console.log(`[RAP] Preloaded ${count} RAP records for /rap.`);
    })
    .catch((error: unknown) => {
      console.error(
        "[RAP] Initial data preload failed; /rap will retry when requested:",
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

  if (!updateChannelId) {
    console.warn(
      "Game update monitoring is disabled: GAME_UPDATE_CHANNEL_ID is not configured.",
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
    }
    return;
  }

  if (!interaction.isChatInputCommand()) {
    return;
  }

  if (interaction.commandName === "rap") {
    await executeRapCommand(interaction, api);
  } else if (interaction.commandName === "exists") {
    await executeExistsCommand(interaction, api);
  } else if (interaction.commandName === "item") {
    await executeItemCommand(interaction, api);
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
  updateStore?.close();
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
  updateStore?.close();
  process.exitCode = 1;
}
