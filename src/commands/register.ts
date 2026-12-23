import type { Client } from "discord.js";
import { existsCommandData } from "./exists.js";
import { itemCommandData } from "./item.js";
import {
  myTracksCommandData,
  setTrackChannelCommandData,
  trackCommandData,
  untrackCommandData,
} from "./watchlist.js";
import { rapCommandData } from "./rap.js";
import { petCommandData } from "./pet.js";
import { profileCommandData } from "./profile.js";
import { inventoryCommandData } from "./inventory.js";
import { leaderboardCommandData } from "./leaderboard.js";
import { statusCommandData } from "./status.js";

const managedCommandData = [
  rapCommandData,
  existsCommandData,
  petCommandData,
  profileCommandData,
  inventoryCommandData,
  leaderboardCommandData,
  statusCommandData,
  itemCommandData,
  trackCommandData,
  untrackCommandData,
  myTracksCommandData,
  setTrackChannelCommandData,
];

/**
 * Create or update only the commands managed by this project.
 * Existing unrelated application commands are left untouched.
 */
export async function syncApplicationCommands(
  client: Client<true>,
): Promise<void> {
  const registeredCommands = await client.application.commands.fetch();

  for (const commandData of managedCommandData) {
    const existingCommand = registeredCommands.find(
      (command) => command.name === commandData.name,
    );
    const commandBody = commandData.toJSON();

    if (existingCommand) {
      await client.application.commands.edit(existingCommand.id, commandBody);
      console.log(`Application command synchronized: /${commandData.name}`);
      continue;
    }

    await client.application.commands.create(commandBody);
    console.log(`Application command registered: /${commandData.name}`);
  }
}
