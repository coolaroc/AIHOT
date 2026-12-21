import { collectionEnabled } from "@aihot/backend/config";
import { sql } from "@aihot/backend/db";
import { guardedFetch } from "@aihot/backend/lib/http-fetch";
import { sha256 } from "@aihot/backend/lib/ids";
import { load } from "cheerio";
import { authorities, binanceFormats, evidenceEnabled, type Authority, type BinanceNoticeFormat, type OkxNoticeFormat, type Snapshot } from "./event-evidence.ts";

// Static, complete official notice lists only. The operator selects a single container,
// never a keyword-filtered set of rows. Article links identify entries and are never fetched.
function announcements(s: Authority, body: string, at: number): Snapshot {
  if (!/<\/html>\s*$/i.test(body)) throw Error("INCOMPLETE_LIST");
  const $ = load(body);
  const list = $(s.selector!);
  const rows = list.children();
  if (list.length !== 1 || !rows.length || rows.length > 100 || $("base").length) throw Error("INCOMPLETE_LIST");
  const seen = new Set<string>();
  let last = at;
  const entries = rows.toArray().map(row => {
    const link = $(row).find("a"), time = $(row).find("time");
    const href = link.attr("href")?.trim(), date = time.attr("datetime")?.trim();
    if (link.length !== 1 || time.length !== 1 || !href || !date || link.find("time, script, style").length ||
        !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(date)) {
      throw Error("AMBIGUOUS_NOTICE");
    }
    const published = Date.parse(date), day = date.slice(0, 10);
    const url = new URL(href, s.url), base = new URL(s.url);
    const title = link.text().trim().replace(/\s+/g, " ");
    if (!Number.isFinite(published) || new Date(day).toISOString().slice(0, 10) !== day || published > last ||
        url.origin !== base.origin || url.username || url.password || url.href !== url.origin + url.pathname ||
        url.pathname === base.pathname || !title || title.length > 400 || seen.has(url.href)) throw Error("UNRELIABLE_NOTICE");
    seen.add(url.href);
    last = published;
    return { id: sha256(url.href), title, publishedAt: new Date(published).toISOString() };
  });
  return { entries };
}

// The public feed is regional. A different locale or a partial first page is not negative evidence.
const okxUrlPatterns: Record<OkxNoticeFormat, RegExp> = {
  okx_en_us_v5: /^https:\/\/www\.okx\.com\/en-us\/help\/[a-z0-9-]+$/,
  okx_en_global_v5: /^https:\/\/www\.okx\.com\/help\/[a-z0-9-]+$/,
};
function okxAnnouncements(body: string, at: number, format: OkxNoticeFormat): Snapshot {
  const page = JSON.parse(body);
  const rows: unknown = page?.data?.[0]?.details;
  if (page?.code !== "0" || !Array.isArray(page.data) || page.data.length !== 1 ||
      !Array.isArray(rows) || rows.length !== 20) throw Error("INCOMPLETE_LIST");
  const urlPattern = okxUrlPatterns[format];
  const seen = new Set<string>();
  let last = at;
  const entries = rows.map(row => {
    const { title, url, pTime } = row ?? {};
    if (typeof title !== "string" || !title.trim() || title.length > 400 || typeof url !== "string" ||
        !urlPattern.test(url) || seen.has(url) ||
        typeof pTime !== "string" || !/^[1-9]\d{12}$/.test(pTime) || Number(pTime) > last) throw Error("UNRELIABLE_NOTICE");
    seen.add(url);
    last = Number(pTime);
    return { id: sha256(url), title: title.trim().replace(/\s+/g, " "), publishedAt: new Date(last).toISOString() };
  });
  return { entries };
}

// A whole catalog's first page, newest first. Article codes identify entries; detail pages are never fetched.
function binanceAnnouncements(body: string, at: number, format: BinanceNoticeFormat): Snapshot {
  const page = JSON.parse(body);
  const catalogs: unknown = page?.data?.catalogs;
  if (page?.code !== "000000" || page.success !== true || !Array.isArray(catalogs) || catalogs.length !== 1 ||
      catalogs[0]?.catalogId !== binanceFormats[format].catalogId || !Array.isArray(catalogs[0].articles) ||
      catalogs[0].articles.length !== 20) throw Error("INCOMPLETE_LIST");
  const seen = new Set<string>();
  let last = at;
  const entries = (catalogs[0].articles as unknown[]).map(row => {
    const { title, code, releaseDate } = (row ?? {}) as Record<string, unknown>;
    if (typeof title !== "string" || !title.trim() || title.length > 400 || typeof code !== "string" ||
        !/^[a-f0-9]{32}$/.test(code) || seen.has(code) ||
        typeof releaseDate !== "number" || !Number.isSafeInteger(releaseDate) || releaseDate < 1e12 || releaseDate > last) {
      throw Error("UNRELIABLE_NOTICE");
    }
    seen.add(code);
    last = releaseDate;
    const url = `https://www.binance.com/en/support/announcement/detail/${code}`;
    return { id: sha256(url), title: title.trim().replace(/\s+/g, " "), publishedAt: new Date(releaseDate).toISOString() };
  });
  return { entries };
}

