"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CATEGORY_META,
  type FeedCategory,
  type FeedEntry,
  type TimelineItem,
} from "@/lib/types";

const CATEGORIES: FeedCategory[] = [
  "github",
  "youtube",
  "huggingface",
  "website",
  "instagram",
];

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export default function Dashboard() {
  const [tab, setTab] = useState<"timeline" | "sources">("timeline");

  // Feeds config state
  const [feeds, setFeeds] = useState<FeedEntry[]>([]);
  const [mode, setMode] = useState<"github" | "local">("local");
  const [feedXmlUrl, setFeedXmlUrl] = useState<string | null>(null);
  const [loadingFeeds, setLoadingFeeds] = useState(true);

  // Timeline state
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [lastBuilt, setLastBuilt] = useState<string | null>(null);
  const [loadingTimeline, setLoadingTimeline] = useState(true);

  // Filters
  const [timelineCat, setTimelineCat] = useState<FeedCategory | "all">("all");
  const [timelineSource, setTimelineSource] = useState<string>("all");
  const [timelineSearch, setTimelineSearch] = useState("");
  const [sourcesCat, setSourcesCat] = useState<FeedCategory | "all">("all");
  const [sourcesSearch, setSourcesSearch] = useState("");

  // Add source form state
  const [urlInput, setUrlInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [categoryInput, setCategoryInput] = useState<FeedCategory | "auto">("auto");
  const [githubKind, setGithubKind] = useState<"releases" | "commits" | "tags">("releases");
  const [showScrapeForm, setShowScrapeForm] = useState(false);
  const [itemSelector, setItemSelector] = useState("");
  const [titleSelector, setTitleSelector] = useState("");
  const [linkSelector, setLinkSelector] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Global action states
  const [rebuilding, setRebuilding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<{
    kind: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const loadFeeds = useCallback(async () => {
    setLoadingFeeds(true);
    try {
      const res = await fetch("/api/feeds", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load feeds");
      setFeeds(data.feeds || []);
      setMode(data.mode || "local");
      setFeedXmlUrl(data.feedXmlUrl || null);
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not load feeds",
      });
    } finally {
      setLoadingFeeds(false);
    }
  }, []);

  const loadTimeline = useCallback(async () => {
    setLoadingTimeline(true);
    try {
      const res = await fetch("/api/timeline", { cache: "no-store" });
      const data = await res.json();
      setItems(data.items || []);
      setLastBuilt(data.lastBuilt || null);
      if (data.feedXmlUrl) {
        setFeedXmlUrl((prev) => prev || data.feedXmlUrl);
      }
    } catch {
      setToast({ kind: "error", text: "Failed to load timeline." });
    } finally {
      setLoadingTimeline(false);
    }
  }, []);

  useEffect(() => {
    void loadFeeds();
    void loadTimeline();
  }, [loadFeeds, loadTimeline]);

  const handleCopyFeedUrl = async () => {
    const target =
      feedXmlUrl || `${window.location.origin}/feed.xml`;
    try {
      await navigator.clipboard.writeText(target);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setToast({ kind: "info", text: `Feed URL: ${target}` });
    }
  };

  const handleRebuild = async () => {
    setRebuilding(true);
    setToast(null);
    try {
      const res = await fetch("/api/rebuild", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Rebuild failed");
      setToast({ kind: "success", text: data.message });
      if (data.mode === "local") {
        await loadTimeline();
      }
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Rebuild failed",
      });
    } finally {
      setRebuilding(false);
    }
  };

  const resetAddForm = () => {
    setUrlInput("");
    setNameInput("");
    setCategoryInput("auto");
    setShowScrapeForm(false);
    setItemSelector("");
    setTitleSelector("");
    setLinkSelector("");
  };

  const handleAddSource = async (e: React.FormEvent, asScrape = false) => {
    e.preventDefault();
    if (!urlInput.trim()) return;

    setSubmitting(true);
    setToast(null);
    try {
      const payload = asScrape
        ? {
            type: "scrape",
            url: urlInput,
            name: nameInput || undefined,
            category: categoryInput,
            item_selector: itemSelector,
            title_selector: titleSelector,
            link_selector: linkSelector,
          }
        : {
            url: urlInput,
            name: nameInput || undefined,
            category: categoryInput,
            githubKind,
          };

      const res = await fetch("/api/feeds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (res.status === 422) {
        if (data.category) setCategoryInput(data.category);
        if (data.suggestedName && !nameInput) setNameInput(data.suggestedName);
        if (data.reason === "needs_scrape") {
          setShowScrapeForm(true);
        }
        setToast({ kind: "info", text: data.message });
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || "Could not add source");
      }

      setFeeds((prev) => [data.feed, ...prev]);
      resetAddForm();
      setToast({
        kind: "success",
        text:
          data.mode === "github"
            ? `Added "${data.feed.name}" to feeds.yaml. GitHub Actions is rebuilding feed.xml.`
            : `Added "${data.feed.name}" locally. Click "Rebuild Now" to refresh timeline.`,
      });
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to add source",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleFeed = async (feed: FeedEntry) => {
    const nextEnabled = !feed.enabled;
    setFeeds((prev) =>
      prev.map((f) => (f.id === feed.id ? { ...f, enabled: nextEnabled } : f))
    );
    try {
      const res = await fetch("/api/feeds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: feed.id, enabled: nextEnabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed");
      setToast({
        kind: "success",
        text: `${nextEnabled ? "Enabled" : "Muted"} "${feed.name}".`,
      });
    } catch (err) {
      setFeeds((prev) =>
        prev.map((f) => (f.id === feed.id ? { ...f, enabled: !nextEnabled } : f))
      );
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to update source",
      });
    }
  };

  const handleRemoveFeed = async (feed: FeedEntry) => {
    const previous = feeds;
    setFeeds((prev) => prev.filter((f) => f.id !== feed.id));
    try {
      const res = await fetch(`/api/feeds?id=${encodeURIComponent(feed.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      setToast({
        kind: "success",
        text: `Removed "${feed.name}".`,
      });
    } catch (err) {
      setFeeds(previous);
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to remove source",
      });
    }
  };

  const timelineSources = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) set.add(item.source);
    return Array.from(set).sort();
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = timelineSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (timelineCat !== "all" && item.category !== timelineCat) return false;
      if (timelineSource !== "all" && item.source !== timelineSource) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.source.toLowerCase().includes(q) &&
        !item.summary.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, timelineCat, timelineSource, timelineSearch]);

  const filteredFeeds = useMemo(() => {
    const q = sourcesSearch.trim().toLowerCase();
    return feeds.filter((f) => {
      if (sourcesCat !== "all" && f.category !== sourcesCat) return false;
      if (
        q &&
        !f.name.toLowerCase().includes(q) &&
        !f.url.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [feeds, sourcesCat, sourcesSearch]);

  const isGitHubInput =
    categoryInput === "github" ||
    (categoryInput === "auto" && urlInput.toLowerCase().includes("github.com"));

  return (
    <main className="container">
      <header className="header">
        <div>
          <h1 className="title">Universal RSS Dashboard</h1>
          <p className="subtitle">
            <span className="pill">
              {mode === "github" ? "GitHub Sync" : "Local Mode"}
            </span>
            <span>Auto-refreshes every 30 min</span>
            {lastBuilt && <span>• Built {formatRelativeTime(lastBuilt)}</span>}
          </p>
        </div>

        <div className="header-actions">
          <button type="button" className="btn" onClick={handleCopyFeedUrl}>
            {copied ? "Copied!" : "Copy feed.xml"}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleRebuild}
            disabled={rebuilding}
          >
            {rebuilding ? "Rebuilding..." : "Rebuild Now"}
          </button>
        </div>
      </header>

      <nav className="tabs" aria-label="Dashboard sections">
        <button
          type="button"
          className={`tab ${tab === "timeline" ? "tab-active" : ""}`}
          onClick={() => setTab("timeline")}
        >
          Feed Timeline ({items.length})
        </button>
        <button
          type="button"
          className={`tab ${tab === "sources" ? "tab-active" : ""}`}
          onClick={() => setTab("sources")}
        >
          Manage Sources ({feeds.length})
        </button>
      </nav>

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status">
          <span>{toast.text}</span>
          <button
            type="button"
            className="btn"
            style={{ padding: "0.2rem 0.55rem", fontSize: "0.78rem" }}
            onClick={() => setToast(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {tab === "timeline" ? (
        <section>
          <div className="toolbar">
            <div className="search-row">
              <input
                type="search"
                className="input input-grow"
                placeholder="Search posts, repos, channels..."
                value={timelineSearch}
                onChange={(e) => setTimelineSearch(e.target.value)}
              />
              <select
                className="select"
                value={timelineSource}
                onChange={(e) => setTimelineSource(e.target.value)}
                aria-label="Filter by source"
              >
                <option value="all">All sources</option>
                {timelineSources.map((src) => (
                  <option key={src} value={src}>
                    {src}
                  </option>
                ))}
              </select>
            </div>

            <div className="filter-pills">
              <button
                type="button"
                className={`filter-pill ${timelineCat === "all" ? "filter-pill-active" : ""}`}
                onClick={() => setTimelineCat("all")}
              >
                All
              </button>
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`filter-pill ${timelineCat === cat ? "filter-pill-active" : ""}`}
                  onClick={() => setTimelineCat(cat)}
                >
                  {CATEGORY_META[cat].label}
                </button>
              ))}
            </div>
          </div>

          {loadingTimeline ? (
            <div className="card empty-state">Loading feed timeline...</div>
          ) : filteredItems.length === 0 ? (
            <div className="card empty-state">
              <p>
                {items.length === 0
                  ? "No feed items built yet."
                  : "No items match your current filter."}
              </p>
              {items.length === 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleRebuild}
                  disabled={rebuilding}
                >
                  {rebuilding ? "Building..." : "Build Universal Feed Now"}
                </button>
              )}
            </div>
          ) : (
            <div className="card-stack">
              {filteredItems.map((item) => {
                const meta = CATEGORY_META[item.category] || CATEGORY_META.website;
                return (
                  <article key={item.id} className="card item-card">
                    <div className="item-meta">
                      <span
                        className="badge"
                        style={{ color: meta.color, background: meta.bg }}
                      >
                        {meta.label}
                      </span>
                      <span>{item.source}</span>
                      <span>•</span>
                      <time dateTime={item.publishedAt}>
                        {formatRelativeTime(item.publishedAt)}
                      </time>
                    </div>
                    <h2 className="item-title">
                      {item.link ? (
                        <a href={item.link} target="_blank" rel="noreferrer">
                          {item.title}
                        </a>
                      ) : (
                        item.title
                      )}
                    </h2>
                    {item.summary && (
                      <p className="item-summary">{item.summary}</p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section>
          <div className="card add-card">
            <h2>Add New Source</h2>
            <form className="form-grid" onSubmit={(e) => handleAddSource(e, false)}>
              <div className="form-row">
                <input
                  type="text"
                  className="input input-grow"
                  placeholder="Paste GitHub repo, YouTube @handle, Website, Hugging Face, or Instagram RSS URL..."
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  required
                />
                <select
                  className="select"
                  value={categoryInput}
                  onChange={(e) =>
                    setCategoryInput(e.target.value as FeedCategory | "auto")
                  }
                  aria-label="Category"
                >
                  <option value="auto">Auto-detect type</option>
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_META[cat].label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-row">
                <input
                  type="text"
                  className="input input-grow"
                  placeholder="Optional display name (auto-filled if blank)"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                />
                {isGitHubInput && (
                  <select
                    className="select"
                    value={githubKind}
                    onChange={(e) =>
                      setGithubKind(
                        e.target.value as "releases" | "commits" | "tags"
                      )
                    }
                    aria-label="GitHub feed type"
                  >
                    <option value="releases">GitHub Releases</option>
                    <option value="commits">GitHub Commits</option>
                    <option value="tags">GitHub Tags</option>
                  </select>
                )}
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting}
                >
                  {submitting ? "Checking..." : "+ Add Source"}
                </button>
              </div>

              {showScrapeForm && (
                <div className="scrape-box">
                  <p className="scrape-hint">
                    No native RSS found on that page. Provide CSS selectors to
                    scrape articles directly:
                  </p>
                  <div className="form-row">
                    <input
                      type="text"
                      className="input input-grow"
                      placeholder="Item container selector (e.g. article.post)"
                      value={itemSelector}
                      onChange={(e) => setItemSelector(e.target.value)}
                    />
                    <input
                      type="text"
                      className="input input-grow"
                      placeholder="Title selector (e.g. h2)"
                      value={titleSelector}
                      onChange={(e) => setTitleSelector(e.target.value)}
                    />
                    <input
                      type="text"
                      className="input input-grow"
                      placeholder="Link selector (e.g. a or :self)"
                      value={linkSelector}
                      onChange={(e) => setLinkSelector(e.target.value)}
                    />
                  </div>
                  <div className="form-row">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={submitting}
                      onClick={(e) => handleAddSource(e, true)}
                    >
                      {submitting ? "Saving..." : "Save as Scraper Source"}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setShowScrapeForm(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </form>
          </div>

          <div className="toolbar">
            <div className="search-row">
              <input
                type="search"
                className="input input-grow"
                placeholder="Filter configured sources..."
                value={sourcesSearch}
                onChange={(e) => setSourcesSearch(e.target.value)}
              />
            </div>
            <div className="filter-pills">
              <button
                type="button"
                className={`filter-pill ${sourcesCat === "all" ? "filter-pill-active" : ""}`}
                onClick={() => setSourcesCat("all")}
              >
                All ({feeds.length})
              </button>
              {CATEGORIES.map((cat) => {
                const count = feeds.filter((f) => f.category === cat).length;
                return (
                  <button
                    key={cat}
                    type="button"
                    className={`filter-pill ${sourcesCat === cat ? "filter-pill-active" : ""}`}
                    onClick={() => setSourcesCat(cat)}
                  >
                    {CATEGORY_META[cat].label} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          {loadingFeeds ? (
            <div className="card empty-state">Loading sources...</div>
          ) : filteredFeeds.length === 0 ? (
            <div className="card empty-state">
              <p>No sources match your filter.</p>
            </div>
          ) : (
            <div className="card-stack">
              {filteredFeeds.map((feed) => {
                const meta = CATEGORY_META[feed.category] || CATEGORY_META.website;
                return (
                  <div key={feed.id} className="card source-row">
                    <div
                      className={`source-info ${feed.enabled ? "" : "source-muted"}`}
                    >
                      <div className="source-title-line">
                        <span
                          className="badge"
                          style={{ color: meta.color, background: meta.bg }}
                        >
                          {meta.label}
                        </span>
                        {feed.type === "scrape" && (
                          <span className="pill">Scraper</span>
                        )}
                        <span className="source-name">{feed.name}</span>
                      </div>
                      <a
                        className="source-url"
                        href={feed.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {feed.url}
                      </a>
                    </div>

                    <div className="source-actions">
                      <button
                        type="button"
                        className={`toggle ${feed.enabled ? "toggle-on" : ""}`}
                        role="switch"
                        aria-checked={feed.enabled}
                        aria-label={`${feed.enabled ? "Mute" : "Enable"} ${feed.name}`}
                        title={feed.enabled ? "Enabled (click to mute)" : "Muted (click to enable)"}
                        onClick={() => handleToggleFeed(feed)}
                      >
                        <span className="toggle-knob" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() => handleRemoveFeed(feed)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
