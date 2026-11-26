export type FeedCategory =
  | "github"
  | "youtube"
  | "huggingface"
  | "website"
  | "instagram";

export interface FeedEntry {
  id: string;
  name: string;
  category: FeedCategory;
  type: "rss" | "scrape";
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
  { label: string; color: string; bg: string }
> = {
  github: { label: "GitHub", color: "#c9d1d9", bg: "#24292f" },
  youtube: { label: "YouTube", color: "#fecaca", bg: "#991b1b" },
  huggingface: { label: "Hugging Face", color: "#fde68a", bg: "#854d0e" },
  website: { label: "Website", color: "#bfdbfe", bg: "#1e40af" },
  instagram: { label: "Instagram", color: "#fbcfe8", bg: "#9d174d" },
};
