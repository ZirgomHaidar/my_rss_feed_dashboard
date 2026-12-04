import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import type { FeedCategory } from "./types";

const USER_AGENT =
  "Mozilla/5.0 (compatible; UniversalRSSDashboard/1.0; +https://github.com)";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
});

export type DiscoverResult =
  | {
      ok: true;
      feedUrl: string;
      suggestedName: string;
      category: FeedCategory;
      feedType?: "rss" | "hf_models";
    }
  | {
      ok: false;
      reason: "invalid_url" | "instagram_requires_bridge" | "needs_scrape" | "fetch_error";
      message: string;
      category: FeedCategory;
      suggestedName?: string;
    };

function normalizeUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return new URL(withProto);
  } catch {
    return null;
  }
}

export function inferCategory(url: URL, explicit?: FeedCategory | "auto"): FeedCategory {
  if (explicit && explicit !== "auto") return explicit;
  const host = url.hostname.toLowerCase();
  const full = url.href.toLowerCase();

  if (host.includes("github.com")) return "github";
  if (host.includes("youtube.com") || host.includes("youtu.be")) return "youtube";
  if (host.includes("huggingface.co") || full.includes("huggingface")) return "huggingface";
  if (host.includes("reddit.com") || host === "redd.it") return "reddit";
  if (host.includes("instagram.com") || full.includes("instagram")) return "instagram";
  return "website";
}

function parseRssOrAtomTitle(xmlText: string): string | null {
  try {
    const parsed = xmlParser.parse(xmlText);
    if (parsed?.rss?.channel) {
      const ch = parsed.rss.channel;
      return typeof ch.title === "string" ? ch.title.trim() : ch.title?.["#text"]?.trim() || null;
    }
    if (parsed?.feed) {
      const f = parsed.feed;
      return typeof f.title === "string" ? f.title.trim() : f.title?.["#text"]?.trim() || null;
    }
    if (parsed?.["rdf:RDF"]?.channel) {
      return String(parsed["rdf:RDF"].channel.title || "").trim() || null;
    }
  } catch {
    return null;
  }
  return null;
}

function looksLikeFeed(xmlText: string): boolean {
  const head = xmlText.slice(0, 1000).toLowerCase();
  if (!head.includes("<rss") && !head.includes("<feed") && !head.includes("<rdf:rdf")) {
    return false;
  }
  try {
    const parsed = xmlParser.parse(xmlText);
    return Boolean(parsed?.rss?.channel || parsed?.feed || parsed?.["rdf:RDF"]);
  } catch {
    return false;
  }
}

