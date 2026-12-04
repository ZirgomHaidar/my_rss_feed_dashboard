import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import * as yaml from "js-yaml";
import type { FeedsConfig } from "./types";

const execFileAsync = promisify(execFile);

const MAX_READ_IDS = 500;
const READ_STATE_LOCAL_FILE = ".read-state.local.json";
const READ_STATE_GIST_FILENAME = "wire-read-state.json";
const READ_STATE_GIST_DESCRIPTION =
  "The Wire RSS Dashboard read state (managed automatically)";

let cachedReadGistId: string | null = null;

class GitHubConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitHubConflictError";
  }
}

function getGitHubEnv() {
  const token = process.env.GITHUB_TOKEN?.trim();
  const repo = process.env.GITHUB_REPO?.trim();
  const branch = process.env.GITHUB_BRANCH?.trim() || "main";
  return { token, repo, branch };
}

function getReadStateEnv() {
  const token =
    process.env.READ_STATE_GIST_TOKEN?.trim() ||
    process.env.GITHUB_TOKEN?.trim();
  const gistId = process.env.READ_STATE_GIST_ID?.trim() || undefined;
  return { token, gistId };
}

function githubHeaders(token: string, jsonBody = false): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(jsonBody ? { "Content-Type": "application/json" } : {}),
  };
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

async function readRepoFile(relPath: string): Promise<{
  content: string | null;
  sha?: string;
  mode: "github" | "local";
}> {
  if (isGitHubMode()) {
    const { token, repo, branch } = getGitHubEnv();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/contents/${relPath}?ref=${encodeURIComponent(branch)}`,
      {
        headers: githubHeaders(token!),
        cache: "no-store",
      }
    );

    if (res.status === 404) {
      return { content: null, mode: "github" };
    }
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub API read failed (${res.status}): ${text}`);
    }

    const data = (await res.json()) as { content: string; sha: string };
    return {
      content: Buffer.from(data.content, "base64").toString("utf-8"),
      sha: data.sha,
      mode: "github",
    };
  }

  const localPath = [process.cwd(), relPath].join(path.sep);
  try {
    const content = await fs.readFile(localPath, "utf-8");
    return { content, mode: "local" };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { content: null, mode: "local" };
    }
    throw err;
  }
}

async function writeRepoFile(
  relPath: string,
  content: string,
  commitMessage: string,
  sha?: string
): Promise<{ mode: "github" | "local" }> {
  if (isGitHubMode()) {
    const { token, repo, branch } = getGitHubEnv();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/contents/${relPath}`,
      {
        method: "PUT",
        headers: githubHeaders(token!, true),
        body: JSON.stringify({
          message: commitMessage,
          content: Buffer.from(content, "utf-8").toString("base64"),
          ...(sha ? { sha } : {}),
          branch,
        }),
      }
    );

    if (res.status === 409) {
      throw new GitHubConflictError(`GitHub API conflict (409) writing ${relPath}`);
    }
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub API write failed (${res.status}): ${text}`);
    }
    return { mode: "github" };
  }

  const localPath = [process.cwd(), relPath].join(path.sep);
  await fs.writeFile(localPath, content, "utf-8");
  return { mode: "local" };
}

function normalizeConfig(raw: unknown): FeedsConfig {
  const doc = (raw && typeof raw === "object" ? raw : {}) as Partial<FeedsConfig>;
  const feeds = Array.isArray(doc.feeds)
    ? doc.feeds.map((f, idx) => ({
        id: f.id || `feed-${idx + 1}`,
        name: f.name || f.url || "Unnamed Feed",
        category: f.category || "website",
        type:
          f.type === "scrape"
            ? ("scrape" as const)
            : f.type === "hf_models"
              ? ("hf_models" as const)
              : ("rss" as const),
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
    per_feed_limit:
      typeof doc.per_feed_limit === "number" && doc.per_feed_limit >= 0
        ? doc.per_feed_limit
        : 10,
    exclude_shorts: doc.exclude_shorts !== false,
    feeds,
  };
}

export async function readFeedsConfig(): Promise<{
  config: FeedsConfig;
  sha?: string;
  mode: "github" | "local";
}> {
  const file = await readRepoFile("feeds.yaml");
  if (file.content === null) {
    throw new Error("feeds.yaml not found");
  }
  return {
    config: normalizeConfig(yaml.load(file.content)),
    sha: file.sha,
    mode: file.mode,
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
  return writeRepoFile("feeds.yaml", serialized, commitMessage, sha);
}

function parseReadIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { readIds?: unknown };
    if (!Array.isArray(parsed.readIds)) return [];
    return parsed.readIds.filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

type GistFilePayload = {
  content?: string;
  truncated?: boolean;
  raw_url?: string;
};

type GistApiPayload = {
  id: string;
  files?: Record<string, GistFilePayload | null>;
};

async function fetchGistById(
  token: string,
  gistId: string
): Promise<GistApiPayload | null> {
  const res = await fetch(
    `https://api.github.com/gists/${encodeURIComponent(gistId)}`,
    {
      headers: githubHeaders(token),
      cache: "no-store",
    }
  );
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `GitHub Gist API denied (${res.status}). Ensure GITHUB_TOKEN or READ_STATE_GIST_TOKEN has 'gist' permission.`
    );
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub Gist read failed (${res.status}): ${text}`);
  }
  return (await res.json()) as GistApiPayload;
}

async function discoverReadGistId(token: string): Promise<string | null> {
  const res = await fetch("https://api.github.com/gists?per_page=100", {
    headers: githubHeaders(token),
    cache: "no-store",
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `GitHub Gist API denied (${res.status}). Ensure GITHUB_TOKEN or READ_STATE_GIST_TOKEN has 'gist' permission.`
    );
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub Gist list failed (${res.status}): ${text}`);
  }
  const gists = (await res.json()) as GistApiPayload[];
  const match = gists.find(
    (g) => g.files && Object.prototype.hasOwnProperty.call(g.files, READ_STATE_GIST_FILENAME)
  );
  return match?.id ?? null;
}

