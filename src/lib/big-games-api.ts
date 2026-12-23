export interface BigGamesApiResponseInfo {
  path: string;
  statusCode: number;
  durationMs: number;
}

export interface BigGamesApiClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
  defaultCacheTtlMs?: number;
  minRequestIntervalMs?: number;
  onResponse?: (info: BigGamesApiResponseInfo) => void;
}

export interface CollectionQuery {
  configName?: string;
  category?: string;
  changedSince?: string | number;
}

export interface CollectionEntry {
  configName: string;
  category?: string;
  configData?: Record<string, unknown>;
  dateCreated?: string | null;
  dateModified?: string | null;
  collection?: string;
  [key: string]: unknown;
}

export interface ItemMetric {
  category: string;
  configData: Record<string, unknown>;
  value: number;
}

export interface ReleaseCollectionSummary {
  added: number;
  changed: number;
}

interface ReleaseBase {
  version: number;
  publishedAt: string | null;
  importedAt: string | null;
  added: number;
  changed: number;
}

export interface ReleaseSummary extends ReleaseBase {
  collections: Record<string, ReleaseCollectionSummary>;
}

export interface ReleaseItemChange {
  configName: string;
  displayName: string;
  category: string | null;
  rarity: string | null;
  data: string;
  icon: string | null;
  changes?: Array<{
    path: Array<string | number>;
    before?: unknown;
    after?: unknown;
  }> | null;
  more?: number;
}

export interface ReleaseDetail extends ReleaseBase {
  previous: number | null;
  next: number | null;
  collections: Record<
    string,
    {
      added: ReleaseItemChange[];
      changed: ReleaseItemChange[];
    }
  >;
}

export interface ReleasesPage {
  releases: ReleaseSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ItemChangesPage {
  since: { version: number } | { time: string };
  latestVersion: number | null;
  changes: Array<{
    version: number;
    publishedAt: string | null;
    importedAt: string | null;
    collection: string;
    change: "added" | "changed";
    configName: string;
    displayName: string;
    category: string | null;
    rarity: string | null;
    data: string;
    icon: string | null;
  }>;
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export type PublicPlayerViewKey = "profile" | "inventory";

export interface PublicPlayerViewEnvelope {
  available: boolean;
  reason?: string;
  isStale?: boolean;
  fetchedAt?: string | null;
  data?: unknown;
}

export interface PublicPlayerResponse {
  account: {
    robloxUserId: string;
    username: string;
    displayName: string | null;
    publicViews: Record<string, boolean>;
  };
  views?: Partial<Record<PublicPlayerViewKey, PublicPlayerViewEnvelope>>;
}

export interface LeaderboardMeta {
  id: string;
  state: "live" | "ended" | "final" | "inactive";
  scoringEndsAt: number | null;
  listSize: number | null;
  codec: string | null;
  live: { updatedAt: number | null } | null;
  final: {
    endedAt: number | null;
    capturedAt: number | null;
    entries: number | null;
    rewardedThroughRank: number | null;
  } | null;
}

export interface LeaderboardsResponse {
  leaderboards: LeaderboardMeta[];
}

export interface LeaderboardEntry {
  Rank: number;
  UserID: number | null;
  Name: string | null;
  DisplayName: string | null;
  Value: number;
  RewardTier?: number | null;
}

export interface LeaderboardPage {
  leaderboard: LeaderboardMeta;
  source: "live" | "final";
  updatedAt: number | null;
  total: number;
  page: number;
  pageSize: number;
  entries: LeaderboardEntry[];
}

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

export class BigGamesApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "BigGamesApiError";
  }
}

const DEFAULT_BASE_URL = "https://ps99.biggamesapi.io";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CACHE_TTL_MS = 60_000;
const RAP_CACHE_TTL_MS = 4 * 60 * 60 * 1_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1_000;
  }

  const retryAt = Date.parse(value);
  return Number.isNaN(retryAt) ? undefined : Math.max(0, retryAt - Date.now());
}

/**
 * Minimal client for the documented, unauthenticated BIG Games PS99 endpoints.
 *
 * Successful responses are cached in memory. RAP follows the provider's
 * documented four-hour cache window; other endpoints default to 60 seconds.
 */