async function fetchText(
  url: string,
  timeoutMs = 12000,
  userAgent = USER_AGENT
): Promise<{ ok: boolean; text: string; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": userAgent,
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/html, */*",
      },
      signal: controller.signal,
      redirect: "follow",
    });
    const text = await res.text();
    return { ok: res.ok, text, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverFeed(
  rawUrl: string,
  options?: {
    category?: FeedCategory | "auto";
    githubKind?: "releases" | "commits" | "tags";
  }
): Promise<DiscoverResult> {
  const url = normalizeUrl(rawUrl);
  if (!url) {
    return {
      ok: false,
      reason: "invalid_url",
      message: "Please enter a valid URL.",
      category: "website",
    };
  }

  const category = inferCategory(url, options?.category);
  const host = url.hostname.toLowerCase();
  const githubKind = options?.githubKind || "releases";

  // 1. GitHub repo URL
  if (host === "github.com" || host === "www.github.com") {
    if (url.pathname.endsWith(".atom")) {
      const parts = url.pathname.split("/").filter(Boolean);
      const name = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : url.href;
      return { ok: true, feedUrl: url.href, suggestedName: name, category: "github" };
    }
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length >= 2) {
      const [owner, repo] = parts;
      const feedUrl = `https://github.com/${owner}/${repo}/${githubKind}.atom`;
      return {
        ok: true,
        feedUrl,
        suggestedName: `${owner}/${repo} (${githubKind})`,
        category: "github",
      };
    }
  }

  // 2. YouTube channel / playlist / @handle
  if (host.includes("youtube.com")) {
    const listId = url.searchParams.get("list");
    if (listId) {
      return {
        ok: true,
        feedUrl: `https://www.youtube.com/feeds/videos.xml?playlist_id=${listId}`,
        suggestedName: `YouTube Playlist (${listId})`,
        category: "youtube",
      };
    }

    if (url.pathname.startsWith("/feeds/videos.xml")) {
      return {
        ok: true,
        feedUrl: url.href,
        suggestedName: "YouTube Channel",
        category: "youtube",
      };
    }

    if (url.pathname.startsWith("/channel/")) {
      const cid = url.pathname.split("/")[2];
      if (cid) {
        return {
          ok: true,
          feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${cid}`,
          suggestedName: `YouTube (${cid})`,
          category: "youtube",
        };
      }
    }

    try {
      const page = await fetchText(url.href);
      const rssMatch = page.text.match(
        /https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=[A-Za-z0-9_-]+/
      );
      const externalIdMatch =
        page.text.match(/"externalId":"(UC[A-Za-z0-9_-]+)"/) ||
        page.text.match(/"channelId":"(UC[A-Za-z0-9_-]+)"/);

      const feedUrl =
        rssMatch?.[0] ||
        (externalIdMatch?.[1]
          ? `https://www.youtube.com/feeds/videos.xml?channel_id=${externalIdMatch[1]}`
          : null);

      if (feedUrl) {
        const $ = cheerio.load(page.text);
        const pageTitle = $("title").text().replace(/\s*-\s*YouTube\s*$/i, "").trim();
        return {
          ok: true,
          feedUrl,
          suggestedName: pageTitle || url.pathname.replace("/", "") || "YouTube Channel",
          category: "youtube",
        };
      }
    } catch {
      // Fall through to generic handling
    }
  }

  // 3. Hugging Face org / author model releases (e.g. huggingface.co/unsloth or huggingface.co/Qwen)
  if (host === "huggingface.co" || host === "www.huggingface.co") {
    const parts = url.pathname.split("/").filter(Boolean);
    const reserved = new Set([
      "blog",
      "papers",
      "docs",
      "spaces",
      "datasets",
      "models",
      "settings",
      "pricing",
      "join",
      "login",
      "enterprise",
      "tasks",
      "evaluate",
      "learn",
      "chat",
      "collections",
      "api",
    ]);

    let author: string | null = null;
    if (url.pathname === "/api/models" && url.searchParams.get("author")) {
      author = url.searchParams.get("author");
    } else if (
      (parts.length === 1 && !reserved.has(parts[0].toLowerCase())) ||
      (parts.length === 2 &&
        !reserved.has(parts[0].toLowerCase()) &&
        parts[1].toLowerCase() === "models")
    ) {
      author = parts[0];
    }

    if (author) {
      const apiUrl = `https://huggingface.co/api/models?author=${encodeURIComponent(author)}&sort=createdAt&direction=-1&limit=25`;
      try {
        const res = await fetchText(apiUrl);
        if (res.ok) {
          const models = JSON.parse(res.text) as unknown;
          if (Array.isArray(models) && models.length > 0) {
            return {
              ok: true,
              feedUrl: apiUrl,
              suggestedName: `HF Models - ${author}`,
              category: "huggingface",
              feedType: "hf_models",
            };
          }
        }
      } catch {
        // Fall through to generic handling
      }
    }
  }

  // 4. Reddit subreddits (e.g. reddit.com/r/LocalLLaMA or old.reddit.com/r/omarchy/top)
  if (
    host === "reddit.com" ||
    host === "www.reddit.com" ||
    host === "old.reddit.com" ||
    host === "np.reddit.com" ||
    host === "m.reddit.com"
  ) {
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0]?.toLowerCase() === "r" && parts[1]) {
      const sub = parts[1].replace(/\.rss$/i, "");
      const sortSeg =
        parts[2] && ["hot", "new", "rising", "top"].includes(parts[2].toLowerCase())
          ? `/${parts[2].toLowerCase()}`
          : "";
      const rssUrlObj = new URL(`https://www.reddit.com/r/${sub}${sortSeg}/.rss`);
      const timeframe = url.searchParams.get("t");
      if (timeframe) rssUrlObj.searchParams.set("t", timeframe);
      const rssUrl = rssUrlObj.href;

      let suggestedName = `r/${sub}`;
      try {
        const res = await fetchText(
          rssUrl,
          8000,
          "linux:the-wire-rss:v1.0 (by /u/wire-rss)"
        );
        if (res.ok && looksLikeFeed(res.text)) {
          suggestedName = parseRssOrAtomTitle(res.text) || suggestedName;
        }
      } catch {
        // Proceed with canonical .rss URL even if Reddit throttles discovery IPs
      }

      return {
        ok: true,
        feedUrl: rssUrl,
        suggestedName,
        category: "reddit",
      };
    }
  }

  // 5. Raw Instagram URL (explain bridge requirement)
  if (host === "instagram.com" || host === "www.instagram.com") {
    const handle = url.pathname.split("/").filter(Boolean)[0] || "page";
    return {
      ok: false,
      reason: "instagram_requires_bridge",
      category: "instagram",
      suggestedName: `IG - @${handle}`,
      message:
        "Instagram does not offer native RSS. Create an RSS feed for this profile using RSS.app, FetchRSS, or self-hosted RSSHub, then paste that RSS XML URL here.",
    };
  }

  // 4. Fetch URL directly: check if it's already an RSS/Atom feed, or autodiscover <link rel="alternate">
  let htmlText = "";
  let pageTitle = "";
  try {
    const res = await fetchText(url.href);
    if (res.ok && looksLikeFeed(res.text)) {
      return {
        ok: true,
        feedUrl: url.href,
        suggestedName: parseRssOrAtomTitle(res.text) || url.hostname,
        category,
      };
    }
    htmlText = res.text;
  } catch (err) {
    return {
      ok: false,
      reason: "fetch_error",
      category,
      message: `Could not reach ${url.href}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (htmlText) {
    const $ = cheerio.load(htmlText);
    pageTitle = $("title").text().trim();

    const alternateLinks = $('link[rel="alternate"]')
      .toArray()
      .filter((el) => {
        const type = ($(el).attr("type") || "").toLowerCase();
        return type.includes("rss") || type.includes("atom") || type.includes("xml");
      });

    for (const el of alternateLinks) {
      const href = $(el).attr("href");
      if (!href) continue;
      const candidateUrl = new URL(href, url.href).href;
      const linkTitle = $(el).attr("title")?.trim();
      return {
        ok: true,
        feedUrl: candidateUrl,
        suggestedName: pageTitle || linkTitle || url.hostname,
        category,
      };
    }
  }

  // 5. Probe common feed suffixes
  const originBase = `${url.origin}${url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "")}`;
  for (const suffix of ["/feed", "/rss", "/rss.xml", "/atom.xml", "/feed.xml"]) {
    const candidate = `${originBase}${suffix}`;
    try {
      const probe = await fetchText(candidate, 6000);
      if (probe.ok && looksLikeFeed(probe.text)) {
        return {
          ok: true,
          feedUrl: candidate,
          suggestedName: parseRssOrAtomTitle(probe.text) || pageTitle || url.hostname,
          category,
        };
      }
    } catch {
      // Ignore failed probes
    }
  }

  return {
    ok: false,
    reason: "needs_scrape",
    category,
    suggestedName: pageTitle || url.hostname,
    message:
      "No native RSS/Atom feed was found on that page. You can add CSS selectors below to scrape it directly, or paste an RSSHub/RSS-Bridge feed URL.",
  };
}
