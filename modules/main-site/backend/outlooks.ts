import { currentWatches } from "./event-evidence.ts";
import { z } from "zod";
import { credential } from "@aihot/backend/config";
import { sql } from "@aihot/backend/db";
import { sha256, stableJson } from "@aihot/backend/lib/ids";
import { latestHotRanking } from "@aihot/backend/publication/hot";
import { storyTexts } from "@aihot/backend/publication/story-text";
import { listedCondition, selectedCondition } from "@aihot/backend/publication/scope";
import { loadTimeline } from "@aihot/backend/publication/timeline";
import type { TimelineCard } from "@aihot/contracts/site";

export function outlookEnabled() {
  return process.env.EVENT_OUTLOOK_ENABLED === "true" && (credential("integrations", "EVENT_OUTLOOK_TOKEN")?.length ?? 0) >= 32;
}

// Shared with FXHAI. A new editorial prompt must not invalidate or rebill unchanged news.
const revisionVersion = "event-outlook-2";
const line = z.string().trim().min(2).max(180);
export const draft = z.object({
  angle: z.enum(["execution", "milestone", "disclosure", "filing", "revision", "response"]).optional(),
  question: line, subject: line, anchor: line, known: line, change: line,
  evidence: z.enum(["official_statement", "official_post", "document_revision", "filing", "release", "other"]),
  probe: z.object({ key: z.string().regex(/^[a-f0-9]{64}$/), op: z.enum(["unchanged", "new_title"]),
    terms: z.array(z.string().trim().min(2).max(50)).max(3) }).strict().optional(),
  source: line, hours: z.number().int().min(1).max(24),
}).strict();
export type Suggestion = Omit<z.infer<typeof draft>, "angle">;
export interface EventInput {
  eventKey: string;
  refs: string[];
  title: string;
  summary: string;
  latest: string;
  factAt: string;
  origin: { itemId: string; sourceId: string; url: string; channel: "news" | "x"; firstParty: boolean };
}

// Keep placement, rank, heat and the polling clock out of model inputs and paid receipt identity.
export function groupEvents(hot: EventInput[], cards: TimelineCard[], now: number, origins: Map<string, EventInput["origin"]>,
  available: Awaited<ReturnType<typeof currentWatches>> = []) {
  const events = new Map<string, EventInput>();
  const recent = (date: string, hours: number) => {
    const age = now - Date.parse(date);
    return age >= 0 && age < hours * 3600000;
  };
  for (const row of hot) if (recent(row.factAt, 24)) events.set(row.eventKey, { ...row, refs: [...row.refs] });
  for (const { key, item, group } of cards) {
    const origin = origins.get(item.id);
    if (!origin) continue;
    const factAt = item.publishedAt ?? item.timelineAt;
    if (!recent(factAt, 6)) continue;
    const story = /^s:([a-f0-9-]+):/i.exec(key)?.[1];
    const ref = `aihot:item:${item.id}`;
    const eventKey = story ? `story:${story}` : group?.factId ? `fact:${group.factId}` : `item:${item.id}`;
    const existing = events.get(eventKey);
    if (existing) {
      if (!existing.refs.includes(ref)) existing.refs.push(ref);
    } else {
      events.set(eventKey, { eventKey, refs: [ref], title: item.title, summary: item.summary ?? "", latest: "", factAt, origin });
    }
  }
  return [...events.values()].map(({ refs, ...row }) => {
    const text = [row.title, row.summary, row.latest].join("\n").toLowerCase();
    // Matching only an organization would attach every report it ever published to unrelated stories.
    const numbers: string[] = text.replaceAll(",", "").match(/\d+(?:\.\d+)?/g) ?? [];
    const watches = available.filter(({ aliases, watch }) => aliases.some(alias => text.includes(alias.toLowerCase())) &&
      (watch.kind !== "number" || watch.url === row.origin.url || (!!watch.value && watch.value.length >= 6 && numbers.includes(watch.value))))
      .map(a => a.watch).slice(0, 5);
    const facts = { eventKey: row.eventKey, factAt: row.factAt, origin: row.origin, ...(watches.length ? { watches } : {}), title: row.title.slice(0, 300), summary: row.summary.slice(0, 1600), latest: row.latest.slice(0, 300) };
    return { ...facts, refs, revision: sha256(stableJson({ facts, promptVersion: revisionVersion })) };
  });
}
export type OutlookEvent = ReturnType<typeof groupEvents>[number];

export async function currentEvents() {
  const now = new Date();
  const [ranking, feed] = await Promise.all([
    latestHotRanking(), loadTimeline({ channel: "all", tag: null, category: null, limit: 40, now }),
  ]);
  const ranked = ranking?.entries.slice(0, 10) ?? [];
  const texts = await storyTexts(ranked.map(r => r.storyId), now);
  // Preserve only original links already published by the site. Never let a model supply an evidence URL.
  const ids = [...feed.cards.map(c => c.item.id), ...[...texts.values()].flatMap(t => t.latest ? [t.latest.id] : [])];
  const links = await sql<EventInput["origin"][]>`SELECT p.article_id AS "itemId", p.source_id AS "sourceId", p.url,
      p.channel, p.first_party AS "firstParty" FROM publications p WHERE p.article_id = ANY(${ids}::text[])
      AND NOT p.suppress_original AND (${listedCondition(now)} OR (${selectedCondition(now)}))`;
  const origins = new Map(links.filter(link => /^https?:\/\//i.test(link.url)).map(link => [link.itemId, link]));
  const hot = ranked.flatMap(r => {
    const text = texts.get(r.storyId);
    if (!text?.latest) return [];
    const origin = origins.get(text.latest.id);
    if (!origin) return [];
    return [{ eventKey: `story:${r.storyPublicId}`, refs: [`aihot:story:${r.storyPublicId}`, `aihot:item:${text.latest.id}`],
      origin, title: r.title, summary: text.digest ?? text.summary ?? "", latest: text.latest.title, factAt: text.latest.at.toISOString() }];
  });
  return groupEvents(hot, feed.cards, now.getTime(), origins, await currentWatches(now));
}

// Always join against *current* public inputs. A revision in storage is not permission to serve it.
export async function readOutlooks(events: OutlookEvent[]) {
  if (!events.length) return [];
  const saved = await sql<{ event_key: string; revision: string; candidates: Suggestion[]; created_at: Date }[]>`
    SELECT event_key, revision, candidates, created_at FROM main_event_outlooks
    WHERE revision = ANY(${events.map(e => e.revision)}::text[])`;
  return events.map(event => {
    const row = saved.find(r => r.event_key === event.eventKey && r.revision === event.revision);
    return { ...event, generatedAt: row?.created_at.toISOString() ?? null, candidates: row?.candidates ?? [] };
  });
}