async function readGistContent(
  token: string,
  explicitGistId?: string
): Promise<{ readIds: string[]; gistId?: string }> {
  let targetId = explicitGistId || cachedReadGistId;
  let gist: GistApiPayload | null = null;

  if (targetId) {
    gist = await fetchGistById(token, targetId);
    if (!gist) {
      if (explicitGistId) {
        throw new Error(`Configured READ_STATE_GIST_ID (${explicitGistId}) was not found.`);
      }
      cachedReadGistId = null;
      targetId = null;
    }
  }

  if (!gist) {
    const discoveredId = await discoverReadGistId(token);
    if (!discoveredId) {
      return { readIds: [] };
    }
    gist = await fetchGistById(token, discoveredId);
    if (!gist) {
      return { readIds: [] };
    }
    cachedReadGistId = gist.id;
  } else if (!explicitGistId) {
    cachedReadGistId = gist.id;
  }

  const file = gist.files?.[READ_STATE_GIST_FILENAME];
  if (!file) {
    return { readIds: [], gistId: gist.id };
  }

  let rawContent = file.content ?? "";
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url, {
      headers: githubHeaders(token),
      cache: "no-store",
    });
    if (rawRes.ok) {
      rawContent = await rawRes.text();
    }
  }

  return {
    readIds: parseReadIds(rawContent),
    gistId: gist.id,
  };
}

async function writeGistContent(
  token: string,
  serialized: string,
  existingGistId?: string
): Promise<string> {
  const endpoint = existingGistId
    ? `https://api.github.com/gists/${encodeURIComponent(existingGistId)}`
    : "https://api.github.com/gists";
  const method = existingGistId ? "PATCH" : "POST";
  const body = existingGistId
    ? { files: { [READ_STATE_GIST_FILENAME]: { content: serialized } } }
    : {
        description: READ_STATE_GIST_DESCRIPTION,
        public: false,
        files: { [READ_STATE_GIST_FILENAME]: { content: serialized } },
      };

  const res = await fetch(endpoint, {
    method,
    headers: githubHeaders(token, true),
    body: JSON.stringify(body),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `GitHub Gist API denied (${res.status}). Ensure GITHUB_TOKEN or READ_STATE_GIST_TOKEN has 'gist' permission.`
    );
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub Gist write failed (${res.status}): ${text}`);
  }

  const data = (await res.json()) as GistApiPayload;
  if (!process.env.READ_STATE_GIST_ID?.trim()) {
    cachedReadGistId = data.id;
  }
  return data.id;
}

export async function readReadState(): Promise<{
  readIds: string[];
  gistId?: string;
  mode: "github" | "local";
}> {
  const { token, gistId } = getReadStateEnv();
  if (token) {
    const state = await readGistContent(token, gistId);
    return { ...state, mode: "github" };
  }

  const localPath = [process.cwd(), READ_STATE_LOCAL_FILE].join(path.sep);
  try {
    const content = await fs.readFile(localPath, "utf-8");
    return { readIds: parseReadIds(content), mode: "local" };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { readIds: [], mode: "local" };
    }
    throw err;
  }
}

export async function updateReadState(
  ids: string[],
  read: boolean
): Promise<{ readIds: string[]; mode: "github" | "local" }> {
  const cleanIds = ids.map((id) => id.trim()).filter(Boolean);
  const current = await readReadState();
  const nextSet = new Set(current.readIds);

  for (const id of cleanIds) {
    if (read) {
      // Re-insert so newly read IDs move to the end (newest) before capping
      nextSet.delete(id);
      nextSet.add(id);
    } else {
      nextSet.delete(id);
    }
  }

  const nextIds = Array.from(nextSet).slice(-MAX_READ_IDS);
  const serialized = `${JSON.stringify({ readIds: nextIds }, null, 2)}\n`;

  const { token, gistId } = getReadStateEnv();
  if (token) {
    await writeGistContent(token, serialized, current.gistId || gistId);
    return { readIds: nextIds, mode: "github" };
  }

  const localPath = [process.cwd(), READ_STATE_LOCAL_FILE].join(path.sep);
  await fs.writeFile(localPath, serialized, "utf-8");
  return { readIds: nextIds, mode: "local" };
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
        headers: githubHeaders(token!, true),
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
