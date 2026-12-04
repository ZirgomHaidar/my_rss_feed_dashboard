import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import { NextResponse } from "next/server";
import { getFeedXmlUrl } from "@/lib/github";
import type { FeedCategory, TimelineItem } from "@/lib/types";

export const dynamic = "force-dynamic";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
});

const VALID_CATEGORIES = new Set<FeedCategory>([
  "github",
  "youtube",
  "huggingface",
  "reddit",
  "website",
  "instagram",
]);

function extractText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "#text" in value) {
    return String((value as { "#text": unknown })["#text"] ?? "");
  }
  return "";
}

function summarizeHtml(rawHtml: string): string {
  if (!rawHtml) return "";
  const $ = cheerio.load(rawHtml);
  const text = $.text().replace(/\s+/g, " ").trim();
  if (text.length <= 240) return text;
  return `${text.slice(0, 237)}...`;
}

function parseFeedXml(xmlText: string): { items: TimelineItem[]; lastBuilt: string | null } {
  const doc = parser.parse(xmlText);
  const channel = doc?.rss?.channel;
  if (!channel) return { items: [], lastBuilt: null };

  const rawItems = Array.isArray(channel.item)
    ? channel.item
    : channel.item
      ? [channel.item]
      : [];

  const items: TimelineItem[] = rawItems.map((entry: Record<string, unknown>, idx: number) => {
    const cats = Array.isArray(entry.category)
      ? entry.category
      : entry.category
        ? [entry.category]
        : [];

    let category: FeedCategory = "website";
    let source = "Feed";

    for (const c of cats) {
      const text = extractText(c).trim();
      if (text.startsWith("source:")) {
        source = text.slice("source:".length).trim() || source;
      } else if (VALID_CATEGORIES.has(text as FeedCategory)) {
        category = text as FeedCategory;
      }
    }

    let title = extractText(entry.title).trim() || "Untitled";
    const prefix = `[${source}] `;
    if (title.startsWith(prefix)) {
      title = title.slice(prefix.length);
    }

    const link = extractText(entry.link).trim();
    const guid = extractText(entry.guid).trim() || link || `item-${idx}`;
    const pubDate = extractText(entry.pubDate).trim();
    const publishedAt = pubDate ? new Date(pubDate).toISOString() : new Date().toISOString();
    const summary = summarizeHtml(extractText(entry.description));

    return {
      id: guid,
      title,
      source,
      category,
      link,
      summary,
      publishedAt,
    };
  });

  items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

  const lastBuiltRaw = extractText(channel.lastBuildDate).trim();
  const lastBuilt = lastBuiltRaw ? new Date(lastBuiltRaw).toISOString() : null;

  return { items, lastBuilt };
}

export async function GET() {
  const remoteUrl = getFeedXmlUrl();
  let xmlText: string | null = null;
  let sourceMode: "remote" | "local" | "empty" = "empty";

  if (remoteUrl) {
    try {
      const res = await fetch(remoteUrl, { cache: "no-store" });
      if (res.ok) {
        xmlText = await res.text();
        sourceMode = "remote";
      }
    } catch {
      // Fall back to local public/feed.xml if available
    }
  }

  if (!xmlText) {
    try {
      const localPath = path.join(process.cwd(), "public", "feed.xml");
      xmlText = await fs.readFile(localPath, "utf-8");
      sourceMode = "local";
    } catch {
      return NextResponse.json({
        items: [],
        lastBuilt: null,
        feedXmlUrl: remoteUrl || "/feed.xml",
        sourceMode: "empty",
      });
    }
  }

  const parsed = parseFeedXml(xmlText);
  return NextResponse.json({
    ...parsed,
    feedXmlUrl: remoteUrl || "/feed.xml",
    sourceMode,
  });
}
