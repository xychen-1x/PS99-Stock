import { EmbedBuilder, type MessageCreateOptions } from "discord.js";
import type { GameUpdateStore, ItemChange } from "../storage/game-update-store.js";

export interface NotificationChannel {
  send(options: MessageCreateOptions): Promise<{ id: string }>;
}

export interface GameUpdateNotifierOptions {
  batchSize?: number;
  maxMessagesPerRun?: number;
}

export interface NotificationDeliveryResult {
  messagesSent: number;
  changesNotified: number;
}

const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_MAX_MESSAGES_PER_RUN = 3;

function safeItemUrl(value: string): string | null {
  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "ps99.biggamesapi.io"
    ) {
      return null;
    }

    return url.toString();
  } catch {
    return null;
  }
}

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength
    ? value
    : `${value.slice(0, maxLength - 1)}…`;
}

export function createGameUpdateEmbed(
  changes: readonly ItemChange[],
): EmbedBuilder {
  if (changes.length === 0 || changes.length > 10) {
    throw new RangeError("An update embed must contain between 1 and 10 changes.");
  }

  const versions = [...new Set(changes.map((change) => change.version))];
  const embed = new EmbedBuilder()
    .setTitle("Pet Simulator 99 — Game Updates")
    .setDescription(
      `Detected ${changes.length} item ${changes.length === 1 ? "change" : "changes"} in the game data.`,
    )
    .setTimestamp(new Date());

  embed.addFields(
    changes.map((change) => {
      const itemUrl = safeItemUrl(change.data);
      const action = change.change === "added" ? "Added" : "Updated";
      const details = [
        `**${action}** · ${truncate(change.collection, 80)}`,
        `Version: ${change.version}`,
        itemUrl ? `[View item data](${itemUrl})` : "Item data link unavailable.",
      ].join("\n");

      return {
        name: truncate(change.displayName || change.configName, 256),
        value: truncate(details, 1_024),
      };
    }),
  );

  embed.setFooter({
    text:
      versions.length === 1
        ? `Game version ${versions[0]} · Source: BIG Games PS99 Public API`
        : `Versions ${Math.min(...versions)}–${Math.max(...versions)} · Source: BIG Games PS99 Public API`,
  });

  return embed;
}

export class GameUpdateNotifier {
  private readonly batchSize: number;
  private readonly maxMessagesPerRun: number;

  constructor(
    private readonly store: GameUpdateStore,
    private readonly resolveChannel: () => Promise<NotificationChannel>,
    options: GameUpdateNotifierOptions = {},
  ) {
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.maxMessagesPerRun =
      options.maxMessagesPerRun ?? DEFAULT_MAX_MESSAGES_PER_RUN;

    if (
      !Number.isInteger(this.batchSize) ||
      this.batchSize < 1 ||
      this.batchSize > 10
    ) {
      throw new RangeError("batchSize must be between 1 and 10.");
    }

    if (
      !Number.isInteger(this.maxMessagesPerRun) ||
      this.maxMessagesPerRun < 1 ||
      this.maxMessagesPerRun > 10
    ) {
      throw new RangeError("maxMessagesPerRun must be between 1 and 10.");
    }
  }

  async deliverPending(): Promise<NotificationDeliveryResult> {
    let channel: NotificationChannel | undefined;
    let messagesSent = 0;
    let changesNotified = 0;

    for (let index = 0; index < this.maxMessagesPerRun; index += 1) {
      const changes = this.store.getPendingChanges(this.batchSize);

      if (changes.length === 0) {
        break;
      }

      channel ??= await this.resolveChannel();

      const message = await channel.send({
        embeds: [createGameUpdateEmbed(changes)],
        allowedMentions: { parse: [] },
      });

      // Mark only after Discord confirms the message was sent. If delivery
      // succeeds but this database write fails, a retry can send it again.
      const markedCount = this.store.markChangesNotified(changes, message.id);

      messagesSent += 1;
      changesNotified += markedCount;
    }

    return { messagesSent, changesNotified };
  }
}
