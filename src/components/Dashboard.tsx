"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePwaInstall } from "@/components/PwaRegister";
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
  "reddit",
  "website",
  "instagram",
];

function createCategoryRecord<T>(init: () => T): Record<FeedCategory, T> {
  return {
    github: init(),
    youtube: init(),
    huggingface: init(),
    reddit: init(),
    website: init(),
    instagram: init(),
  };
}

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

function formatEditionDate(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function isYouTubeItem(item: TimelineItem): boolean {
  return (
    item.category === "youtube" ||
    /(?:^https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(
      item.link
    )
  );
}

type PlayerPlatform = "desktop" | "android" | "ios";
type AndroidPlayer = "newpipe" | "mpv";

function toExternalPlayerUrl(
  videoUrl: string,
  platform: PlayerPlatform,
  androidPlayer: AndroidPlayer = "newpipe"
): string {
  if (platform === "android") {
    try {
      const parsed = new URL(videoUrl);
      const scheme = parsed.protocol.replace(":", "");
      const target = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
      const pkg =
        androidPlayer === "mpv" ? "app.gyrolet.mpvrx" : "org.schabi.newpipe";
      const typePart = androidPlayer === "mpv" ? "type=video/*;" : "";
      return `intent://${target}#Intent;action=android.intent.action.VIEW;scheme=${scheme};${typePart}package=${pkg};S.browser_fallback_url=${encodeURIComponent(videoUrl)};end`;
    } catch {
      return videoUrl;
    }
  }
  return `mpv://open?url=${encodeURIComponent(videoUrl)}`;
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
  const [readIds, setReadIds] = useState<string[]>([]);
  const readIdsRef = useRef<string[]>([]);
  const pendingReadOpsRef = useRef<{
    adds: Set<string>;
    removes: Set<string>;
  }>({ adds: new Set(), removes: new Set() });
  const inFlightOpsRef = useRef<{
    adds: Set<string>;
    removes: Set<string>;
  }>({ adds: new Set(), removes: new Set() });
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushingReadRef = useRef<Promise<void> | null>(null);
  const lastReadSyncFetchRef = useRef(0);

  // Filters
  const [timelineCat, setTimelineCat] = useState<FeedCategory | "all">("all");
  const [timelineSource, setTimelineSource] = useState<string>("all");
  const [timelineSearch, setTimelineSearch] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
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

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [excludeShorts, setExcludeShorts] = useState(true);
  const [perFeedLimit, setPerFeedLimit] = useState(10);
  const [perFeedInput, setPerFeedInput] = useState("10");
  const [savingSettings, setSavingSettings] = useState(false);

  // Global action states
  const { canInstall, triggerInstall } = usePwaInstall();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [editionDate, setEditionDate] = useState("");
  const [indexOpen, setIndexOpen] = useState(true);
  const [expandedCats, setExpandedCats] = useState<
    Partial<Record<FeedCategory, boolean>>
  >({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [playerPlatform, setPlayerPlatform] = useState<PlayerPlatform>("desktop");
  const [androidPlayer, setAndroidPlayer] = useState<AndroidPlayer>("newpipe");
  const [externalPlayer, setExternalPlayer] = useState(true);
  const [rebuilding, setRebuilding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<{
    kind: "success" | "error" | "info";
    text: string;
  } | null>(null);

  useEffect(() => {
    setEditionDate(formatEditionDate());
    if (window.matchMedia("(max-width: 899px)").matches) {
      setIndexOpen(false);
    }
    const current = document.documentElement.dataset.theme;
    setTheme(current === "light" ? "light" : "dark");

    const ua = navigator.userAgent;
    if (/Android/i.test(ua)) {
      setPlayerPlatform("android");
    } else if (/iPhone|iPad|iPod/i.test(ua)) {
      setPlayerPlatform("ios");
    } else {
      setPlayerPlatform("desktop");
    }

    try {
      const saved = localStorage.getItem("wire-external-player");
      if (saved === "false") setExternalPlayer(false);
      const savedAndroidPlayer = localStorage.getItem("wire-android-player");
      if (savedAndroidPlayer === "mpv" || savedAndroidPlayer === "newpipe") {
        setAndroidPlayer(savedAndroidPlayer);
      }
    } catch {
      // Ignore storage failures
    }
  }, []);

  const toggleExternalPlayer = () => {
    const next = !externalPlayer;
    setExternalPlayer(next);
    try {
      localStorage.setItem("wire-external-player", String(next));
    } catch {
      // Ignore storage failures
    }
  };

  const toggleAndroidPlayer = () => {
    const next: AndroidPlayer = androidPlayer === "newpipe" ? "mpv" : "newpipe";
    setAndroidPlayer(next);
    try {
      localStorage.setItem("wire-android-player", next);
    } catch {
      // Ignore storage failures
    }
  };

  const toggleExcludeShorts = async () => {
    const next = !excludeShorts;
    setExcludeShorts(next);
    setSavingSettings(true);
    try {
      const res = await fetch("/api/feeds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exclude_shorts: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update setting");
      setToast({
        kind: "success",
        text: next
          ? "YouTube Shorts excluded. Click Rebuild Now to apply."
          : "YouTube Shorts included. Click Rebuild Now to apply.",
      });
    } catch (err) {
      setExcludeShorts(!next);
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to save setting",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSavePerFeedLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(0, Math.min(100, Math.floor(Number(perFeedInput) || 0)));
    setSavingSettings(true);
    try {
      const res = await fetch("/api/feeds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ per_feed_limit: parsed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update cap");
      setPerFeedLimit(data.per_feed_limit);
      setPerFeedInput(String(data.per_feed_limit));
      setToast({
        kind: "success",
        text:
          data.per_feed_limit === 0
            ? "Per-source cap disabled (unlimited). Click Rebuild Now to apply."
            : `Per-source cap set to ${data.per_feed_limit} items. Click Rebuild Now to apply.`,
      });
    } catch (err) {
      setToast({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to save cap",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("wire-theme", next);
    } catch {
      // Ignore storage failures
    }
  };

  const loadFeeds = useCallback(async () => {
    setLoadingFeeds(true);
    try {
      const res = await fetch("/api/feeds", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load feeds");
      setFeeds(data.feeds || []);
      setMode(data.mode || "local");
      setFeedXmlUrl(data.feedXmlUrl || null);
      if (typeof data.exclude_shorts === "boolean") {
        setExcludeShorts(data.exclude_shorts);
      }
      if (typeof data.per_feed_limit === "number") {
        setPerFeedLimit(data.per_feed_limit);
        setPerFeedInput(String(data.per_feed_limit));
      }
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

  const applyReadIds = useCallback((next: string[]) => {
    const trimmed = next.slice(-500);
    readIdsRef.current = trimmed;
    setReadIds(trimmed);
    try {
      localStorage.setItem("wire-read-ids", JSON.stringify(trimmed));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const mergePendingReadIds = useCallback((base: string[]) => {
    const pending = pendingReadOpsRef.current;
    const inFlight = inFlightOpsRef.current;

    const removeSet = new Set<string>(pending.removes);
    for (const id of inFlight.removes) {
      if (!pending.adds.has(id)) removeSet.add(id);
    }

    const addList: string[] = [];
    for (const id of inFlight.adds) {
      if (!pending.removes.has(id)) addList.push(id);
    }
    for (const id of pending.adds) {
      addList.push(id);
    }

    return Array.from(
      new Set([...base.filter((id) => !removeSet.has(id)), ...addList])
    ).slice(-500);
  }, []);

  const loadReadState = useCallback(async () => {
    try {
      const cached = localStorage.getItem("wire-read-ids");
      if (cached) {
        const parsed = JSON.parse(cached) as unknown;
        if (Array.isArray(parsed)) {
          const cleaned = mergePendingReadIds(
            parsed.filter((x): x is string => typeof x === "string")
          );
          readIdsRef.current = cleaned;
          setReadIds(cleaned);
        }
      }
    } catch {
      // Ignore storage errors
    }

    lastReadSyncFetchRef.current = Date.now();

    try {
      const res = await fetch("/api/read", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { readIds?: string[] };
      if (Array.isArray(data.readIds)) {
        applyReadIds(mergePendingReadIds(data.readIds));
      }
    } catch {
      // Keep local cache if offline
    }
  }, [applyReadIds, mergePendingReadIds]);

  const flushReadOps = useCallback((notifyOnError = false) => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (flushingReadRef.current) {
      return flushingReadRef.current;
    }

    const run = async () => {
      try {
        while (
          pendingReadOpsRef.current.adds.size > 0 ||
          pendingReadOpsRef.current.removes.size > 0
        ) {
          const batchAdds = Array.from(pendingReadOpsRef.current.adds);
          const batchRemoves = Array.from(pendingReadOpsRef.current.removes);
          pendingReadOpsRef.current.adds.clear();
          pendingReadOpsRef.current.removes.clear();

          inFlightOpsRef.current = {
            adds: new Set(batchAdds),
            removes: new Set(batchRemoves),
          };

          const sendBatch = async (ids: string[], read: boolean) => {
            const res = await fetch("/api/read", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ids, read }),
              keepalive: true,
            });
            if (!res.ok) {
              const errData = (await res.json().catch(() => ({}))) as {
                error?: string;
              };
              throw new Error(errData.error || "Failed to sync read state");
            }
          };

          try {
            if (batchAdds.length > 0) {
              await sendBatch(batchAdds, true);
              inFlightOpsRef.current.adds.clear();
            }
            if (batchRemoves.length > 0) {
              await sendBatch(batchRemoves, false);
              inFlightOpsRef.current.removes.clear();
            }
          } catch (err) {
            // Re-queue unsynced IDs unless overridden by a newer user action
            for (const id of inFlightOpsRef.current.adds) {
              if (!pendingReadOpsRef.current.removes.has(id)) {
                pendingReadOpsRef.current.adds.add(id);
              }
            }
            for (const id of inFlightOpsRef.current.removes) {
              if (!pendingReadOpsRef.current.adds.has(id)) {
                pendingReadOpsRef.current.removes.add(id);
              }
            }
            inFlightOpsRef.current = { adds: new Set(), removes: new Set() };

            if (notifyOnError) {
              setToast({
                kind: "error",
                text:
                  err instanceof Error
                    ? err.message
                    : "Could not sync read state to GitHub.",
              });
            }
            break;
          }
        }
      } finally {
        inFlightOpsRef.current = { adds: new Set(), removes: new Set() };
        flushingReadRef.current = null;
      }
    };

    const promise = run();
    flushingReadRef.current = promise;
    return promise;
  }, []);

  const markItemsRead = useCallback(
    async (itemIds: string[], read: boolean, notifyOnError = false) => {
      const cleanIds = itemIds.filter(Boolean);
      if (cleanIds.length === 0) return;

      const prev = readIdsRef.current;
      const targets =
        read && !notifyOnError
          ? cleanIds.filter((id) => !prev.includes(id))
          : cleanIds;
      if (targets.length === 0) return;

      const targetSet = new Set(targets);
      const next = read
        ? Array.from(new Set([...prev, ...targets])).slice(-500)
        : prev.filter((id) => !targetSet.has(id));
      applyReadIds(next);

      for (const itemId of targets) {
        if (read) {
          pendingReadOpsRef.current.removes.delete(itemId);
          pendingReadOpsRef.current.adds.add(itemId);
        } else {
          pendingReadOpsRef.current.adds.delete(itemId);
          pendingReadOpsRef.current.removes.add(itemId);
        }
      }

      if (notifyOnError) {
        await flushReadOps(true);
        return;
      }

      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
      }
      flushTimerRef.current = setTimeout(() => {
        flushTimerRef.current = null;
        void flushReadOps(false);
      }, 150);
    },
    [applyReadIds, flushReadOps]
  );

  const setItemRead = useCallback(
    (itemId: string, read: boolean, notifyOnError = false) =>
      markItemsRead([itemId], read, notifyOnError),
    [markItemsRead]
  );

  useEffect(() => {
    void loadFeeds();
    void loadTimeline();
    void loadReadState();
  }, [loadFeeds, loadTimeline, loadReadState]);

  // Catch link activations in capture phase so custom link openers or middle-clicks cannot swallow them
  useEffect(() => {
    let pendingPointer: {
      id: string;
      anchor: HTMLAnchorElement;
      button: number;
      x: number;
      y: number;
      time: number;
    } | null = null;

    const findDispatchLink = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return null;
      const anchor = target.closest("a[data-dispatch-link][href]");
      if (!(anchor instanceof HTMLAnchorElement)) return null;
      const id = anchor
        .closest("[data-dispatch-id]")
        ?.getAttribute("data-dispatch-id");
      if (!id) return null;
      return { id, anchor };
    };

    const onPointerDownCapture = (e: PointerEvent) => {
      if ((e.button !== 0 && e.button !== 1) || e.altKey) {
        pendingPointer = null;
        return;
      }
      const match = findDispatchLink(e.target);
      pendingPointer = match
        ? {
            id: match.id,
            anchor: match.anchor,
            button: e.button,
            x: e.clientX,
            y: e.clientY,
            time: Date.now(),
          }
        : null;
    };

    const onPointerUpCapture = (e: PointerEvent) => {
      const pending = pendingPointer;
      pendingPointer = null;
      if (!pending || e.button !== pending.button || e.altKey) return;
      if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > 8) return;
      const match = findDispatchLink(e.target);
      if (match && match.anchor === pending.anchor) {
        void setItemRead(pending.id, true);
      }
    };

    const onBlur = () => {
      const pending = pendingPointer;
      pendingPointer = null;
      if (!pending) return;
      if (
        Date.now() - pending.time < 400 &&
        document.activeElement === pending.anchor
      ) {
        void setItemRead(pending.id, true);
      }
    };

    const onClickOrAuxClickCapture = (e: MouseEvent) => {
      if (e.altKey) return;
      if (e.type === "auxclick" && e.button !== 1) return;
      if (e.type === "click" && e.button !== 0) return;
      const match = findDispatchLink(e.target);
      if (match) {
        void setItemRead(match.id, true);
      }
    };

    const onPageHide = () => {
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (typeof navigator.sendBeacon !== "function") return;

      const pending = pendingReadOpsRef.current;
      const inFlight = inFlightOpsRef.current;
      const adds = Array.from(
        new Set([
          ...Array.from(inFlight.adds).filter((id) => !pending.removes.has(id)),
          ...pending.adds,
        ])
      );
      const removes = Array.from(
        new Set([
          ...Array.from(inFlight.removes).filter((id) => !pending.adds.has(id)),
          ...pending.removes,
        ])
      );
      pending.adds.clear();
      pending.removes.clear();

      if (adds.length > 0) {
        navigator.sendBeacon(
          "/api/read",
          new Blob([JSON.stringify({ ids: adds, read: true })], {
            type: "application/json",
          })
        );
      }
      if (removes.length > 0) {
        navigator.sendBeacon(
          "/api/read",
          new Blob([JSON.stringify({ ids: removes, read: false })], {
            type: "application/json",
          })
        );
      }
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastReadSyncFetchRef.current < 60_000) return;
      void loadReadState();
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key !== "wire-read-ids" || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue) as unknown;
        if (Array.isArray(parsed)) {
          const cleaned = mergePendingReadIds(
            parsed.filter((x): x is string => typeof x === "string")
          );
          readIdsRef.current = cleaned;
          setReadIds(cleaned);
        }
      } catch {
        // Ignore malformed storage data
      }
    };

    window.addEventListener("pointerdown", onPointerDownCapture, true);
    window.addEventListener("pointerup", onPointerUpCapture, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("click", onClickOrAuxClickCapture, true);
    window.addEventListener("auxclick", onClickOrAuxClickCapture, true);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("storage", onStorage);

    return () => {
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      window.removeEventListener("pointerdown", onPointerDownCapture, true);
      window.removeEventListener("pointerup", onPointerUpCapture, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("click", onClickOrAuxClickCapture, true);
      window.removeEventListener("auxclick", onClickOrAuxClickCapture, true);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [loadReadState, mergePendingReadIds, setItemRead]);

  const resolvedEndpoint = feedXmlUrl || "/feed.xml";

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
            : `Added "${data.feed.name}" locally. Click "Rebuild Now" to refresh dispatches.`,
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

  const sourcesByCategory = useMemo(() => {
    const grouped = createCategoryRecord<{ name: string; count: number }[]>(
      () => []
    );
    const maps = createCategoryRecord<Map<string, number>>(() => new Map());
    for (const f of feeds) {
      if (f.enabled && f.category in maps) {
        maps[f.category].set(f.name, 0);
      }
    }
    for (const item of items) {
      if (item.category in maps) {
        maps[item.category].set(
          item.source,
          (maps[item.category].get(item.source) || 0) + 1
        );
      }
    }
    for (const cat of CATEGORIES) {
      grouped[cat] = Array.from(maps[cat].entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    return grouped;
  }, [feeds, items]);

  const toggleCatExpanded = (cat: FeedCategory) => {
    setExpandedCats((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  const timelineCategoryCounts = useMemo(() => {
    const counts = createCategoryRecord(() => 0);
    for (const item of items) {
      if (item.category in counts) counts[item.category] += 1;
    }
    return counts;
  }, [items]);

  const sourceCategoryCounts = useMemo(() => {
    const counts = createCategoryRecord(() => 0);
    for (const f of feeds) {
      if (f.category in counts) counts[f.category] += 1;
    }
    return counts;
  }, [feeds]);

  const readSet = useMemo(() => new Set(readIds), [readIds]);

  const unreadCount = useMemo(
    () => items.filter((item) => !readSet.has(item.id)).length,
    [items, readSet]
  );

  const filteredItems = useMemo(() => {
    const q = timelineSearch.trim().toLowerCase();
    return items
      .filter((item) => {
        if (unreadOnly && readSet.has(item.id)) return false;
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
      })
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  }, [items, unreadOnly, readSet, timelineCat, timelineSource, timelineSearch]);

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

  const activeIndexSummary =
    tab === "timeline"
      ? timelineSource !== "all"
        ? timelineSource
        : timelineCat !== "all"
          ? `${CATEGORY_META[timelineCat].label} (${timelineCategoryCounts[timelineCat]})`
          : `All Sections (${items.length})`
      : sourcesCat === "all"
        ? `All Sections (${feeds.length})`
        : CATEGORY_META[sourcesCat].label;

  const leadItem = filteredItems[0] || null;
  const restItems = filteredItems.slice(1);
  const filteredUnreadIds = useMemo(
    () =>
      filteredItems
        .filter((item) => !readSet.has(item.id))
        .map((item) => item.id),
    [filteredItems, readSet]
  );

  useEffect(() => {
    if (tab !== "timeline") return;

    const scrollToItem = (id: string) => {
      requestAnimationFrame(() => {
        const el = document.querySelector(
          `[data-dispatch-id="${CSS.escape(id)}"]`
        );
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isTyping =
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        Boolean(target?.isContentEditable);

      if (e.key === "Escape") {
        if (document.activeElement === searchInputRef.current) {
          searchInputRef.current?.blur();
        } else {
          setSelectedId(null);
        }
        return;
      }

      if (isTyping) return;

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (e.key === "u") {
        e.preventDefault();
        setUnreadOnly((v) => !v);
        return;
      }

      if (filteredItems.length === 0) return;

      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        const curIdx = selectedId
          ? filteredItems.findIndex((it) => it.id === selectedId)
          : -1;
        const nextIdx =
          curIdx < 0
            ? 0
            : Math.min(filteredItems.length - 1, curIdx + 1);
        const nextId = filteredItems[nextIdx].id;
        setSelectedId(nextId);
        scrollToItem(nextId);
        return;
      }

      if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        const curIdx = selectedId
          ? filteredItems.findIndex((it) => it.id === selectedId)
          : -1;
        const nextIdx = curIdx <= 0 ? 0 : curIdx - 1;
        const nextId = filteredItems[nextIdx].id;
        setSelectedId(nextId);
        scrollToItem(nextId);
        return;
      }

      const activeItem = selectedId
        ? filteredItems.find((it) => it.id === selectedId) || null
        : null;
      if (!activeItem) return;

      if (e.key === "m") {
        e.preventDefault();
        void setItemRead(activeItem.id, !readSet.has(activeItem.id), true);
        return;
      }

      if (
        (e.key === "o" || e.key === "Enter") &&
        tag !== "button" &&
        tag !== "a"
      ) {
        if (!activeItem.link) return;
        e.preventDefault();
        void setItemRead(activeItem.id, true);
        if (
          externalPlayer &&
          playerPlatform !== "ios" &&
          isYouTubeItem(activeItem)
        ) {
          window.location.assign(
            toExternalPlayerUrl(activeItem.link, playerPlatform, androidPlayer)
          );
        } else {
          window.open(activeItem.link, "_blank", "noopener,noreferrer");
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, filteredItems, selectedId, readSet, externalPlayer, playerPlatform, androidPlayer]);

  return (
    <div className="shell">
      <header className="masthead">
        <div className="dateline-bar">
          <div className="dateline-group">
            <span className="live-dot">
              {mode === "github" ? "GitHub Sync" : "Local Press"}
            </span>
            {editionDate && <span>{editionDate}</span>}
          </div>
          <div className="dateline-group">
            <span>{feeds.filter((f) => f.enabled).length} Active Feeds</span>
            <button
              type="button"
              className="dateline-rebuild-btn"
              onClick={handleRebuild}
              disabled={rebuilding}
              title={
                lastBuilt
                  ? `Built ${formatRelativeTime(lastBuilt)} — click to rebuild feed`
                  : "Click to rebuild feed"
              }
            >
              <span className="dateline-rebuild-idle">
                {rebuilding
                  ? "Running Press..."
                  : lastBuilt
                    ? `Built ${formatRelativeTime(lastBuilt)}`
                    : "Rebuild Now"}
              </span>
              <span className="dateline-rebuild-hover" aria-hidden="true">
                {rebuilding ? "Running Press..." : "Rebuild Now"}
              </span>
            </button>
          </div>
        </div>

        <div className="masthead-main">
          <div className="masthead-brand">
            <p className="masthead-kicker">Universal Syndication Wire</p>
            <h1 className="masthead-title">
              <button
                type="button"
                className="masthead-home-btn"
                onClick={() => {
                  setTab("timeline");
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                title="Back to Reading Room"
              >
                The Wire.
              </button>
            </h1>
            <p className="masthead-sub">
              A universal feed for the channels and websites I follow, built to
              reduce unnecessary cognitive load.
            </p>
          </div>
        </div>
      </header>

      {toast && (
        <div
          className={`notice notice-${toast.kind}`}
          role={toast.kind === "error" ? "alert" : "status"}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => setToast(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="workspace">
        <aside className="index-rail" aria-label="Wire navigation and index">
          <div className="rail-section">
            <h2 className="rail-heading">Edition Desk</h2>
            <div className="desk-nav" role="tablist" aria-label="Dashboard views">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "timeline"}
                className={`desk-tab ${tab === "timeline" ? "desk-tab-active" : ""}`}
                onClick={() => setTab("timeline")}
              >
                <span>Reading Room</span>
                <span className="mono-count">{items.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "sources"}
                className={`desk-tab ${tab === "sources" ? "desk-tab-active" : ""}`}
                onClick={() => setTab("sources")}
              >
                <span>Source Desk</span>
                <span className="mono-count">{feeds.length}</span>
              </button>
            </div>
          </div>

          <div className="rail-section rail-section-index">
            <button
              type="button"
              className="rail-collapse-btn"
              aria-expanded={indexOpen}
              onClick={() => setIndexOpen((open) => !open)}
            >
              <span className="rail-heading" style={{ margin: 0 }}>
                Section Index
              </span>
              <span className="rail-collapse-meta">
                {!indexOpen && (
                  <span className="rail-collapse-active">
                    {activeIndexSummary}
                  </span>
                )}
                <span aria-hidden="true">{indexOpen ? "▾" : "▸"}</span>
              </span>
            </button>
            {indexOpen &&
              (tab === "timeline" ? (
                <div className="ledger-list">
                  <button
                    type="button"
                    className={`ledger-btn ${timelineCat === "all" && timelineSource === "all" ? "ledger-btn-active" : ""}`}
                    onClick={() => {
                      setTimelineCat("all");
                      setTimelineSource("all");
                    }}
                  >
                    <span className="ledger-name">All Sections</span>
                    <span className="mono-count">{items.length}</span>
                  </button>
                  {CATEGORIES.map((cat) => {
                    const catSources = sourcesByCategory[cat];
                    const isExpanded = Boolean(expandedCats[cat]);
                    const isCatActive =
                      timelineCat === cat && timelineSource === "all";
                    return (
                      <div key={cat} className="ledger-group">
                        <div className="ledger-group-row">
                          <button
                            type="button"
                            className={`ledger-btn ledger-group-main ${isCatActive ? "ledger-btn-active" : ""}`}
                            onClick={() => {
                              setTimelineCat(cat);
                              setTimelineSource("all");
                              if (catSources.length > 0) {
                                setExpandedCats((prev) => ({
                                  ...prev,
                                  [cat]: true,
                                }));
                              }
                            }}
                          >
                            <span className="ledger-name">
                              {CATEGORY_META[cat].label}
                            </span>
                            <span className="mono-count">
                              {timelineCategoryCounts[cat]}
                            </span>
                          </button>
                          {catSources.length > 0 && (
                            <button
                              type="button"
                              className="ledger-chevron-btn"
                              aria-expanded={isExpanded}
                              aria-label={`Toggle ${CATEGORY_META[cat].label} sources`}
                              onClick={() => toggleCatExpanded(cat)}
                            >
                              <span aria-hidden="true">
                                {isExpanded ? "▾" : "▸"}
                              </span>
                            </button>
                          )}
                        </div>
                        {isExpanded && catSources.length > 0 && (
                          <div className="ledger-sublist">
                            {catSources.map((src) => (
                              <button
                                key={src.name}
                                type="button"
                                className={`ledger-btn ledger-sub-btn ${timelineSource === src.name ? "ledger-btn-active" : ""}`}
                                onClick={() => {
                                  setTimelineCat(cat);
                                  setTimelineSource(src.name);
                                }}
                                title={src.name}
                              >
                                <span className="ledger-name">{src.name}</span>
                                <span className="mono-count">{src.count}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="ledger-list">
                  <button
                    type="button"
                    className={`ledger-btn ${sourcesCat === "all" ? "ledger-btn-active" : ""}`}
                    onClick={() => setSourcesCat("all")}
                  >
                    <span className="ledger-name">All Sections</span>
                    <span className="mono-count">{feeds.length}</span>
                  </button>
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`ledger-btn ${sourcesCat === cat ? "ledger-btn-active" : ""}`}
                      onClick={() => setSourcesCat(cat)}
                    >
                      <span className="ledger-name">
                        {CATEGORY_META[cat].label}
                      </span>
                      <span className="mono-count">
                        {sourceCategoryCounts[cat]}
                      </span>
                    </button>
                  ))}
                </div>
              ))}
          </div>
        </aside>

        <main className="main-column" key={tab}>
          {tab === "timeline" ? (
            <section aria-label="Feed timeline">
              <div className="toolbar">
                <input
                  ref={searchInputRef}
                  type="search"
                  className="input input-grow"
                  placeholder="Search dispatches, repositories, creators... (press /)"
                  value={timelineSearch}
                  onChange={(e) => setTimelineSearch(e.target.value)}
                  aria-label="Search dispatches"
                />
                <select
                  className="select"
                  value={timelineCat}
                  onChange={(e) => {
                    setTimelineCat(e.target.value as FeedCategory | "all");
                    setTimelineSource("all");
                  }}
                  aria-label="Filter by category"
                >
                  <option value="all">All categories ({items.length})</option>
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_META[cat].label} ({timelineCategoryCounts[cat]})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`btn ${unreadOnly ? "btn-press" : ""}`}
                  aria-pressed={unreadOnly}
                  onClick={() => setUnreadOnly((v) => !v)}
                >
                  Unread Only ({unreadCount})
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={filteredUnreadIds.length === 0}
                  onClick={() => void markItemsRead(filteredUnreadIds, true, true)}
                  title={
                    filteredUnreadIds.length > 0
                      ? `Mark ${filteredUnreadIds.length} visible items as read`
                      : "All visible dispatches are read"
                  }
                >
                  Mark All Read
                </button>
              </div>

              {loadingTimeline ? (
                <div className="empty-box">Typesetting dispatches...</div>
              ) : !leadItem ? (
                <div className="empty-box">
                  <p>
                    {items.length === 0
                      ? "No dispatches have been compiled into feed.xml yet."
                      : "No dispatches match your current section or search query."}
                  </p>
                  {items.length === 0 && (
                    <button
                      type="button"
                      className="btn btn-press"
                      onClick={handleRebuild}
                      disabled={rebuilding}
                    >
                      {rebuilding ? "Running Press..." : "Compile Feed Now"}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <article
                    data-dispatch-id={leadItem.id}
                    className={`lead-story ${readSet.has(leadItem.id) ? "is-read" : ""} ${selectedId === leadItem.id ? "is-kb-selected" : ""}`}
                  >
                    <div className="lead-kicker">
                      <span className="lead-flag">Lead Dispatch</span>
                      <span>•</span>
                      <span className={`stamp stamp-${leadItem.category}`}>
                        {CATEGORY_META[leadItem.category].label}
                      </span>
                      <span className="dispatch-source">{leadItem.source}</span>
                      <span>•</span>
                      <time dateTime={leadItem.publishedAt}>
                        {formatRelativeTime(leadItem.publishedAt)}
                      </time>
                      {readSet.has(leadItem.id) && (
                        <span className="read-stamp">READ</span>
                      )}
                      <button
                        type="button"
                        className="btn-inline-read"
                        onClick={() =>
                          void setItemRead(
                            leadItem.id,
                            !readSet.has(leadItem.id),
                            true
                          )
                        }
                      >
                        {readSet.has(leadItem.id) ? "Mark unread" : "Mark read"}
                      </button>
                    </div>

                    <h2 className="lead-title">
                      {leadItem.link ? (
                        externalPlayer &&
                        playerPlatform !== "ios" &&
                        isYouTubeItem(leadItem) ? (
                          <a
                            data-dispatch-link="true"
                            href={toExternalPlayerUrl(
                              leadItem.link,
                              playerPlatform,
                              androidPlayer
                            )}
                          >
                            {leadItem.title}
                          </a>
                        ) : (
                          <a
                            data-dispatch-link="true"
                            href={leadItem.link}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {leadItem.title}
                          </a>
                        )
                      ) : (
                        leadItem.title
                      )}
                    </h2>

                    {leadItem.summary && (
                      <p className="lead-deck">{leadItem.summary}</p>
                    )}

                    {leadItem.link && (
                      <div className="lead-footer">
                        <span>NO. 01</span>
                        {externalPlayer &&
                        playerPlatform !== "ios" &&
                        isYouTubeItem(leadItem) ? (
                          <span className="lead-actions">
                            <a
                              data-dispatch-link="true"
                              className="read-link newpipe-link"
                              href={toExternalPlayerUrl(
                                leadItem.link,
                                playerPlatform,
                                androidPlayer
                              )}
                            >
                              {playerPlatform === "android"
                                ? androidPlayer === "newpipe"
                                  ? "Open in NewPipe →"
                                  : "Play in mpvRx →"
                                : "Play in MPV →"}
                            </a>
                            <a
                              data-dispatch-link="true"
                              className="yt-web-link"
                              href={leadItem.link}
                              target="_blank"
                              rel="noreferrer"
                            >
                              YouTube ↗
                            </a>
                          </span>
                        ) : (
                          <a
                            data-dispatch-link="true"
                            className="read-link"
                            href={leadItem.link}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open Original Dispatch →
                          </a>
                        )}
                      </div>
                    )}
                  </article>

                  <div className="dispatch-list">
                    {restItems.map((item, idx) => {
                      const meta =
                        CATEGORY_META[item.category] || CATEGORY_META.website;
                      const num = String(idx + 2).padStart(2, "0");
                      const isRead = readSet.has(item.id);
                      const useExternal =
                        externalPlayer &&
                        playerPlatform !== "ios" &&
                        isYouTubeItem(item) &&
                        Boolean(item.link);
                      return (
                        <article
                          key={item.id}
                          data-dispatch-id={item.id}
                          className={`dispatch-row ${isRead ? "is-read" : ""} ${selectedId === item.id ? "is-kb-selected" : ""}`}
                        >
                          <div className="dispatch-num" aria-hidden="true">
                            {num}
                          </div>
                          <div>
                            <div className="dispatch-meta">
                              <span className={`stamp stamp-${item.category}`}>
                                {meta.short}
                              </span>
                              <span className="dispatch-source">
                                {item.source}
                              </span>
                              <span>•</span>
                              <time
                                className="dispatch-time"
                                dateTime={item.publishedAt}
                              >
                                {formatRelativeTime(item.publishedAt)}
                              </time>
                              {useExternal && (
                                <>
                                  <span className="newpipe-tag">
                                    {playerPlatform === "android"
                                      ? androidPlayer === "newpipe"
                                        ? "NEWPIPE"
                                        : "MPVRX"
                                      : "MPV"}
                                  </span>
                                  <a
                                    data-dispatch-link="true"
                                    className="yt-web-link"
                                    href={item.link}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    YT ↗
                                  </a>
                                </>
                              )}
                              {isRead && (
                                <span className="read-stamp">READ</span>
                              )}
                              <button
                                type="button"
                                className="btn-inline-read"
                                onClick={() =>
                                  void setItemRead(item.id, !isRead, true)
                                }
                              >
                                {isRead ? "Mark unread" : "Mark read"}
                              </button>
                            </div>
                            <h3 className="dispatch-title">
                              {item.link ? (
                                useExternal ? (
                                  <a
                                    data-dispatch-link="true"
                                    href={toExternalPlayerUrl(
                                      item.link,
                                      playerPlatform,
                                      androidPlayer
                                    )}
                                  >
                                    {item.title}
                                  </a>
                                ) : (
                                  <a
                                    data-dispatch-link="true"
                                    href={item.link}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {item.title}
                                  </a>
                                )
                              ) : (
                                item.title
                              )}
                            </h3>
                            {item.summary && (
                              <p className="dispatch-summary">{item.summary}</p>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  <p className="shortcut-bar" aria-label="Keyboard shortcuts">
                    <code>j</code>/<code>k</code> navigate · <code>o</code>/
                    <code>Enter</code> open · <code>m</code> read/unread ·{" "}
                    <code>u</code> unread filter · <code>/</code> search
                  </p>
                </>
              )}
            </section>
          ) : (
            <section aria-label="Manage sources">
              <div className="desk-controls-bar">
                <div className="desk-controls-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={handleCopyFeedUrl}
                  >
                    {copied ? "Copied feed.xml" : "Copy feed.xml"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-press"
                    onClick={handleRebuild}
                    disabled={rebuilding}
                  >
                    {rebuilding ? "Running Press..." : "Rebuild Now"}
                  </button>
                </div>

                <button
                  type="button"
                  className="btn"
                  aria-expanded={settingsOpen}
                  onClick={() => setSettingsOpen((open) => !open)}
                >
                  Settings {settingsOpen ? "▴" : "▾"}
                </button>
              </div>

              {settingsOpen && (
                <div className="desk-panel settings-drawer">
                  <div className="settings-grid">
                    <div className="settings-row">
                      <div>
                        <div className="settings-label">Appearance</div>
                        <div className="settings-hint">
                          Switch between Nocturnal Pressroom and Paper Mode
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn"
                        onClick={toggleTheme}
                        aria-pressed={theme === "dark"}
                        aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
                      >
                        {theme === "dark" ? "Paper Mode" : "Dark Mode"}
                      </button>
                    </div>

                    <div className="settings-row">
                      <div>
                        <div className="settings-label">
                          {playerPlatform === "android"
                            ? androidPlayer === "mpv"
                              ? "YouTube → mpvRx"
                              : "YouTube → NewPipe"
                            : "YouTube → MPV"}
                        </div>
                        <div className="settings-hint">
                          {playerPlatform === "android"
                            ? androidPlayer === "mpv"
                              ? "Open YouTube links directly in mpvRx"
                              : "Open YouTube links directly in NewPipe on Android"
                            : "Open YouTube links directly in MPV player"}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`switch ${externalPlayer ? "switch-on" : ""}`}
                        role="switch"
                        aria-checked={externalPlayer}
                        aria-label={
                          playerPlatform === "android"
                            ? androidPlayer === "mpv"
                              ? "Open YouTube videos in mpvRx"
                              : "Open YouTube videos in NewPipe"
                            : "Open YouTube videos in MPV"
                        }
                        onClick={toggleExternalPlayer}
                      >
                        <span className="switch-knob" />
                      </button>
                    </div>

                    {playerPlatform === "android" && (
                      <div className="settings-row">
                        <div>
                          <div className="settings-label">
                            Android Player:{" "}
                            {androidPlayer === "mpv" ? "mpvRx" : "NewPipe"}
                          </div>
                          <div className="settings-hint">
                            Toggle external YouTube playback between NewPipe and
                            mpvRx
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn"
                          onClick={toggleAndroidPlayer}
                          aria-pressed={androidPlayer === "mpv"}
                          aria-label={`Switch Android player to ${androidPlayer === "mpv" ? "NewPipe" : "mpvRx"}`}
                        >
                          {androidPlayer === "mpv" ? "Use NewPipe" : "Use mpvRx"}
                        </button>
                      </div>
                    )}

                    <div className="settings-row">
                      <div>
                        <div className="settings-label">Filter YouTube Shorts</div>
                        <div className="settings-hint">
                          Skip /shorts/ entries when building the universal feed
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`switch ${excludeShorts ? "switch-on" : ""}`}
                        role="switch"
                        aria-checked={excludeShorts}
                        aria-label="Exclude YouTube Shorts from feed"
                        disabled={savingSettings}
                        onClick={() => void toggleExcludeShorts()}
                      >
                        <span className="switch-knob" />
                      </button>
                    </div>

                    <div className="settings-row">
                      <div>
                        <div className="settings-label">Per-Source Cap</div>
                        <div className="settings-hint">
                          Max items kept per feed ({perFeedLimit === 0 ? "unlimited" : `currently ${perFeedLimit}`})
                        </div>
                      </div>
                      <form
                        className="cap-form"
                        onSubmit={(e) => void handleSavePerFeedLimit(e)}
                      >
                        <input
                          type="number"
                          min={0}
                          max={100}
                          className="input cap-input"
                          value={perFeedInput}
                          onChange={(e) => setPerFeedInput(e.target.value)}
                          aria-label="Per-source item limit"
                        />
                        <button
                          type="submit"
                          className="btn btn-quiet"
                          disabled={savingSettings}
                        >
                          Save
                        </button>
                      </form>
                    </div>

                    <div className="settings-row">
                      <div style={{ minWidth: 0 }}>
                        <div className="settings-label">Universal Endpoint</div>
                        <code className="endpoint-url" style={{ margin: "0.2rem 0 0" }}>
                          {resolvedEndpoint}
                        </code>
                      </div>
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={handleCopyFeedUrl}
                      >
                        {copied ? "Copied!" : "Copy RSS Link"}
                      </button>
                    </div>

                    {canInstall && (
                      <div className="settings-row">
                        <div>
                          <div className="settings-label">Install App (PWA)</div>
                          <div className="settings-hint">
                            Install The Wire as a standalone app on this device
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => void triggerInstall()}
                        >
                          Install App
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="desk-panel">
                <div className="panel-header">
                  <h2 className="panel-title">Subscribe New Source</h2>
                  <span className="panel-hint">
                    Auto-discovers GitHub, YouTube, Websites &amp; RSS URLs
                  </span>
                </div>

                <form
                  className="form-grid"
                  onSubmit={(e) => handleAddSource(e, false)}
                >
                  <div className="form-row">
                    <input
                      type="text"
                      className="input input-grow"
                      placeholder="Paste GitHub repo, YouTube @handle, Reddit r/sub, Hugging Face, or Website URL..."
                      value={urlInput}
                      onChange={(e) => {
                        setUrlInput(e.target.value);
                        if (toast) setToast(null);
                      }}
                      aria-label="Source URL"
                      required
                    />
                    <select
                      className="select"
                      value={categoryInput}
                      onChange={(e) =>
                        setCategoryInput(
                          e.target.value as FeedCategory | "auto"
                        )
                      }
                      aria-label="Source category"
                    >
                      <option value="auto">Auto-detect</option>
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
                      placeholder="Optional display name (auto-filled if left blank)"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      aria-label="Display name"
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
                        aria-label="GitHub feed stream"
                      >
                        <option value="releases">GitHub Releases</option>
                        <option value="commits">GitHub Commits</option>
                        <option value="tags">GitHub Tags</option>
                      </select>
                    )}
                    <button
                      type="submit"
                      className="btn btn-press"
                      disabled={submitting}
                    >
                      {submitting ? "Resolving..." : "+ Add to Wire"}
                    </button>
                  </div>

                  {showScrapeForm && (
                    <div className="scrape-drawer">
                      <p className="scrape-note">
                        No native RSS/Atom feed detected. Specify CSS selectors
                        to extract items directly from this page:
                      </p>
                      <div className="form-row">
                        <input
                          type="text"
                          className="input input-grow"
                          placeholder="Item container (e.g. article.post)"
                          value={itemSelector}
                          onChange={(e) => setItemSelector(e.target.value)}
                          aria-label="Item container CSS selector"
                        />
                        <input
                          type="text"
                          className="input input-grow"
                          placeholder="Title selector (e.g. h2)"
                          value={titleSelector}
                          onChange={(e) => setTitleSelector(e.target.value)}
                          aria-label="Title CSS selector"
                        />
                        <input
                          type="text"
                          className="input input-grow"
                          placeholder="Link selector (e.g. a or :self)"
                          value={linkSelector}
                          onChange={(e) => setLinkSelector(e.target.value)}
                          aria-label="Link CSS selector"
                        />
                      </div>
                      <div className="form-row">
                        <button
                          type="button"
                          className="btn btn-press"
                          disabled={submitting}
                          onClick={(e) => handleAddSource(e, true)}
                        >
                          {submitting ? "Saving..." : "Save Scraper Source"}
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
                <input
                  type="search"
                  className="input input-grow"
                  placeholder="Filter configured sources by name or URL..."
                  value={sourcesSearch}
                  onChange={(e) => setSourcesSearch(e.target.value)}
                  aria-label="Filter sources"
                />
              </div>

              {loadingFeeds ? (
                <div className="empty-box">Loading source ledger...</div>
              ) : filteredFeeds.length === 0 ? (
                <div className="empty-box">
                  <p>No configured sources match this filter.</p>
                </div>
              ) : (
                <div>
                  {filteredFeeds.map((feed) => {
                    const meta =
                      CATEGORY_META[feed.category] || CATEGORY_META.website;
                    return (
                      <div key={feed.id} className="source-ledger-row">
                        <div
                          className={`source-info ${feed.enabled ? "" : "source-muted"}`}
                        >
                          <div className="source-top">
                            <span className={`stamp stamp-${feed.category}`}>
                              {meta.label}
                            </span>
                            {feed.type === "scrape" && (
                              <span className="source-type-tag">Scraper</span>
                            )}
                            {feed.type === "hf_models" && (
                              <span className="source-type-tag">Models</span>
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

                        <div className="source-controls">
                          <div className="switch-wrap">
                            <span className="switch-label">
                              {feed.enabled ? "LIVE" : "MUTED"}
                            </span>
                            <button
                              type="button"
                              className={`switch ${feed.enabled ? "switch-on" : ""}`}
                              role="switch"
                              aria-checked={feed.enabled}
                              aria-label={`${feed.enabled ? "Mute" : "Enable"} ${feed.name}`}
                              onClick={() => handleToggleFeed(feed)}
                            >
                              <span className="switch-knob" />
                            </button>
                          </div>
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
      </div>
    </div>
  );
}
