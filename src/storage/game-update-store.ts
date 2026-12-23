import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ItemChangesPage } from "../lib/big-games-api.js";

export type ItemChange = ItemChangesPage["changes"][number];

export interface PendingItemChange extends ItemChange {}

export const DEFAULT_DATABASE_PATH = "./data/ps99-stock.sqlite";

const MONITOR_NAME = "item-changes";

export interface GameUpdateStoreOptions {
  databasePath?: string;
}

export class GameUpdateStore {
  private readonly database: DatabaseSync;

  constructor(options: GameUpdateStoreOptions = {}) {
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
      CREATE TABLE IF NOT EXISTS monitor_cursors (
        name TEXT PRIMARY KEY,
        version INTEGER NOT NULL CHECK (version >= 0),
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS item_changes (
        version INTEGER NOT NULL CHECK (version >= 0),
        collection TEXT NOT NULL,
        change_type TEXT NOT NULL CHECK (change_type IN ('added', 'changed')),
        config_name TEXT NOT NULL,
        display_name TEXT NOT NULL,
        category TEXT,
        rarity TEXT,
        data_url TEXT NOT NULL,
        icon_url TEXT,
        published_at TEXT,
        imported_at TEXT,
        first_seen_at TEXT NOT NULL,
        PRIMARY KEY (version, collection, change_type, config_name)
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_item_changes_version
        ON item_changes (version);

      CREATE INDEX IF NOT EXISTS idx_item_changes_collection
        ON item_changes (collection, version);
    `);

    this.applyNotificationMigration();
  }

  private applyNotificationMigration(): void {
    const columns = this.database
      .prepare("PRAGMA table_info(item_changes)")
      .all() as Array<{ name: string }>;
    const columnNames = new Set(columns.map((column) => column.name));

    if (!columnNames.has("notification_status")) {
      this.database.exec(`
        ALTER TABLE item_changes
        ADD COLUMN notification_status TEXT NOT NULL DEFAULT 'suppressed'
        CHECK (notification_status IN ('pending', 'sent', 'suppressed'));
      `);
    }

    if (!columnNames.has("notified_at")) {
      this.database.exec(
        "ALTER TABLE item_changes ADD COLUMN notified_at TEXT;",
      );
    }

    if (!columnNames.has("discord_message_id")) {
      this.database.exec(
        "ALTER TABLE item_changes ADD COLUMN discord_message_id TEXT;",
      );
    }

    this.database.exec(`
      CREATE INDEX IF NOT EXISTS idx_item_changes_notification
        ON item_changes (notification_status, version);
    `);
  }

  getLastSeenVersion(): number | null {
    const row = this.database
      .prepare("SELECT version FROM monitor_cursors WHERE name = ?")
      .get(MONITOR_NAME) as { version: number | bigint } | undefined;

    if (!row) {
      return null;
    }

    const version = Number(row.version);

    if (!Number.isSafeInteger(version) || version < 0) {
      throw new Error("Stored game-update cursor is invalid.");
    }

    return version;
  }

  getChangeCount(): number {
    const row = this.database
      .prepare("SELECT COUNT(*) AS count FROM item_changes")
      .get() as { count: number | bigint };

    return Number(row.count);
  }

  getPendingChanges(limit = 10): PendingItemChange[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new RangeError("limit must be between 1 and 100.");
    }

    return this.database
      .prepare(`
        SELECT
          version,
          published_at AS publishedAt,
          imported_at AS importedAt,
          collection,
          change_type AS change,
          config_name AS configName,
          display_name AS displayName,
          category,
          rarity,
          data_url AS data,
          icon_url AS icon
        FROM item_changes
        WHERE notification_status = 'pending'
        ORDER BY version ASC, collection ASC, change_type ASC, config_name ASC
        LIMIT ?
      `)
      .all(limit) as PendingItemChange[];
  }

  markChangesNotified(
    changes: readonly ItemChange[],
    discordMessageId: string,
  ): number {
    if (!discordMessageId.trim()) {
      throw new TypeError("discordMessageId must not be empty.");
    }

    if (changes.length === 0) {
      return 0;
    }

    this.database.exec("BEGIN IMMEDIATE;");

    try {
      const update = this.database.prepare(`
        UPDATE item_changes
        SET
          notification_status = 'sent',
          notified_at = ?,
          discord_message_id = ?
        WHERE
          version = ?
          AND collection = ?
          AND change_type = ?
          AND config_name = ?
          AND notification_status = 'pending'
      `);

      const notifiedAt = new Date().toISOString();
      let updatedCount = 0;

      for (const change of changes) {
        const result = update.run(
          notifiedAt,
          discordMessageId,
          change.version,
          change.collection,
          change.change,
          change.configName,
        );
        updatedCount += Number(result.changes);
      }

      this.database.exec("COMMIT;");
      return updatedCount;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK;");
      } catch {
        // Preserve the original error if rollback itself fails.
      }

      throw error;
    }
  }

  /**
   * Save all rows and the new cursor in one transaction.
   * The initial import is silently baselined to avoid announcing old history.
   */
  commitPoll(
    expectedVersion: number | null,
    latestVersion: number | null,
    changes: readonly ItemChange[],
    suppressNotifications = false,
  ): number {
    if (expectedVersion !== null) {
      this.assertVersion(expectedVersion, "expectedVersion");
    }

    if (latestVersion !== null) {
      this.assertVersion(latestVersion, "latestVersion");

      if (expectedVersion !== null && latestVersion < expectedVersion) {
        throw new RangeError("latestVersion cannot be older than the saved cursor.");
      }
    }

    if (latestVersion === null && changes.length > 0) {
      throw new Error("Cannot commit item changes without a latestVersion.");
    }

    if (
      latestVersion !== null &&
      changes.some((change) => change.version > latestVersion)
    ) {
      throw new Error("A change row is newer than latestVersion.");
    }

    let transactionStarted = false;

    try {
      this.database.exec("BEGIN IMMEDIATE;");
      transactionStarted = true;

      const currentVersion = this.getLastSeenVersion();

      if (currentVersion !== expectedVersion) {
        throw new Error(
          `Game-update cursor changed during polling (expected ${String(expectedVersion)}, found ${String(currentVersion)}).`,
        );
      }

      const insertChange = this.database.prepare(`
        INSERT OR IGNORE INTO item_changes (
          version,
          collection,
          change_type,
          config_name,
          display_name,
          category,
          rarity,
          data_url,
          icon_url,
          published_at,
          imported_at,
          first_seen_at,
          notification_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const firstSeenAt = new Date().toISOString();
      const notificationStatus = suppressNotifications ? "suppressed" : "pending";
      let insertedCount = 0;

      for (const change of changes) {
        const result = insertChange.run(
          change.version,
          change.collection,
          change.change,
          change.configName,
          change.displayName,
          change.category,
          change.rarity,
          change.data,
          change.icon,
          change.publishedAt,
          change.importedAt,
          firstSeenAt,
          notificationStatus,
        );

        insertedCount += Number(result.changes);
      }

      if (latestVersion !== null) {
        this.database
          .prepare(`
            INSERT INTO monitor_cursors (name, version, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(name) DO UPDATE SET
              version = excluded.version,
              updated_at = excluded.updated_at
          `)
          .run(MONITOR_NAME, latestVersion, new Date().toISOString());
      }

      this.database.exec("COMMIT;");
      transactionStarted = false;

      return insertedCount;
    } catch (error) {
      if (transactionStarted) {
        try {
          this.database.exec("ROLLBACK;");
        } catch {
          // Preserve the original error if rollback itself fails.
        }
      }

      throw error;
    }
  }

  close(): void {
    this.database.close();
  }

  private assertVersion(value: number, label: string): void {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${label} must be a non-negative safe integer.`);
    }
  }
}
