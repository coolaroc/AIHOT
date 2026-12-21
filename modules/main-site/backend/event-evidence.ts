import { collectionEnabled, credential } from "@aihot/backend/config";
import { sql } from "@aihot/backend/db";
import { sha256, stableJson } from "@aihot/backend/lib/ids";
import { z } from "zod";

// Only the operator can add an authority. A new URL, field or label is a new contract.
export const okxNotices = "https://www.okx.com/api/v5/support/announcements";
const okxFormats = {
  okx_en_us_v5: "OKX 美区英文公告",
  okx_en_global_v5: "OKX 国际英文公告",
} as const;
export type OkxNoticeFormat = keyof typeof okxFormats;
// Binance CMS catalogs: the first page of one whole catalog, pinned to English titles.
const binanceList = (catalogId: number) =>
  `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=${catalogId}&pageNo=1&pageSize=20`;
export const binanceFormats = {
  binance_listing_en_v1: { label: "币安新币上线英文公告", url: binanceList(48), catalogId: 48 },
  binance_delisting_en_v1: { label: "币安下架英文公告", url: binanceList(161), catalogId: 161 },
} as const;
export type BinanceNoticeFormat = keyof typeof binanceFormats;
/** Notice lists whose titles are English: proposed keywords must be the original English words or tickers. */
export const englishNotices = new Set<string>([okxNotices, ...Object.values(binanceFormats).map(f => f.url)]);
const source = z.object({
  label: z.string().trim().min(2).max(100), aliases: z.array(z.string().trim().min(2).max(64)).min(1).max(16),
  url: z.string().url().max(1024).refine(raw => {
    const u = URL.parse(raw);
    return u?.protocol === "https:" && !u.username && !u.password && !u.hash && u.href === raw;
  }),
  kind: z.enum(["number", "rss", "announcements"]), selector: z.string().trim().min(1).max(200).optional(),
  format: z.enum(["okx_en_us_v5", "okx_en_global_v5", "binance_listing_en_v1", "binance_delisting_en_v1"]).optional(),
}).strict().refine(s => {
  const binance = Object.values(binanceFormats).some(f => f.url === s.url);
  if (s.format || s.url === okxNotices || binance) {
    if (!s.format || s.kind !== "announcements" || s.selector) return false;
    if (s.format === "okx_en_us_v5" || s.format === "okx_en_global_v5") return s.url === okxNotices && s.label === okxFormats[s.format];
    return s.url === binanceFormats[s.format].url && s.label === binanceFormats[s.format].label;
  }
  return !URL.parse(s.url)!.search && (s.kind !== "rss") === !!s.selector;
});
export type Authority = z.infer<typeof source> & { key: string; configHash: string };
export type Snapshot = { value: string } | { entries: { id: string; title: string; publishedAt: string }[] };
export type Watch = Pick<Authority, "label" | "url" | "kind" | "key" | "configHash"> & { value?: string };

export function authorities(): Authority[] {
  const configured = z.array(source).max(16).parse(JSON.parse(process.env.EVENT_EVIDENCE_SOURCES || "[]"));
  const sources = configured.map(s => {
    const { kind, label, url, ...config } = s;
    const configHash = sha256(stableJson(config));
    return { ...s, configHash, key: sha256(stableJson({ configHash, kind, label, url })) };
  });
  if (new Set(sources.map(s => s.key)).size !== sources.length) throw Error("DUPLICATE_AUTHORITY");
  return sources;
}
export function evidenceEnabled() {
  return !!process.env.EVENT_EVIDENCE_SOURCES && (credential("integrations", "EVENT_OUTLOOK_TOKEN")?.length ?? 0) >= 32;
}

export async function currentWatches(now: Date) {
  const configured = authorities();
  if (!configured.length) return [];
  const rows = await sql<{ source_key: string; facts: Snapshot }[]>`SELECT DISTINCT ON (source_key) source_key, facts
    FROM main_event_snapshots WHERE source_key = ANY(${configured.map(s => s.key)}::text[])
    AND sampled_at BETWEEN ${new Date(+now - 100_000)} AND ${now} ORDER BY source_key, sampled_at DESC`;
  return configured.flatMap(({ key, configHash, label, kind, url, aliases }) => {
    const data = rows.find(r => r.source_key === key)?.facts;
    if (!data) return [];
    const watch: Watch = { key, configHash, label, kind, url, ...("value" in data ? { value: data.value } : {}) };
    return [{ aliases, watch }];
  });
}

// Same source can serve multiple markets. Send one copy of each distinct observation, not 1,440 copies of an RSS list.
export async function readSnapshots(key: string, from: number, to: number) {
  const rows = await sql<{ sampled_at: Date; body_hash: string; facts: Snapshot }[]>`SELECT sampled_at, body_hash, facts
    FROM main_event_snapshots WHERE source_key=${key} AND sampled_at BETWEEN ${new Date(from)} AND ${new Date(to)}
    ORDER BY sampled_at LIMIT 4097`;
  if (rows.length > 4096) throw Error("TOO_MANY_SAMPLES");
  const observations: Record<string, Snapshot> = {};
  const samples = rows.map(r => {
    const hash = sha256(stableJson(r.facts));
    observations[hash] = r.facts;
    return { at: +r.sampled_at, hash, body: r.body_hash };
  });
  return { version: 1, key, samples, observations, asOf: Date.now() };
}

export async function collectSnapshots() {
  if (!collectionEnabled() || !evidenceEnabled()) return;
  const { sample } = await import("./sample.ts");
  const results = await Promise.allSettled(authorities().map(s => sample(s)));
  return { attempted: results.length, failed: results.filter(r => r.status === "rejected").length };
}
