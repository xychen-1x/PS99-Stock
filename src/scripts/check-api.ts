import {
  BigGamesApiClient,
  BigGamesApiError,
} from "../lib/big-games-api.js";

const api = new BigGamesApiClient();

try {
  const collections = await api.getCollections();

  console.log("BIG Games PS99 API connection successful.");
  console.log(`Collections available: ${collections.length}`);
  console.log(collections.join(", "));
} catch (error) {
  if (error instanceof BigGamesApiError) {
    console.error("BIG Games API check failed:", error.message);

    if (error.retryAfterMs !== undefined) {
      console.error(`Retry after approximately ${Math.ceil(error.retryAfterMs / 1_000)} seconds.`);
    }
  } else {
    console.error("Unexpected API check error:", error);
  }

  process.exitCode = 1;
}
