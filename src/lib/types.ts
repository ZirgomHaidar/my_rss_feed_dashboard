export type FeedCategory =
  | "github"
  | "youtube"
  | "huggingface"
  | "reddit"
  | "website"
  | "instagram";

export interface FeedEntry {
  id: string;
  name: string;
  category: FeedCategory;
  type: "rss" | "scrape" | "hf_models";
  url: string;
  enabled: boolean;
  item_selector?: string;
  title_selector?: string;
  link_selector?: string;
}

export interface FeedsConfig {
  title: string;
  description: string;
  max_items: number;
  per_feed_limit: number;
  exclude_shorts: boolean;
  feeds: FeedEntry[];
}

export interface TimelineItem {
  id: string;
  title: string;
  source: string;
  category: FeedCategory;
  link: string;
  summary: string;
  publishedAt: string;
}

export const CATEGORY_META: Record<
  FeedCategory,
  { label: string; short: string }
> = {
  github: { label: "GitHub", short: "GH" },
  youtube: { label: "YouTube", short: "YT" },
  huggingface: { label: "Hugging Face", short: "HF" },
  reddit: { label: "Reddit", short: "RD" },
  website: { label: "Website", short: "WEB" },
  instagram: { label: "Instagram", short: "IG" },
};
