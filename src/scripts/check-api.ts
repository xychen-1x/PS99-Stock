import {
  BigGamesApiClient,
  BigGamesApiError,
  type BigGamesApiResponseInfo,
} from "../lib/big-games-api.js";
import { parseRapMetrics } from "../services/rap-search.js";
import { parseLeaderboards } from "../services/leaderboard-search.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array.`);
  }

  return value;
}

function validateMetricRows(value: unknown, label: string): number {
  const rows = requireArray(value, label);

  if (rows.length > 0) {
    const sample = rows[0];

    if (
      !isRecord(sample) ||
      typeof sample.category !== "string" ||
      !isRecord(sample.configData) ||
      typeof sample.value !== "number" ||
      !Number.isFinite(sample.value)
    ) {
      throw new Error(`${label} contains an invalid metric record.`);
    }
  }

  return rows.length;
}

let latestReleaseVersion: number | undefined;
let merchantsListed = false;

function createResponseCapture() {
  let current: BigGamesApiResponseInfo | undefined;

  return {
    reset(): void {
      current = undefined;
    },
    set(info: BigGamesApiResponseInfo): void {
      current = info;
    },
    read(): BigGamesApiResponseInfo | undefined {
      return current;
    },
  };
}

const responseCapture = createResponseCapture();

const api = new BigGamesApiClient({
  onResponse(info) {
    responseCapture.set(info);
  },
});

interface DiagnosticCheck {
  name: string;
  run: () => Promise<string | null>;
}

interface CheckOutcome {
  passed: boolean;
  skipped: boolean;
  shouldStop: boolean;
}

const checks: DiagnosticCheck[] = [
  {
    name: "Collections index",
    run: async () => {
      const data: unknown = await api.getCollections();
      const collections = requireArray(data, "Collections");

      if (
        !collections.every(
          (name) => typeof name === "string" && name.trim().length > 0,
        )
      ) {
        throw new Error("Collections contains an invalid collection name.");
      }

      merchantsListed = collections.includes("Merchants");

      return merchantsListed
        ? `${collections.length} collection names; Merchants is listed`
        : `${collections.length} collection names; Merchants is not listed (optional check)`;
    },
  },
  {
    name: "Merchants collection metadata",
    run: async () => {
      if (!merchantsListed) {
        return null;
      }

      const data: unknown = await api.getCollection("Merchants");
      const records = requireArray(data, "Merchants collection");

      if (records.length > 0) {
        const sample = records[0];

        if (!isRecord(sample) || typeof sample.configName !== "string") {
          throw new Error(
            "Merchants collection contains an invalid configuration record.",
          );
        }
      }

      return `${records.length} configuration records; metadata only, not live stock`;
    },
  },
  {
    name: "Exists data",
    run: async () => {
      const data: unknown = await api.getExists();
      const count = validateMetricRows(data, "Exists data");
      return `${count} metric records`;
    },
  },
  {
    name: "RAP data",
    run: async () => {
      const data: unknown = await api.getRap();
      const count = parseRapMetrics(data).length;
      return `${count} metric records; all RAP records validated`;
    },
  },
  {
    name: "Release feed",
    run: async () => {
      const data: unknown = await api.getReleases(1, 1);

      if (
        !isRecord(data) ||
        !Array.isArray(data.releases) ||
        typeof data.total !== "number" ||
        typeof data.page !== "number" ||
        typeof data.pageSize !== "number"
      ) {
        throw new Error("Release feed returned an invalid page structure.");
      }

      if (data.releases.length > 1) {
        throw new Error("Release feed ignored the pageSize=1 limit.");
      }

      if (data.releases.length > 0) {
        const latest = data.releases[0];

        if (
          !isRecord(latest) ||
          typeof latest.version !== "number" ||
          typeof latest.added !== "number" ||
          typeof latest.changed !== "number" ||
          !isRecord(latest.collections)
        ) {
          throw new Error("Release feed contains an invalid release summary.");
        }

        latestReleaseVersion = latest.version;
      }

      return `${data.releases.length} release on page; ${data.total} total`;
    },
  },
  {
    name: "Latest release detail",
    run: async () => {
      if (latestReleaseVersion === undefined) {
        return null;
      }

      const data: unknown = await api.getRelease(latestReleaseVersion);

      if (
        !isRecord(data) ||
        typeof data.version !== "number" ||
        !isRecord(data.collections)
      ) {
        throw new Error("Latest release returned an invalid detail structure.");
      }

      let itemCount = 0;

      for (const [collectionName, collection] of Object.entries(
        data.collections,
      )) {
        if (
          !isRecord(collection) ||
          !Array.isArray(collection.added) ||
          !Array.isArray(collection.changed)
        ) {
          throw new Error(
            `Release collection "${collectionName}" has an invalid structure.`,
          );
        }

        itemCount += collection.added.length + collection.changed.length;
      }

      return `version ${data.version}; ${Object.keys(data.collections).length} collections; ${itemCount} item changes`;
    },
  },
  {
    name: "In-game leaderboard index",
    run: async () => {
      const data: unknown = await api.getLeaderboards();
      const parsed = parseLeaderboards(data);
      return parsed.leaderboards.length + " board metadata records";
    },
  },
  {
    name: "Incremental item changes",
    run: async () => {
      // One result row keeps this smoke test small while exercising the
      // documented since=0 catch-up query.
      const data: unknown = await api.getItemChanges(0, 1, 1);

      if (
        !isRecord(data) ||
        !isRecord(data.since) ||
        typeof data.since.version !== "number" ||
        (data.latestVersion !== null &&
          typeof data.latestVersion !== "number") ||
        !Array.isArray(data.changes) ||
        typeof data.total !== "number" ||
        typeof data.page !== "number" ||
        typeof data.pageSize !== "number" ||
        typeof data.hasMore !== "boolean"
      ) {
        throw new Error("Item changes endpoint returned an invalid page structure.");
      }

      if (data.changes.length > 1) {
        throw new Error("Item changes endpoint ignored the pageSize=1 limit.");
      }

      if (data.changes.length > 0) {
        const firstChange = data.changes[0];

        if (
          !isRecord(firstChange) ||
          typeof firstChange.version !== "number" ||
          (firstChange.change !== "added" &&
            firstChange.change !== "changed") ||
          typeof firstChange.configName !== "string"
        ) {
          throw new Error("Item changes contains an invalid change record.");
        }
      }

      return `${data.changes.length} change on page; ${data.total} total`;
    },
  },
];