export function extractSnapshot(s: Authority, body: string, at: number): Snapshot {
  if (body.includes("\uFFFD")) throw Error("INVALID_ENCODING");
  if (s.format === "okx_en_us_v5" || s.format === "okx_en_global_v5") return okxAnnouncements(body, at, s.format);
  if (s.format) return binanceAnnouncements(body, at, s.format);
  if (s.kind === "announcements") return announcements(s, body, at);
  if (s.kind === "number") {
    const field = load(body)(s.selector!);
    const text = field.text().trim();
    if (field.length !== 1 || !/^\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(text)) throw Error("AMBIGUOUS_METRIC");
    const value = text.replace(/[$,\s]/g, "").replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    if (value.length > 40) throw Error("METRIC_TOO_LONG");
    return { value };
  }
  // Only RSS 2 with stable HTTPS item links and explicit, ordered publication timestamps. Never infer a date.
  if (!/<\/rss>\s*$/i.test(body) || /<!DOCTYPE/i.test(body)) throw Error("INVALID_RSS");
  const $ = load(body, { xml: true });
  const items = $("rss > channel > item");
  if ($("rss > channel").length !== 1 || !items.length || items.length > 100 || items.length !== $("item").length) throw Error("INCOMPLETE_LIST");
  const seen = new Set<string>();
  let last = at;
  const entries = items.toArray().map(item => {
    const field = (name: string) => {
      const node = $(item).children(name);
      if (node.length !== 1) throw Error("INVALID_RSS_FIELD");
      return node.text().trim().replace(/\s+/g, " ");
    };
    const title = field("title"), url = new URL(field("link")), date = field("pubDate"), published = Date.parse(date);
    url.hash = "";
    const id = sha256(url.href);
    if (url.protocol !== "https:" || url.username || url.password || !title || title.length > 400 || seen.has(id) ||
        !/(?:GMT|UTC|Z|[+-]\d\d:?\d\d)$/i.test(date) || !Number.isFinite(published) || published > last) throw Error("UNRELIABLE_RSS");
    seen.add(id);
    last = published;
    return { id, title, publishedAt: new Date(published).toISOString() };
  });
  return { entries };
}

export async function sample(source: Authority, request = guardedFetch) {
  if (!evidenceEnabled() || !collectionEnabled()) return;
  const pinned = authorities().find(s => s.key === source.key);
  if (!pinned) throw Error("UNKNOWN_SOURCE");
  const isOkx = pinned.format === "okx_en_us_v5" || pinned.format === "okx_en_global_v5";
  const headers: Record<string, string> = { "cache-control": "no-cache" };
  if (isOkx) headers["accept-language"] = "en-US";
  // The CMS answers in the `lang` header's language (zh-CN gives Chinese titles).
  if (pinned.format && !isOkx) headers.lang = "en";
  const response = await request(pinned.url, { maxRedirects: 0, timeoutMs: 8000, maxBytes: 1_500_000, headers });
  const at = Date.now();
  const age = Number(response.headers.get("age") ?? 0);
  if (response.status !== 200 || response.truncated || response.url !== pinned.url || !Number.isFinite(age) || age < 0 || age > 60) {
    throw Error("INVALID_FETCH");
  }
  if (pinned.format) {
    const date = Date.parse(response.headers.get("date") ?? "");
    if (!Number.isFinite(date) || date > at + 10_000 || at - date > 60_000) throw Error("INVALID_FETCH_DATE");
  }
  const facts = extractSnapshot(pinned, response.text(), at);
  await sql`INSERT INTO main_event_snapshots (source_key, sampled_at, body_hash, facts)
    VALUES (${source.key}, ${new Date(at)}, ${sha256(response.body)}, ${sql.json(facts)}) ON CONFLICT DO NOTHING`;
}
