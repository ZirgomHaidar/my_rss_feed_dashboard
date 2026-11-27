import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import * as yaml from "js-yaml";
import type { FeedsConfig } from "./types";

const execFileAsync = promisify(execFile);

const LOCAL_FEEDS_PATH = path.join(process.cwd(), "feeds.yaml");

function getGitHubEnv() {
  const token = process.env.GITHUB_TOKEN?.trim();
  const repo = process.env.GITHUB_REPO?.trim();
  const branch = process.env.GITHUB_BRANCH?.trim() || "main";
  return { token, repo, branch };
}

export function isGitHubMode(): boolean {
  const { token, repo } = getGitHubEnv();
  return Boolean(token && repo);
}

export function getFeedXmlUrl(): string | null {
  const explicit = process.env.FEED_XML_URL?.trim();
  if (explicit) return explicit;

  const { repo } = getGitHubEnv();
  if (repo && repo.includes("/")) {
    const [owner, name] = repo.split("/");
    return `https://${owner}.github.io/${name}/feed.xml`;
  }
  return null;
}

function normalizeConfig(raw: unknown): FeedsConfig {
  const doc = (raw && typeof raw === "object" ? raw : {}) as Partial<FeedsConfig>;
  const feeds = Array.isArray(doc.feeds)
    ? doc.feeds.map((f, idx) => ({
        id: f.id || `feed-${idx + 1}`,
        name: f.name || f.url || "Unnamed Feed",
        category: f.category || "website",
        type: f.type === "scrape" ? ("scrape" as const) : ("rss" as const),
        url: f.url || "",
        enabled: f.enabled !== false,
        ...(f.item_selector ? { item_selector: f.item_selector } : {}),
        ...(f.title_selector ? { title_selector: f.title_selector } : {}),
        ...(f.link_selector ? { link_selector: f.link_selector } : {}),
      }))
    : [];

  return {
    title: doc.title || "My Universal RSS Feed",
    description: doc.description || "Combined RSS feed",
    max_items: Number(doc.max_items) || 150,
    feeds,
  };
}

export async function readFeedsConfig(): Promise<{
  config: FeedsConfig;
  sha?: string;
  mode: "github" | "local";
}> {
  if (isGitHubMode()) {
    const { token, repo, branch } = getGitHubEnv();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/contents/feeds.yaml?ref=${encodeURIComponent(branch)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        cache: "no-store",
      }
    );

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub API read failed (${res.status}): ${text}`);
    }

    const data = (await res.json()) as { content: string; sha: string };
    const decoded = Buffer.from(data.content, "base64").toString("utf-8");
    return {
      config: normalizeConfig(yaml.load(decoded)),
      sha: data.sha,
      mode: "github",
    };
  }

  const rawText = await fs.readFile(LOCAL_FEEDS_PATH, "utf-8");
  return {
    config: normalizeConfig(yaml.load(rawText)),
    mode: "local",
  };
}

export async function writeFeedsConfig(
  config: FeedsConfig,
  commitMessage: string,
  sha?: string
): Promise<{ mode: "github" | "local" }> {
  const serialized = yaml.dump(config, {
    lineWidth: -1,
    noRefs: true,
  });

  if (isGitHubMode()) {
    const { token, repo, branch } = getGitHubEnv();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/contents/feeds.yaml`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({
          message: commitMessage,
          content: Buffer.from(serialized, "utf-8").toString("base64"),
          sha,
          branch,
        }),
      }
    );

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub API write failed (${res.status}): ${text}`);
    }
    return { mode: "github" };
  }

  await fs.writeFile(LOCAL_FEEDS_PATH, serialized, "utf-8");
  return { mode: "local" };
}

export async function triggerFeedRebuild(): Promise<{
  mode: "github" | "local";
  message: string;
}> {
  if (isGitHubMode()) {
    const { token, repo, branch } = getGitHubEnv();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/build-feed.yml/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({ ref: branch }),
      }
    );

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub Actions dispatch failed (${res.status}): ${text}`);
    }

    return {
      mode: "github",
      message: "Triggered GitHub Actions rebuild. Feed will update in ~30-60 seconds.",
    };
  }

  const venvParts = [process.cwd(), ".venv", "bin", "python"];
  const venvPython = venvParts.join(path.sep);
  const scriptPath = [process.cwd(), "scripts", "build_feed.py"].join(path.sep);
  let pythonBin = process.env.PYTHON_BIN || "python3";
  if (!process.env.PYTHON_BIN) {
    try {
      await fs.access(venvPython);
      pythonBin = venvPython;
    } catch {
      // Fallback to system python3
    }
  }

  const { stdout } = await execFileAsync(pythonBin, [scriptPath], {
    timeout: 60_000,
  });

  const lastLine = stdout.trim().split("\n").pop() || "Feed rebuilt locally.";
  return {
    mode: "local",
    message: lastLine,
  };
}
