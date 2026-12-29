"""Build the combined universal RSS & Atom feeds from feeds.yaml."""

import calendar
import html
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin

import feedparser
import requests
import yaml
from bs4 import BeautifulSoup
from dateutil import parser as date_parser
from feedgen.feed import FeedGenerator

HEADERS = {
    "User-Agent": "UniversalRSSAggregator/1.0 (+https://github.com)"
}
BROWSER_UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
RETRY_STATUSES = {429, 502, 503, 504}
TIMEOUT_SECONDS = 20
ROOT_DIR = Path(__file__).resolve().parent.parent
FEEDS_PATH = ROOT_DIR / "feeds.yaml"
PUBLIC_DIR = ROOT_DIR / "public"


def parse_entry_date(entry) -> datetime:
    parsed = entry.get("published_parsed") or entry.get("updated_parsed")
    if parsed:
        return datetime.fromtimestamp(calendar.timegm(parsed), tz=timezone.utc)

    raw_date = entry.get("published") or entry.get("updated") or entry.get("created")
    if raw_date:
        try:
            dt = date_parser.parse(str(raw_date))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc)
        except (ValueError, TypeError, OverflowError):
            pass

    return datetime.now(timezone.utc)


def extract_summary(entry) -> str:
    if entry.get("summary"):
        return str(entry["summary"])
    content = entry.get("content")
    if isinstance(content, list) and content:
        return str(content[0].get("value", ""))
    return str(entry.get("description", "") or "")


def fetch_with_retries(
    url: str,
    headers: dict[str, str],
    timeout: int = TIMEOUT_SECONDS,
    retries: int = 2,
    fallback_urls: list[str] | None = None,
) -> requests.Response:
    candidates = [url] + (fallback_urls or [])
    last_exc: Exception | None = None
    for attempt in range(retries + 1):
        target = candidates[attempt % len(candidates)]
        try:
            resp = requests.get(target, headers=headers, timeout=timeout)
            if resp.status_code in RETRY_STATUSES and attempt < retries:
                time.sleep(min(4.0, 1.0 + 0.75 * attempt))
                continue
            resp.raise_for_status()
            return resp
        except requests.RequestException as exc:
            last_exc = exc
            if attempt < retries:
                time.sleep(min(4.0, 1.0 + 0.75 * attempt))
                continue
            raise
    assert last_exc is not None
    raise last_exc


def load_previous_items(site_url: str) -> dict[str, list[dict]]:
    raw_xml: bytes | None = None
    local_feed = PUBLIC_DIR / "feed.xml"
    if local_feed.exists():
        try:
            raw_xml = local_feed.read_bytes()
        except OSError:
            raw_xml = None
    elif site_url.startswith(("http://", "https://")) and "localhost" not in site_url:
        try:
            resp = requests.get(f"{site_url}/feed.xml", headers=HEADERS, timeout=15)
            if resp.ok and resp.content:
                raw_xml = resp.content
        except requests.RequestException:
            raw_xml = None

    if not raw_xml:
        return {}

    parsed = feedparser.parse(raw_xml)
    by_source: dict[str, list[dict]] = {}
    for entry in parsed.entries:
        source_name = ""
        category = "website"
        for tag in entry.get("tags", []):
            term = str(tag.get("term") or "").strip()
            if term.startswith("source:"):
                source_name = term[len("source:") :].strip()
            elif term:
                category = term
        if not source_name:
            continue

        link = (entry.get("link") or "").strip()
        raw_title = html.unescape((entry.get("title") or "Untitled").strip())
        guid = (entry.get("id") or link or f"{source_name}:{raw_title}").strip()
        by_source.setdefault(source_name, []).append(
            {
                "id": guid,
                "source": source_name,
                "category": category,
                "title": raw_title,
                "link": link,
                "summary": extract_summary(entry),
                "published": parse_entry_date(entry),
            }
        )
    return by_source


