import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const MAX_TRACKED_ITEMS_PER_MEMBER = 20;

export interface TrackedItemInput {
  guildId: string;
  userId: string;
  itemKey: string;
  itemId: string;
  category: string;
  itemName: string;
}

export interface TrackedItem extends TrackedItemInput {
  createdAt: string;
}

export interface WatchlistSubscriber extends TrackedItem {
  channelId: string | null;
}

export interface RapSnapshotInput {
  itemKey: string;
  itemId: string;
  category: string;
  itemName: string;
  value: number;
}

export interface RapWatchChange extends WatchlistSubscriber {
  previousValue: number;
  currentValue: number;
}

type TrackResult = "added" | "already-tracked" | "limit-reached";

export interface WatchlistStoreOptions {
  databasePath?: string;
}

const DEFAULT_DATABASE_PATH = "./data/ps99-stock.sqlite";

export class WatchlistStore {
  private readonly database: DatabaseSync;

  constructor(options: WatchlistStoreOptions = {}) {
    const configuredPath =
      options.databasePath ?? process.env.DATABASE_PATH?.trim() ?? "";
    const databasePath = configuredPath || DEFAULT_DATABASE_PATH;

    if (databasePath === ":memory:") {
      this.database = new DatabaseSync(databasePath);
    } else {
      const absolutePath = resolve(databasePath);
      mkdirSync(dirname(absolutePath), { recursive: true });
      this.database = new DatabaseSync(absolutePath);
    }

    this.database.exec("PRAGMA foreign_keys = ON;");
    this.database.exec("PRAGMA busy_timeout = 5000;");

    if (databasePath !== ":memory:") {
      this.database.exec("PRAGMA journal_mode = WAL;");
    }

    this.database.exec(`
      CREATE TABLE IF NOT EXISTS tracked_items (
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        item_key TEXT NOT NULL,
        item_id TEXT NOT NULL,
        category TEXT NOT NULL,
        item_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (guild_id, user_id, item_key)
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_tracked_items_lookup
        ON tracked_items (item_id, category);

      CREATE INDEX IF NOT EXISTS idx_tracked_items_member
        ON tracked_items (guild_id, user_id, created_at);

      CREATE TABLE IF NOT EXISTS tracking_channels (
        guild_id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS rap_snapshots (
        item_key TEXT PRIMARY KEY,
        item_id TEXT NOT NULL,
        category TEXT NOT NULL,
        item_name TEXT NOT NULL,
        value REAL NOT NULL CHECK (value >= 0),
        updated_at TEXT NOT NULL
      ) STRICT;
    `);
  }

