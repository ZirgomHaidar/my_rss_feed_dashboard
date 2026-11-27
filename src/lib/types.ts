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
  { label: string; short: string; color: string; bg: string; border: string }
> = {
  github: {
    label: "GitHub",
    short: "GH",
    color: "#161513",
    bg: "#e7e3da",
    border: "#bdb6a8",
  },
  youtube: {
    label: "YouTube",
    short: "YT",
    color: "#8f2411",
    bg: "#f7e5e0",
    border: "#dfb3a7",
  },
  huggingface: {
    label: "Hugging Face",
    short: "HF",
    color: "#734a08",
    bg: "#f5ebd4",
    border: "#d9c28f",
  },
  website: {
    label: "Website",
    short: "WEB",
    color: "#1b4965",
    bg: "#e1ebf2",
    border: "#acc5d6",
  },
  instagram: {
    label: "Instagram",
    short: "IG",
    color: "#7c224f",
    bg: "#f4e2ec",
    border: "#d7adc4",
  },
};
