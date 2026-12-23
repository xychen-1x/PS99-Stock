# PS99 Stock

A Discord bot project for monitoring Pet Simulator 99 (PS99) game data, item markets, and supported stock-related information.

## Project goals

- Monitor merchant and event-shop stock when a reliable live data source is available.
- Notify Discord channels when supported stock data changes.
- Track selected items and pets.
- Monitor item RAP and Exists changes where supported by the public API.
- Report newly added or modified game content separately from live stock.
- Provide bot status and configuration commands.

## Important data-source distinction

Game metadata (for example, merchant definitions, item catalogs, pets, eggs, and enchants) is not the same as live in-game inventory. A merchant definition or refresh interval does not prove that current stock is publicly available.

Live merchant stock, event stock, hatch announcements, and live event spawns will only be enabled after their data sources have been verified. The bot must not publish guessed or stale stock.

## Planned stack

- Node.js 22.13 or newer
- TypeScript
- discord.js
- Built-in Node.js SQLite module (`node:sqlite`)
- BIG Games public API where applicable
- Wispbyte for hosting

The minimum Node.js version is 22.13 because that release made the built-in SQLite module available without the `--experimental-sqlite` startup flag. The module is still experimental in Node 22; Node 25.7 and newer document it as a release-candidate API. No native SQLite npm dependency is required. CI checks the project on both Node 22 and Node 26.

## BIG Games API integration

The initial API client supports these documented public endpoints:

- `/api/collections` — list available game-data collections.
- `/api/collection/{name}` — retrieve collection entries and optional filters.
- `/api/rap` — retrieve RAP values.
- `/api/exists` — retrieve item and pet Exists values.
- `/v1/releases` and `/v1/releases/{version}` — retrieve game release summaries and item changes.
- `/v1/items/changes` — retrieve incremental item changes after a saved version or timestamp.
- `/v1/players/{slug}` — retrieve profile and inventory views only when the player has opted in publicly.
- `/v1/leaderboards` and `/v1/leaderboards/{id}` — browse public in-game leaderboard metadata and standings.

The client uses in-memory caching, request timeouts, concurrent-request deduplication, request spacing, and explicit HTTP error handling. Outbound requests are spaced at least 700 milliseconds apart per client instance. RAP uses a four-hour local cache window; other endpoints use a 60-second default cache.

Public API endpoints do not require an API key. Usage is subject to BIG Games' published rate limits and non-commercial-use terms. Publicly displayed API data requires attribution.

### Check API connectivity

Install dependencies and run:

```bash
npm install
npm run api:check
```

The diagnostic checks the collection index, merchant configuration metadata, RAP, Exists, the release feed, the latest release detail (when available), and incremental item changes. It reports HTTP status, response time, and record counts, and validates the expected response structures.

The diagnostic does not require a Discord bot token and does not start the Discord client. Merchant configuration metadata is not live merchant inventory.

## Discord commands

### `/rap`

Search for a pet or item with Discord autocomplete and return its Recent Average Price (RAP), category, and recognized variant flags.

- Uses the documented `/api/rap` endpoint through the shared `BigGamesApiClient`.
- Validates the response shape before displaying values.
- Uses the API client's four-hour RAP cache; results may not reflect changes more recent than that cache window.
- Autocomplete returns no more than Discord's 25-choice limit and is warmed when the bot starts.
- Category emojis help distinguish pets, eggs, potions, enchants, and other item types in autocomplete.
- The bot creates or updates its managed global command at startup without deleting unrelated application commands.
- Responses use a compact embed with the item's catalog thumbnail when a matching catalog record provides a valid asset ID.
- Thumbnail lookups use the BIG Games image proxy and are cached locally for 15 minutes; missing artwork does not block the RAP result.
- Attribution and cache freshness are kept in a short footer.

RAP is a reported Recent Average Price in diamonds. It is not a live listing or a guarantee that an item can currently be bought or sold at that price.

### `/exists`

Search for a pet or item and return its recorded in-game Exists count.

- Uses the documented `/api/exists` endpoint through the shared `BigGamesApiClient`.
- Uses Discord autocomplete with stable item selection keys and category emojis.
- Uses the API client's default 60-second cache; values may be up to one minute old.
- Responses use the same compact layout as `/rap`, with a catalog thumbnail when available.
- Thumbnail lookups are cached locally for 15 minutes; missing artwork does not block the Exists result.
- Attribution and cache freshness are kept in a short footer.

Exists is the API's recorded total count for an item or pet. It is not a live inventory count for a specific player.

### `/item`

Look up an item's game-catalog metadata by selecting a collection and entering its exact configuration name.

- Uses `/api/collections` for the collection selector and `/api/collection/{name}?configName=...` for a targeted lookup.
- Shows the collection, category, available rarity/description fields, and thumbnail when the catalog record supplies a valid Roblox asset ID.
- Uses the BIG Games image proxy for catalog thumbnails; it does not invent image URLs.
- Collection names are cached locally for five minutes; the API client caches successful collection responses for its default 60-second window.
- Catalog metadata is not live merchant stock, player inventory, or a guarantee that an item is currently obtainable.