export class BigGamesApiClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly defaultCacheTtlMs: number;
  private readonly minRequestIntervalMs: number;
  private readonly onResponse:
    | ((info: BigGamesApiResponseInfo) => void)
    | undefined;
  private requestQueue: Promise<void> = Promise.resolve();
  private lastRequestStartedAt = 0;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(options: BigGamesApiClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.defaultCacheTtlMs =
      options.defaultCacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.minRequestIntervalMs = options.minRequestIntervalMs ?? 700;
    this.onResponse = options.onResponse;

    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new RangeError("timeoutMs must be a positive number.");
    }

    if (
      !Number.isFinite(this.defaultCacheTtlMs) ||
      this.defaultCacheTtlMs < 0
    ) {
      throw new RangeError("defaultCacheTtlMs must be zero or greater.");
    }

    if (
      !Number.isFinite(this.minRequestIntervalMs) ||
      this.minRequestIntervalMs < 0
    ) {
      throw new RangeError("minRequestIntervalMs must be zero or greater.");
    }
  }

  async getCollections(): Promise<string[]> {
    return this.get<string[]>("/api/collections");
  }

  async getCollection(
    collectionName: string,
    query: CollectionQuery = {},
  ): Promise<CollectionEntry[]> {
    if (!collectionName.trim()) {
      throw new TypeError("collectionName must not be empty.");
    }

    return this.get<CollectionEntry[]>(
      `/api/collection/${encodeURIComponent(collectionName)}`,
      {
        configName: query.configName,
        category: query.category,
        changedSince: query.changedSince,
      },
    );
  }

  async getExists(): Promise<ItemMetric[]> {
    return this.get<ItemMetric[]>("/api/exists");
  }

  async getRap(): Promise<ItemMetric[]> {
    return this.get<ItemMetric[]>("/api/rap", {}, RAP_CACHE_TTL_MS);
  }

  async getReleases(
    page = 1,
    pageSize = 20,
  ): Promise<ReleasesPage> {
    this.validatePagination(page, pageSize, 100);

    return this.get<ReleasesPage>("/v1/releases", {
      page,
      pageSize,
    });
  }

  async getRelease(version: number | "latest"): Promise<ReleaseDetail> {
    if (version !== "latest" && (!Number.isInteger(version) || version < 0)) {
      throw new RangeError("version must be a non-negative integer or latest.");
    }

    return this.get<ReleaseDetail>(
      `/v1/releases/${encodeURIComponent(String(version))}`,
    );
  }

  async getItemChanges(
    since: number | string,
    page = 1,
    pageSize = 500,
  ): Promise<ItemChangesPage> {
    if (
      (typeof since === "number" && (!Number.isInteger(since) || since < 0)) ||
      (typeof since === "string" && since.trim().length === 0)
    ) {
      throw new TypeError("since must be a non-negative version or date string.");
    }

    this.validatePagination(page, pageSize, 1_000);

    return this.get<ItemChangesPage>("/v1/items/changes", {
      since,
      page,
      pageSize,
    });
  }

  async getPublicPlayer(
    slug: string,
    include: readonly PublicPlayerViewKey[],
  ): Promise<PublicPlayerResponse> {
    const normalizedSlug = slug.trim();
    if (!/^[A-Za-z0-9_]{1,64}$/.test(normalizedSlug)) {
      throw new TypeError("Player must be a Roblox username or numeric user ID.");
    }

    const allowedViews = new Set<PublicPlayerViewKey>(["profile", "inventory"]);
    const uniqueViews = [...new Set(include)];
    if (
      uniqueViews.length === 0 ||
      uniqueViews.some((view) => !allowedViews.has(view))
    ) {
      throw new TypeError("At least one supported public player view is required.");
    }

    return this.get<PublicPlayerResponse>(
      `/v1/players/${encodeURIComponent(normalizedSlug)}`,
      { include: uniqueViews.join(",") },
      5 * 60 * 1_000,
    );
  }

  async getLeaderboards(forceRefresh = false): Promise<LeaderboardsResponse> {
    return this.get<LeaderboardsResponse>(
      "/v1/leaderboards",
      {},
      60 * 1_000,
      forceRefresh,
    );
  }

  async getLeaderboard(
    id: string,
    page = 1,
    pageSize = 10,
    source?: "live" | "final",
  ): Promise<LeaderboardPage> {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(id)) {
      throw new TypeError("Leaderboard ID contains unsupported characters.");
    }
    this.validatePagination(page, pageSize, 100);

    return this.get<LeaderboardPage>(
      `/v1/leaderboards/${encodeURIComponent(id)}`,
      { page, pageSize, source },
      60 * 1_000,
    );
  }

  clearCache(): void {
    this.cache.clear();
  }

  private validatePagination(
    page: number,
    pageSize: number,
    maxPageSize: number,
  ): void {
    if (!Number.isInteger(page) || page < 1) {
      throw new RangeError("page must be a positive integer.");
    }

    if (
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > maxPageSize
    ) {
      throw new RangeError(`pageSize must be between 1 and ${maxPageSize}.`);
    }
  }

  private async get<T>(
    path: string,
    query: Record<string, string | number | undefined> = {},
    cacheTtlMs = this.defaultCacheTtlMs,
    forceRefresh = false,
  ): Promise<T> {
    const url = new URL(path, `${this.baseUrl.replace(/\/$/, "")}/`);

    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }

    const cacheKey = url.toString();
    const cached = forceRefresh ? undefined : this.cache.get(cacheKey);

    if (forceRefresh) {
      this.cache.delete(cacheKey);
    } else if (cached && cached.expiresAt > Date.now()) {
      return cached.value as T;
    } else if (cached) {
      this.cache.delete(cacheKey);
    }

    const pending = this.inFlight.get(cacheKey);
    if (pending) {
      return pending as Promise<T>;
    }

    const request = this.fetchData<T>(url, cacheKey, cacheTtlMs);
    this.inFlight.set(cacheKey, request);

    try {
      return await request;
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }

  private async waitForRequestSlot(): Promise<void> {
    const previousRequest = this.requestQueue;
    let release: () => void = () => {};

    this.requestQueue = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previousRequest;

    try {
      const waitMs = Math.max(
        0,
        this.lastRequestStartedAt + this.minRequestIntervalMs - Date.now(),
      );

      if (waitMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
      }

      this.lastRequestStartedAt = Date.now();
    } finally {
      release();
    }
  }

  private async fetchData<T>(
    url: URL,
    cacheKey: string,
    cacheTtlMs: number,
  ): Promise<T> {
    await this.waitForRequestSlot();
    let response: Response;
    const requestStartedAt = Date.now();

    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown network error";
      throw new BigGamesApiError(`BIG Games API request failed: ${message}`);
    }

    // Expose response metadata for diagnostics without changing returned data.
    // Observer errors must not cause an otherwise valid API request to fail.
    try {
      this.onResponse?.({
        path: `${url.pathname}${url.search}`,
        statusCode: response.status,
        durationMs: Date.now() - requestStartedAt,
      });
    } catch {
      // Ignore observer failures.
    }

    if (!response.ok) {
      throw new BigGamesApiError(
        `BIG Games API returned HTTP ${response.status}.`,
        response.status,
        parseRetryAfter(response.headers.get("Retry-After")),
      );
    }

    let payload: unknown;

    try {
      payload = await response.json();
    } catch {
      throw new BigGamesApiError("BIG Games API returned invalid JSON.");
    }

    if (!isRecord(payload)) {
      throw new BigGamesApiError("BIG Games API returned an invalid response.");
    }

    if (payload.status !== "ok") {
      const apiError = payload.error;
      const message =
        isRecord(apiError) && typeof apiError.message === "string"
          ? apiError.message
          : "BIG Games API reported an error.";

      throw new BigGamesApiError(message, response.status);
    }

    if (!("data" in payload)) {
      throw new BigGamesApiError(
        "BIG Games API response is missing its data field.",
        response.status,
      );
    }

    // The response envelope is validated here; endpoint-specific data remains
    // typed by the method that requested it.
    const data = payload.data as T;

    if (cacheTtlMs > 0) {
      this.cache.set(cacheKey, {
        expiresAt: Date.now() + cacheTtlMs,
        value: data,
      });
    }

    return data;
  }
}
