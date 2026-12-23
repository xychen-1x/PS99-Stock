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

- Node.js
- TypeScript
- discord.js
- SQLite for configuration, watchlists, and change history
- BIG Games public API where applicable
- Wispbyte for hosting

Exact dependency versions and polling intervals will be selected during implementation and source verification.

## Development status

**Initial repository setup.** API coverage and live-stock source verification are pending.

## Planned development phases

1. Verify API endpoints, response formats, rate limits, and live-data availability.
2. Establish the TypeScript Discord bot foundation and secure configuration.
3. Add game-content change monitoring.
4. Add RAP and Exists monitoring.
5. Add verified merchant and event-stock monitoring if a reliable source exists.
6. Add watchlists, commands, notification routing, and operational status.
7. Test deduplication, API failures, restart recovery, and deployment.

## Security

- Store Discord bot tokens and API credentials in environment variables.
- Never commit secrets, local databases, or runtime logs.
- Do not paste bot tokens or private credentials into chat or public issues.