### `/pet`

Search the dedicated Pets catalog with autocomplete. The command enriches the selected pet with catalog description, rarity, artwork, and matching RAP/Exists variant data where available. RAP values follow the provider's four-hour cache.

### `/profile`

Look up a public PS99 profile using a Roblox username or numeric user ID. The command displays selected profile statistics and currencies. The player must enable the public `profile` view in their game dashboard.

### `/inventory`

Look up a player's public PS99 inventory. The command displays the ten highest-RAP inventory stacks where RAP metadata is available, item quantities, Exists values, and equipped-pet counts. The player must enable the public `inventory` view. The response is ephemeral in Discord. Private inventory access and OAuth account linking are not implemented.

### `/leaderboard`

Browse the public in-game leaderboard index with autocomplete and view ten standings per page. It supports the API's automatic source selection or an explicit live/final source. Raw score values are hidden because the API documents that encoded values can still be labeled `Integer`; the command displays ranks, player names, and final reward tiers without guessing score formats. The provider may include inactive or internal test boards.

### `/status`

Check the bot's Discord connection and latency, uptime, BIG Games API reachability, database initialization, and monitor states. The API check is a point-in-time request and does not guarantee future availability.

## Game update monitor and Discord notifications

The monitor reads every page from `/v1/items/changes` before storing anything. It starts at `since=0` when no cursor exists, then saves the provider's `latestVersion` for the next poll.

The first successful poll is a **silent baseline import**. Historical changes are stored but marked as suppressed, so enabling the monitor does not flood the Discord channel with old updates. Later polls mark new changes as pending notifications.

Item-change rows and the version cursor are committed in one SQLite transaction. Each row has a unique key made from its version, collection, change type, and config name. If a page request or validation fails, the saved cursor remains unchanged.

Pending notifications are sent in batches of up to 10 item changes, with a maximum of 3 messages per polling cycle. Changes are marked sent only after Discord confirms the message. If Discord sending fails, pending changes remain queued for the next cycle. There is a small unavoidable at-least-once delivery window if Discord accepts a message but the process stops before SQLite records the message ID; a retry may then send that batch again.

The scheduler runs immediately after Discord becomes ready, then waits the configured interval after each completed cycle. It never starts a second poll while the previous cycle is still running. API or Discord failures are logged and retried on the next scheduled cycle.

### Environment configuration

Copy `.env.example` to `.env` for local development, then configure:

- `DISCORD_TOKEN` — required Discord bot token.
- `GAME_UPDATE_CHANNEL_ID` — required channel ID to enable automatic update monitoring.
- `GAME_UPDATE_POLL_INTERVAL_MS` — optional interval in milliseconds; defaults to 900000 (15 minutes), minimum 600000 (10 minutes).
- `DATABASE_PATH` — optional SQLite file path; defaults to `./data/ps99-stock.sqlite`.

The bot needs permission to view the configured channel and send messages. If `GAME_UPDATE_CHANNEL_ID` is missing, the Discord bot can still start, but automatic game update monitoring remains disabled.

The database is stored locally and ignored by Git. Keep the same persistent database file between restarts to preserve the version cursor and pending notifications.

## Development commands

```bash
npm run check
npm test
npm run build
```

The tests cover item metric validation, category search and emoji formatting, stable selections, pagination, interrupted polling, duplicate rows, restart recovery, notification batching, failed Discord sends, and scheduler overlap prevention.

## Development status

- BIG Games API client and connectivity diagnostic: implemented.
- Game Update Monitor and transactional SQLite storage: implemented.
- Scheduled Discord game update notifications: implemented.
- Global `/rap`, `/exists`, and `/item` commands with autocomplete and validated response formatting: implemented in the existing feature set.
- `/pet`, public-only `/profile` and `/inventory`, `/leaderboard`, and operational `/status`: implemented on `feat/player-and-leaderboard-commands`; review and deployment are pending.
- Public player profile and inventory views are opt-in. OAuth-protected private account access is intentionally not implemented.
- Live merchant stock and event-shop inventory: not verified as available through the documented API.

## Planned development phases

1. Verify API endpoints, response formats, rate limits, and live-data availability.
2. Establish the TypeScript Discord bot foundation and secure configuration.
3. Add game-content change monitoring and scheduled Discord notifications.
4. Complete the `/rap`, `/exists`, and `/item` lookup commands.
5. Add verified merchant and event-stock monitoring if a reliable source exists.
6. Add watchlists, notification routing, and operational status.
7. Test API failures, notification delivery, restart recovery, and deployment.

## Security

- Store Discord bot tokens and any future API credentials in environment variables.
- Never commit secrets, local databases, or runtime logs.
- Do not paste bot tokens or private credentials into chat or public issues.
