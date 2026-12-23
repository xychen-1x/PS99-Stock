import type { Client } from "discord.js";
import { rapCommandData } from "./rap.js";

/**
 * Create or update only the commands managed by this project.
 * Existing unrelated application commands are left untouched.
 */
export async function syncApplicationCommands(
  client: Client<true>,
): Promise<void> {
  const registeredCommands = await client.application.commands.fetch();
  const existingRapCommand = registeredCommands.find(
    (command) => command.name === rapCommandData.name,
  );
  const commandBody = rapCommandData.toJSON();

  if (existingRapCommand) {
    await client.application.commands.edit(existingRapCommand.id, commandBody);
    console.log("Application command synchronized: /rap");
    return;
  }

  await client.application.commands.create(commandBody);
  console.log("Application command registered: /rap");
}
