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

The client uses in-memory caching, request timeouts, concurrent-request deduplication, request spacing, and explicit HTTP error handling. Outbound requests are spaced at least 700 milliseconds apart per client instance to stay below the documented 100-requests-per-minute IP limit during normal single-instance use. RAP uses a four-hour local cache window, matching the provider's documented RAP cache period. Other endpoints use a 60-second default cache.

Public API endpoints do not require an API key. Usage is subject to BIG Games' published rate limits and non-commercial-use terms. Publicly displayed API data requires attribution.

### Check API connectivity

Install dependencies and run:

```bash
npm install
npm run api:check
```

The diagnostic checks the collection index, merchant configuration metadata, RAP, Exists, the release feed, the latest release detail (when available), and incremental item changes. It reports HTTP status, response time, and record counts, and validates the expected response structures. Requests run sequentially and the check stops early after a network failure, rate limit, or server error.

The diagnostic does not require a Discord bot token and does not start the Discord client. Merchant configuration metadata is not live merchant inventory.

## Game update monitor

The game update monitor reads every page from `/v1/items/changes` before storing anything. It starts at `since=0` when no cursor exists, then saves the provider's `latestVersion` for the next poll.

Item-change rows and the cursor are committed in one SQLite transaction. Each row has a unique key made from its version, collection, change type, and config name, so a repeated API row cannot be stored twice. If a page request or validation fails, the transaction is not started and the saved cursor remains unchanged. SQLite persistence also allows a restart to resume from the last committed version.

The database defaults to `./data/ps99-stock.sqlite`. Set `DATABASE_PATH` to use another file path. Runtime database files are ignored by Git.

This phase implements the monitor and its storage layer only. It does not post Discord notifications or start a background polling schedule yet.

## Development commands

```bash
npm run check
npm test
npm run build
```

The test suite covers multi-page polling, partial-fetch failure, duplicate rows, cursor persistence across database reopen, and stale-cursor protection.

## Development status

The BIG Games API client and connectivity diagnostic are implemented on `feat/big-games-api-client`. The Game Update Monitor and transactional SQLite storage are implemented on `feat/game-update-monitor`, based on the API-client branch.

Live merchant stock and event-shop inventory have not been verified as available through the documented API.

## Planned development phases

1. Verify API endpoints, response formats, rate limits, and live-data availability.
2. Establish the TypeScript Discord bot foundation and secure configuration.
3. Add game-content change monitoring.
4. Add RAP and Exists monitoring.
5. Add verified merchant and event-stock monitoring if a reliable source exists.
6. Add watchlists, commands, notification routing, and operational status.
7. Test deduplication, API failures, restart recovery, and deployment.

## Security

- Store Discord bot tokens and any future API credentials in environment variables.
- Never commit secrets, local databases, or runtime logs.
- Do not paste bot tokens or private credentials into chat or public issues.
