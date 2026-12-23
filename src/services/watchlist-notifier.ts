import { EmbedBuilder, type MessageCreateOptions } from "discord.js";
import type { ItemChange } from "../storage/game-update-store.js";
import type { RapWatchChange, WatchlistStore } from "../storage/watchlist-store.js";
import { resolveMetricCollection } from "./item-thumbnail.js";

export interface WatchlistDeliveryAdapter {
  sendDirectMessage(userId: string, options: MessageCreateOptions): Promise<void>;
  sendChannelMessage(channelId: string, options: MessageCreateOptions): Promise<void>;
}

export interface WatchlistDeliveryResult {
  directMessagesSent: number;
  channelMessagesSent: number;
}

interface CatalogNotice {
  id: string;
  itemName: string;
  collection: string;
  action: string;
  version: number;
}

interface RapNotice {
  id: string;
  itemName: string;
  category: string;
  previousValue: number;
  currentValue: number;
}

const EMBED_BATCH_SIZE = 10;

function cleanText(value: string, maxLength: number): string {
  const normalized = value.replace(/[\r\n]+/g, " ").trim();
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1)}…`;
}

function chunk<T>(values: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    batches.push(values.slice(index, index + size));
  }
  return batches;
}

function createCatalogEmbeds(notices: readonly CatalogNotice[]): EmbedBuilder[] {
  return chunk(notices, EMBED_BATCH_SIZE).map((batch) => {
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("Tracked item · Game data update")
      .setDescription("A tracked item was added or changed in the PS99 catalog.")
      .setTimestamp(new Date())
      .setFooter({ text: "PS99 Stock · BIG Games catalog data" });

    embed.addFields(
      batch.map((notice) => ({
        name: cleanText(notice.itemName, 256),
        value: [
          `**${notice.action}** in ${cleanText(notice.collection, 80)}`,
          `Game version: ${notice.version}`,
        ].join("\n"),
      })),
    );

    return embed;
  });
}

function createRapEmbeds(notices: readonly RapNotice[]): EmbedBuilder[] {
  return chunk(notices, EMBED_BATCH_SIZE).map((batch) => {
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("Tracked item · RAP changed")
      .setDescription(
        "A new RAP value was detected. BIG Games caches RAP data for up to four hours.",
      )
      .setTimestamp(new Date())
      .setFooter({ text: "PS99 Stock · BIG Games RAP data" });

    embed.addFields(
      batch.map((notice) => ({
        name: cleanText(notice.itemName, 256),
        value: [
          `**${notice.previousValue.toLocaleString("en-US")}** → **${notice.currentValue.toLocaleString("en-US")}** diamonds`,
          `Category: ${cleanText(notice.category, 80)}`,
        ].join("\n"),
      })),
    );

    return embed;
  });
}

export class WatchlistNotifier {
  constructor(
    private readonly store: WatchlistStore,
    private readonly delivery: WatchlistDeliveryAdapter,
  ) {}

  async notifyCatalogChanges(
    changes: readonly ItemChange[],
  ): Promise<WatchlistDeliveryResult> {
    const directNotices = new Map<string, Map<string, CatalogNotice>>();
    const channelNotices = new Map<string, Map<string, CatalogNotice>>();

    for (const change of changes) {
      const subscribers = this.store.getTrackedSubscribersForItem(change.configName);
      const noticeId = [
        change.version,
        change.collection,
        change.change,
        change.configName,
      ].join("\u0000");

      for (const subscriber of subscribers) {
        const resolvedCollection = resolveMetricCollection(
          subscriber.category,
          [change.collection],
        );

        // Only notify when the category-to-collection mapping is explicit.
        if (resolvedCollection !== change.collection) continue;

        const notice: CatalogNotice = {
          id: noticeId,
          itemName: subscriber.itemName,
          collection: change.collection,
          action: change.change === "added" ? "Added" : "Updated",
          version: change.version,
        };

        this.addNotice(directNotices, subscriber.userId, notice);
        if (subscriber.channelId) {
          this.addNotice(channelNotices, subscriber.channelId, notice);
        }
      }
    }

    return this.deliver(
      directNotices,
      channelNotices,
      createCatalogEmbeds,
    );
  }

  async notifyRapChanges(
    changes: readonly RapWatchChange[],
  ): Promise<WatchlistDeliveryResult> {
    const directNotices = new Map<string, Map<string, RapNotice>>();
    const channelNotices = new Map<string, Map<string, RapNotice>>();

    for (const change of changes) {
      const notice: RapNotice = {
        id: change.itemKey,
        itemName: change.itemName,
        category: change.category,
        previousValue: change.previousValue,
        currentValue: change.currentValue,
      };

      this.addNotice(directNotices, change.userId, notice);
      if (change.channelId) {
        this.addNotice(channelNotices, change.channelId, notice);
      }
    }

    return this.deliver(directNotices, channelNotices, createRapEmbeds);
  }

  private addNotice<T extends { id: string }>(
    groups: Map<string, Map<string, T>>,
    groupId: string,
    notice: T,
  ): void {
    let notices = groups.get(groupId);
    if (!notices) {
      notices = new Map<string, T>();
      groups.set(groupId, notices);
    }
    notices.set(notice.id, notice);
  }

  private async deliver<T>(
    directNotices: Map<string, Map<string, T>>,
    channelNotices: Map<string, Map<string, T>>,
    buildEmbeds: (notices: readonly T[]) => EmbedBuilder[],
  ): Promise<WatchlistDeliveryResult> {
    let directMessagesSent = 0;
    let channelMessagesSent = 0;

    for (const [userId, groupedNotices] of directNotices) {
      for (const embed of buildEmbeds([...groupedNotices.values()])) {
        try {
          await this.delivery.sendDirectMessage(userId, {
            embeds: [embed],
            allowedMentions: { parse: [] },
          });
          directMessagesSent += 1;
        } catch (error) {
          console.warn(
            `[Watchlist] Could not DM member ${userId}:`,
            error instanceof Error ? error.message : error,
          );
        }
      }
    }

    for (const [channelId, groupedNotices] of channelNotices) {
      for (const embed of buildEmbeds([...groupedNotices.values()])) {
        try {
          await this.delivery.sendChannelMessage(channelId, {
            embeds: [embed],
            allowedMentions: { parse: [] },
          });
          channelMessagesSent += 1;
        } catch (error) {
          console.warn(
            `[Watchlist] Could not send to channel ${channelId}:`,
            error instanceof Error ? error.message : error,
          );
        }
      }
    }

    return { directMessagesSent, channelMessagesSent };
  }
}
