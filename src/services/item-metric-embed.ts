import { EmbedBuilder } from "discord.js";
import type { ItemMetric } from "../lib/big-games-api.js";
import {
  formatItemMetricName,
  getItemCategoryEmoji,
} from "./item-metric-search.js";

export type ItemMetricDisplayType = "RAP" | "Exists";

/** Build a compact, consistent response for both metric lookup commands. */
export function buildItemMetricEmbed(
  metric: ItemMetric,
  type: ItemMetricDisplayType,
  thumbnailUrl?: string,
): EmbedBuilder {
  const formattedValue = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(metric.value);
  const categoryEmoji = getItemCategoryEmoji(metric.category);

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${categoryEmoji} ${formatItemMetricName(metric)}`)
    .addFields(
      {
        name: type === "RAP" ? "💎 RAP" : "📊 Exists",
        value: type === "RAP"
          ? `${formattedValue} diamonds`
          : `${formattedValue} copies`,
        inline: true,
      },
      {
        name: "Category",
        value: `${categoryEmoji} ${metric.category}`,
        inline: true,
      },
    )
    .setFooter({
      text: type === "RAP"
        ? "BIG Games · Cached up to 4 hours"
        : "BIG Games · Cached up to 1 minute",
    });

  if (thumbnailUrl) {
    embed.setThumbnail(thumbnailUrl);
  }

  return embed;
}
