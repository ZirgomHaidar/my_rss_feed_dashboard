import { NextRequest, NextResponse } from "next/server";
import { discoverFeed, inferCategory } from "@/lib/discover";
import { getFeedXmlUrl, readFeedsConfig, writeFeedsConfig } from "@/lib/github";
import type { FeedCategory, FeedEntry } from "@/lib/types";

export const dynamic = "force-dynamic";

function slugifyId(name: string, category: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${category}-${base || "feed"}-${rand}`;
}

export async function GET() {
  try {
    const { config, mode } = await readFeedsConfig();
    return NextResponse.json({
      ...config,
      mode,
      feedXmlUrl: getFeedXmlUrl(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load feeds" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      url?: string;
      name?: string;
      category?: FeedCategory | "auto";
      githubKind?: "releases" | "commits" | "tags";
      type?: "rss" | "scrape";
      item_selector?: string;
      title_selector?: string;
      link_selector?: string;
    };

    const rawUrl = (body.url || "").trim();
    if (!rawUrl) {
      return NextResponse.json({ error: "URL is required." }, { status: 400 });
    }

    const { config, sha, mode } = await readFeedsConfig();

    if (body.type === "scrape") {
      if (!body.item_selector?.trim() || !body.title_selector?.trim() || !body.link_selector?.trim()) {
        return NextResponse.json(
          { error: "CSS selectors (item, title, link) are required for scrape sources." },
          { status: 400 }
        );
      }

      const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(normalizedUrl);
      } catch {
        return NextResponse.json({ error: "Invalid URL." }, { status: 400 });
      }

      const category = inferCategory(parsedUrl, body.category);
      const name = body.name?.trim() || parsedUrl.hostname;

      if (config.feeds.some((f) => f.url === parsedUrl.href)) {
        return NextResponse.json({ error: "This source URL is already in your list." }, { status: 409 });
      }

      const entry: FeedEntry = {
        id: slugifyId(name, category),
        name,
        category,
        type: "scrape",
        url: parsedUrl.href,
        enabled: true,
        item_selector: body.item_selector.trim(),
        title_selector: body.title_selector.trim(),
        link_selector: body.link_selector.trim(),
      };

      config.feeds.unshift(entry);
      await writeFeedsConfig(config, `feat(feeds): add scrape source ${entry.name}`, sha);
      return NextResponse.json({ feed: entry, mode }, { status: 201 });
    }

    const discovered = await discoverFeed(rawUrl, {
      category: body.category || "auto",
      githubKind: body.githubKind || "releases",
    });

    if (!discovered.ok) {
      return NextResponse.json(discovered, { status: 422 });
    }

    if (config.feeds.some((f) => f.url === discovered.feedUrl)) {
      return NextResponse.json(
        { error: `Already subscribed to ${discovered.feedUrl}` },
        { status: 409 }
      );
    }

    const finalName = body.name?.trim() || discovered.suggestedName;
    const entry: FeedEntry = {
      id: slugifyId(finalName, discovered.category),
      name: finalName,
      category: discovered.category,
      type: discovered.feedType || "rss",
      url: discovered.feedUrl,
      enabled: true,
    };

    config.feeds.unshift(entry);
    await writeFeedsConfig(config, `feat(feeds): add ${entry.name}`, sha);
    return NextResponse.json({ feed: entry, mode }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add feed" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      id?: string;
      enabled?: boolean;
      name?: string;
      exclude_shorts?: boolean;
      per_feed_limit?: number;
    };

    const { config, sha, mode } = await readFeedsConfig();

    // Update global feed builder settings when no feed id is specified
    if (!body.id) {
      let changed = false;
      if (typeof body.exclude_shorts === "boolean") {
        config.exclude_shorts = body.exclude_shorts;
        changed = true;
      }
      if (typeof body.per_feed_limit === "number" && Number.isFinite(body.per_feed_limit)) {
        config.per_feed_limit = Math.max(0, Math.min(100, Math.floor(body.per_feed_limit)));
        changed = true;
      }
      if (!changed) {
        return NextResponse.json(
          { error: "Feed id or settings fields are required." },
          { status: 400 }
        );
      }

      await writeFeedsConfig(
        config,
        `chore(feeds): update filter settings (exclude_shorts=${config.exclude_shorts}, per_feed_limit=${config.per_feed_limit})`,
        sha
      );

      return NextResponse.json({
        exclude_shorts: config.exclude_shorts,
        per_feed_limit: config.per_feed_limit,
        mode,
      });
    }

    const target = config.feeds.find((f) => f.id === body.id);
    if (!target) {
      return NextResponse.json({ error: "Feed not found." }, { status: 404 });
    }

    if (typeof body.enabled === "boolean") {
      target.enabled = body.enabled;
    }
    if (typeof body.name === "string" && body.name.trim()) {
      target.name = body.name.trim();
    }

    await writeFeedsConfig(
      config,
      `chore(feeds): update ${target.name} (enabled=${target.enabled})`,
      sha
    );

    return NextResponse.json({ feed: target, mode });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update feed" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Feed id query param is required." }, { status: 400 });
    }

    const { config, sha, mode } = await readFeedsConfig();
    const target = config.feeds.find((f) => f.id === id);
    if (!target) {
      return NextResponse.json({ error: "Feed not found." }, { status: 404 });
    }

    config.feeds = config.feeds.filter((f) => f.id !== id);
    await writeFeedsConfig(config, `chore(feeds): remove ${target.name}`, sha);

    return NextResponse.json({ removed: target, mode });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to remove feed" },
      { status: 500 }
    );
  }
}