async function runCheck(
  check: DiagnosticCheck,
): Promise<CheckOutcome> {
  responseCapture.reset();
  const startedAt = Date.now();

  try {
    const detail = await check.run();
    const elapsedMs = Date.now() - startedAt;

    if (detail === null) {
      console.log(`[SKIP] ${check.name} — required data or prerequisite is unavailable.`);
      return { passed: true, skipped: true, shouldStop: false };
    }

    const responseInfo = responseCapture.read();
    const responseSummary = responseInfo
      ? `HTTP ${responseInfo.statusCode}, response ${responseInfo.durationMs} ms`
      : "no HTTP response recorded";

    console.log(
      `[PASS] ${check.name} | ${responseSummary} | ${elapsedMs} ms total | ${detail}`,
    );

    return { passed: true, skipped: false, shouldStop: false };
  } catch (error) {
    const elapsedMs = Date.now() - startedAt;
    const responseInfo = responseCapture.read();
    const statusCode =
      responseInfo?.statusCode ??
      (error instanceof BigGamesApiError ? error.statusCode : undefined);
    const responseSummary =
      statusCode === undefined ? "no HTTP response" : `HTTP ${statusCode}`;
    const message =
      error instanceof Error ? error.message : "Unknown diagnostic error";

    console.error(
      `[FAIL] ${check.name} | ${responseSummary} | ${elapsedMs} ms total | ${message}`,
    );

    if (
      error instanceof BigGamesApiError &&
      error.retryAfterMs !== undefined
    ) {
      console.error(
        `       Retry after approximately ${Math.ceil(error.retryAfterMs / 1_000)} seconds.`,
      );
    }

    // Stop after a network failure, rate limit, or server error. Retrying
    // other endpoints in those conditions would add load without useful data.
    const shouldStop =
      statusCode === undefined || statusCode === 429 || statusCode >= 500;

    return { passed: false, skipped: false, shouldStop };
  }
}

async function main(): Promise<void> {
  console.log("BIG Games PS99 public API diagnostic");
  console.log("No Discord token is required. Requests run sequentially.");
  console.log("");

  let passed = 0;
  let failed = 0;
  let skipped = 0;

  for (let index = 0; index < checks.length; index += 1) {
    const outcome = await runCheck(checks[index]!);

    if (outcome.skipped) {
      skipped += 1;
    } else if (outcome.passed) {
      passed += 1;
    } else {
      failed += 1;
    }

    if (outcome.shouldStop) {
      const remaining = checks.length - index - 1;
      skipped += remaining;

      if (remaining > 0) {
        console.error(
          `Stopping early to avoid unnecessary requests. ${remaining} remaining check(s) not run.`,
        );
      }

      break;
    }
  }

  console.log("");
  console.log(
    `Diagnostic summary: ${passed} passed, ${failed} failed, ${skipped} skipped.`,
  );
  console.log(
    "Note: successful merchant metadata access does not confirm live merchant inventory or live event-shop stock.",
  );

  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(
    "Unexpected diagnostic failure:",
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
});