def fetch_rss_entries(feed: dict, exclude_shorts: bool = True) -> list[dict]:
    url = feed["url"]
    source_name = feed["name"]
    category = feed.get("category", "website")

    headers = dict(HEADERS)
    url_lower = url.lower()
    fallback_urls: list[str] = []
    retries = 2
    if "youtube.com" in url_lower or "youtu.be" in url_lower:
        headers["User-Agent"] = BROWSER_UA
        headers["Accept"] = (
            "application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8"
        )
        retries = 5
        if "channel_id=UC" in url:
            fallback_urls.append(url.replace("channel_id=UC", "playlist_id=UU", 1))
        time.sleep(0.4)
    elif "reddit.com" in url_lower:
        headers["User-Agent"] = "linux:the-wire-rss:v1.0 (by /u/wire-rss)"
        headers["Accept"] = "application/atom+xml, application/rss+xml, application/xml"

    resp = fetch_with_retries(
        url,
        headers=headers,
        timeout=TIMEOUT_SECONDS,
        retries=retries,
        fallback_urls=fallback_urls,
    )
    parsed = feedparser.parse(resp.content)

    items = []
    for entry in parsed.entries:
        link = (entry.get("link") or "").strip()
        if exclude_shorts and "/shorts/" in link.lower():
            continue
        raw_title = html.unescape((entry.get("title") or "Untitled").strip())
        guid = (entry.get("id") or link or f"{source_name}:{raw_title}").strip()
        items.append(
            {
                "id": guid,
                "source": source_name,
                "category": category,
                "title": f"[{source_name}] {raw_title}",
                "link": link,
                "summary": extract_summary(entry),
                "published": parse_entry_date(entry),
            }
        )
    return items


def fetch_scraped_entries(feed: dict) -> list[dict]:
    url = feed["url"]
    source_name = feed["name"]
    category = feed.get("category", "website")

    resp = requests.get(url, headers=HEADERS, timeout=TIMEOUT_SECONDS)
    resp.raise_for_status()

    soup = BeautifulSoup(resp.text, "html.parser")
    items = []
    now = datetime.now(timezone.utc)

    item_selector = feed.get("item_selector", "").strip()
    title_selector = feed.get("title_selector", "").strip()
    link_selector = feed.get("link_selector", "").strip()
    if not (item_selector and title_selector and link_selector):
        raise ValueError("Scrape feed missing item_selector, title_selector, or link_selector")

    for idx, block in enumerate(soup.select(item_selector)[:25]):
        title_el = block.select_one(title_selector)
        link_el = block.select_one(link_selector) if link_selector != ":self" else block
        if not title_el or not link_el or not link_el.get("href"):
            continue

        published_dt = now - timedelta(seconds=idx)
        time_el = block.select_one("time[datetime]")
        if time_el and time_el.get("datetime"):
            try:
                dt = date_parser.parse(str(time_el["datetime"]))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                published_dt = dt.astimezone(timezone.utc)
            except (ValueError, TypeError, OverflowError):
                pass

        title = title_el.get_text(" ", strip=True)
        link = urljoin(url, str(link_el["href"]).strip())
        items.append(
            {
                "id": link,
                "source": source_name,
                "category": category,
                "title": f"[{source_name}] {title}",
                "link": link,
                "summary": f"From {source_name}: {link}",
                "published": published_dt,
            }
        )
    return items


def fetch_hf_models_entries(feed: dict) -> list[dict]:
    url = feed["url"]
    source_name = feed["name"]
    category = feed.get("category", "huggingface")

    resp = requests.get(url, headers=HEADERS, timeout=TIMEOUT_SECONDS)
    resp.raise_for_status()
    models = resp.json()
    if not isinstance(models, list):
        return []

    items = []
    for model in models:
        model_id = (model.get("id") or model.get("modelId") or "").strip()
        if not model_id:
            continue

        link = f"https://huggingface.co/{model_id}"
        created_raw = model.get("createdAt")
        if created_raw:
            try:
                published_dt = date_parser.parse(str(created_raw))
                if published_dt.tzinfo is None:
                    published_dt = published_dt.replace(tzinfo=timezone.utc)
                published_dt = published_dt.astimezone(timezone.utc)
            except (ValueError, TypeError, OverflowError):
                published_dt = datetime.now(timezone.utc)
        else:
            published_dt = datetime.now(timezone.utc)

        details = []
        if model.get("pipeline_tag"):
            details.append(f"Task: {model['pipeline_tag']}")
        if model.get("library_name"):
            details.append(f"Library: {model['library_name']}")
        if isinstance(model.get("likes"), int):
            details.append(f"Likes: {model['likes']}")
        summary = f"New model release: {model_id}" + (
            f" ({' • '.join(details)})" if details else ""
        )

        items.append(
            {
                "id": link,
                "source": source_name,
                "category": category,
                "title": f"[{source_name}] {model_id}",
                "link": link,
                "summary": summary,
                "published": published_dt,
            }
        )
    return items