  addTrackedItem(input: TrackedItemInput): TrackResult {
    this.validateTrackedItem(input);
    this.database.exec("BEGIN IMMEDIATE;");

    try {
      const existing = this.database
        .prepare(`
          SELECT 1 AS found
          FROM tracked_items
          WHERE guild_id = ? AND user_id = ? AND item_key = ?
        `)
        .get(input.guildId, input.userId, input.itemKey);

      if (existing) {
        this.database.exec("COMMIT;");
        return "already-tracked";
      }

      const countRow = this.database
        .prepare(`
          SELECT COUNT(*) AS count
          FROM tracked_items
          WHERE guild_id = ? AND user_id = ?
        `)
        .get(input.guildId, input.userId) as { count: number | bigint };

      if (Number(countRow.count) >= MAX_TRACKED_ITEMS_PER_MEMBER) {
        this.database.exec("COMMIT;");
        return "limit-reached";
      }

      this.database
        .prepare(`
          INSERT INTO tracked_items (
            guild_id, user_id, item_key, item_id, category, item_name, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.guildId,
          input.userId,
          input.itemKey,
          input.itemId,
          input.category,
          input.itemName,
          new Date().toISOString(),
        );

      this.database.exec("COMMIT;");
      return "added";
    } catch (error) {
      try {
        this.database.exec("ROLLBACK;");
      } catch {
        // Preserve the original database error.
      }
      throw error;
    }
  }

  removeTrackedItem(
    guildId: string,
    userId: string,
    itemKey: string,
  ): boolean {
    this.validateIdentity(guildId, "guildId");
    this.validateIdentity(userId, "userId");
    this.validateItemKey(itemKey);

    const result = this.database
      .prepare(`
        DELETE FROM tracked_items
        WHERE guild_id = ? AND user_id = ? AND item_key = ?
      `)
      .run(guildId, userId, itemKey);

    return Number(result.changes) > 0;
  }

  listTrackedItems(guildId: string, userId: string): TrackedItem[] {
    this.validateIdentity(guildId, "guildId");
    this.validateIdentity(userId, "userId");

    const rows = this.database
      .prepare(`
        SELECT
          guild_id AS guildId,
          user_id AS userId,
          item_key AS itemKey,
          item_id AS itemId,
          category,
          item_name AS itemName,
          created_at AS createdAt
        FROM tracked_items
        WHERE guild_id = ? AND user_id = ?
        ORDER BY item_name COLLATE NOCASE ASC, category COLLATE NOCASE ASC
      `)
      .all(guildId, userId) as unknown as TrackedItem[];

    return rows;
  }

  setTrackingChannel(guildId: string, channelId: string): void {
    this.validateIdentity(guildId, "guildId");
    this.validateIdentity(channelId, "channelId");

    this.database
      .prepare(`
        INSERT INTO tracking_channels (guild_id, channel_id, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET
          channel_id = excluded.channel_id,
          updated_at = excluded.updated_at
      `)
      .run(guildId, channelId, new Date().toISOString());
  }

  getTrackedSubscribersForItem(itemId: string): WatchlistSubscriber[] {
    this.validateIdentity(itemId, "itemId");

    return this.database
      .prepare(`
        SELECT
          t.guild_id AS guildId,
          t.user_id AS userId,
          t.item_key AS itemKey,
          t.item_id AS itemId,
          t.category,
          t.item_name AS itemName,
          t.created_at AS createdAt,
          c.channel_id AS channelId
        FROM tracked_items AS t
        LEFT JOIN tracking_channels AS c ON c.guild_id = t.guild_id
        WHERE t.item_id = ? COLLATE NOCASE
        ORDER BY t.guild_id, t.user_id
      `)
      .all(itemId) as unknown as WatchlistSubscriber[];
  }

  recordRapSnapshots(snapshots: readonly RapSnapshotInput[]): RapWatchChange[] {
    for (const snapshot of snapshots) {
      this.validateSnapshot(snapshot);
    }

    const changes: RapWatchChange[] = [];
    const seenKeys = new Set<string>();
    this.database.exec("BEGIN IMMEDIATE;");

    try {
      const readPrevious = this.database.prepare(
        "SELECT value FROM rap_snapshots WHERE item_key = ?",
      );
      const readSubscribers = this.database.prepare(`
        SELECT
          t.guild_id AS guildId,
          t.user_id AS userId,
          t.item_key AS itemKey,
          t.item_id AS itemId,
          t.category,
          t.item_name AS itemName,
          t.created_at AS createdAt,
          c.channel_id AS channelId
        FROM tracked_items AS t
        LEFT JOIN tracking_channels AS c ON c.guild_id = t.guild_id
        WHERE t.item_key = ?
        ORDER BY t.guild_id, t.user_id
      `);
      const upsert = this.database.prepare(`
        INSERT INTO rap_snapshots (
          item_key, item_id, category, item_name, value, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_key) DO UPDATE SET
          item_id = excluded.item_id,
          category = excluded.category,
          item_name = excluded.item_name,
          value = excluded.value,
          updated_at = excluded.updated_at
        WHERE
          rap_snapshots.item_id <> excluded.item_id OR
          rap_snapshots.category <> excluded.category OR
          rap_snapshots.item_name <> excluded.item_name OR
          rap_snapshots.value <> excluded.value
      `);

      const updatedAt = new Date().toISOString();

      for (const snapshot of snapshots) {
        if (seenKeys.has(snapshot.itemKey)) continue;
        seenKeys.add(snapshot.itemKey);

        const previous = readPrevious.get(snapshot.itemKey) as
          | { value: number }
          | undefined;

        if (previous && previous.value !== snapshot.value) {
          const subscribers = readSubscribers.all(
            snapshot.itemKey,
          ) as unknown as WatchlistSubscriber[];

          for (const subscriber of subscribers) {
            changes.push({
              ...subscriber,
              previousValue: previous.value,
              currentValue: snapshot.value,
            });
          }
        }

        upsert.run(
          snapshot.itemKey,
          snapshot.itemId,
          snapshot.category,
          snapshot.itemName,
          snapshot.value,
          updatedAt,
        );
      }

      this.database.exec("COMMIT;");
      return changes;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK;");
      } catch {
        // Preserve the original database error.
      }
      throw error;
    }
  }

  close(): void {
    this.database.close();
  }

  private validateTrackedItem(input: TrackedItemInput): void {
    this.validateIdentity(input.guildId, "guildId");
    this.validateIdentity(input.userId, "userId");
    this.validateIdentity(input.itemId, "itemId");
    this.validateIdentity(input.category, "category");
    this.validateIdentity(input.itemName, "itemName");
    this.validateItemKey(input.itemKey);
  }

  private validateSnapshot(snapshot: RapSnapshotInput): void {
    this.validateItemKey(snapshot.itemKey);
    this.validateIdentity(snapshot.itemId, "itemId");
    this.validateIdentity(snapshot.category, "category");
    this.validateIdentity(snapshot.itemName, "itemName");

    if (!Number.isFinite(snapshot.value) || snapshot.value < 0) {
      throw new RangeError("RAP snapshot value must be a non-negative finite number.");
    }
  }

  private validateIdentity(value: string, label: string): void {
    if (typeof value !== "string" || value.trim().length === 0 || value.length > 200) {
      throw new TypeError(`${label} must be a non-empty string of at most 200 characters.`);
    }
  }

  private validateItemKey(itemKey: string): void {
    if (!/^[a-f0-9]{64}$/.test(itemKey)) {
      throw new TypeError("itemKey must be a 64-character hexadecimal key.");
    }
  }
}
