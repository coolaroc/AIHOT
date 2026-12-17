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
const source = z.object({
  label: z.string().trim().min(2).max(100), aliases: z.array(z.string().trim().min(2).max(64)).min(1).max(16),
  url: z.string().url().max(1024).refine(raw => {
    const u = URL.parse(raw);
    return u?.protocol === "https:" && !u.username && !u.password && !u.hash && !u.search && u.href === raw;
  }),
  kind: z.enum(["number", "rss", "announcements"]), selector: z.string().trim().min(1).max(200).optional(),
  format: z.enum(["okx_en_us_v5", "okx_en_global_v5"]).optional(),
}).strict().refine(s => {
  if (s.format || s.url === okxNotices) {
    return !!s.format && s.url === okxNotices && s.kind === "announcements" &&
      !s.selector && s.label === okxFormats[s.format];
  }
  return (s.kind !== "rss") === !!s.selector;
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
    ORDER BY sampled_at LIMIT 1601`;
  if (rows.length > 1600) throw Error("TOO_MANY_SAMPLES");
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