def main() -> None:
    config = yaml.safe_load(FEEDS_PATH.read_text(encoding="utf-8"))
    site_url = os.environ.get("SITE_URL", "http://localhost:3000").rstrip("/")
    max_items = int(config.get("max_items", 150))
    per_feed_limit = int(config.get("per_feed_limit", 10) or 0)
    exclude_shorts = config.get("exclude_shorts", True) is not False

    previous_by_source = load_previous_items(site_url)
    all_items: list[dict] = []
    for feed in config.get("feeds", []):
        if not feed.get("enabled", True):
            continue

        name = feed.get("name", feed.get("url", "Unknown"))
        try:
            feed_type = feed.get("type", "rss")
            if feed_type == "scrape":
                entries = fetch_scraped_entries(feed)
            elif feed_type == "hf_models":
                entries = fetch_hf_models_entries(feed)
            else:
                entries = fetch_rss_entries(feed, exclude_shorts=exclude_shorts)

            entries.sort(key=lambda x: x["published"], reverse=True)
            if per_feed_limit > 0:
                entries = entries[:per_feed_limit]

            print(f"OK   {name}: {len(entries)} items")
            all_items.extend(entries)
        except Exception as exc:
            print(f"WARN {name} ({feed.get('url')}): {exc}")
            fallback = previous_by_source.get(name, [])
            if exclude_shorts:
                fallback = [it for it in fallback if "/shorts/" not in it["link"].lower()]
            if fallback:
                fallback.sort(key=lambda x: x["published"], reverse=True)
                if per_feed_limit > 0:
                    fallback = fallback[:per_feed_limit]
                print(f"KEEP {name}: {len(fallback)} cached items from previous feed.xml")
                all_items.extend(fallback)

    seen: set[str] = set()
    unique_items: list[dict] = []
    for item in sorted(all_items, key=lambda x: x["published"], reverse=True):
        if item["id"] in seen:
            continue
        seen.add(item["id"])
        unique_items.append(item)
        if len(unique_items) >= max_items:
            break

    fg = FeedGenerator()
    fg.id(f"{site_url}/feed.xml")
    fg.title(config.get("title", "Universal RSS Feed"))
    fg.description(config.get("description", "Aggregated RSS feed"))
    fg.link(href=site_url, rel="alternate")
    fg.link(href=f"{site_url}/feed.xml", rel="self")
    fg.language("en")
    fg.lastBuildDate(datetime.now(timezone.utc))

    for item in unique_items:
        # feedgen defaults to order="prepend", which reverses chronological order
        fe = fg.add_entry(order="append")
        fe.id(item["id"])
        fe.title(item["title"])
        if item["link"].startswith(("http://", "https://")):
            fe.link(href=item["link"])
        fe.published(item["published"])
        fe.updated(item["published"])
        fe.description(item["summary"])
        fe.category({"term": item["category"]})
        fe.category({"term": f"source:{item['source']}"})

    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    fg.rss_file(str(PUBLIC_DIR / "feed.xml"), pretty=True)
    fg.atom_file(str(PUBLIC_DIR / "atom.xml"), pretty=True)

    title_escaped = html.escape(str(config.get("title", "Universal RSS Feed")))
    built_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    (PUBLIC_DIR / "index.html").write_text(
        f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{title_escaped}</title>
  <style>
    body {{ font-family: system-ui, sans-serif; max-width: 640px; margin: 4rem auto; padding: 0 1rem; color: #111; }}
    a {{ color: #2563eb; }}
    code {{ background: #f3f4f6; padding: 0.2rem 0.4rem; border-radius: 4px; }}
  </style>
</head>
<body>
  <h1>{title_escaped}</h1>
  <p>Universal feed containing <strong>{len(unique_items)}</strong> items.</p>
  <ul>
    <li><a href="./feed.xml">RSS 2.0 (<code>feed.xml</code>)</a></li>
    <li><a href="./atom.xml">Atom (<code>atom.xml</code>)</a></li>
  </ul>
  <p><small>Last built: {built_at}</small></p>
</body>
</html>
""",
        encoding="utf-8",
    )
    print(f"Wrote {len(unique_items)} items to {PUBLIC_DIR / 'feed.xml'}")


if __name__ == "__main__":
    main()
