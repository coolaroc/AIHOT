import { tag } from "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFileSync } from "node:fs";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { installModules } from "@aihot/backend/modules";
import { createSource, updateSource } from "@aihot/backend/admin/sources";
import { adaptIntervals } from "@aihot/backend/sources/collect";
import mainSite from "../server.ts";

installModules([mainSite]);
const T = tag();
after(async () => { await stopBoss(); await closeDb(); });

test("the seed and daily adaptation keep the site's fixed pace even for quiet sources", async () => {
  const { sources } = JSON.parse(readFileSync(new URL("../../../industry/sources.json", import.meta.url), "utf8")) as {
    sources: Array<{ id: string; name: string; tier: string; kind: string; interval_minutes: number }>;
  };
  for (const s of sources) assert.equal(s.interval_minutes, mainSite.sourceInterval!(s), s.name);
  for (const [id, tier, kind] of [
    ["feixiaohao-article", "T1", "json_list"], ["feixiaohao-flash", "T1", "json_list"],
    [`priority-${T}`, "T1", "rss"], [`official-account-${T}`, "T1_5", "x_search"], [`ordinary-${T}`, "T2", "rss"],
  ]) {
    await sql`INSERT INTO sources (id, name, tier, kind, interval_minutes, next_fetch_at)
      VALUES (${id!}, ${id!}, ${tier!}, ${kind!}, 240, now() + interval '4 hours')`;
  }
  await adaptIntervals();
  const rows = await sql<{ id: string; tier: string; interval_minutes: number; due_in: number }[]>`
    SELECT id, tier, interval_minutes, extract(epoch FROM next_fetch_at - now()) / 60 AS due_in FROM sources`;
  for (const row of rows) {
    assert.equal(row.interval_minutes, mainSite.sourceInterval!(row), row.id);
    assert.ok(row.due_in <= row.interval_minutes, "the next fetch moves forward with the faster pace");
  }
  assert.equal((await adaptIntervals()).updated, 0, "the next daily pass preserves the policy");
});

test("new sources and tier edits take the site's pace immediately", async () => {
  const created = await createSource({ id: `admin-pace-${T}`, name: "Priority feed", kind: "rss", tier: "T1",
    config: { feedUrl: `https://example.com/${T}.xml` }, interval_minutes: 240 }, "test");
  assert.ok(created.created);
  assert.equal(created.source.interval_minutes, 15);
  const ordinary = await updateSource(created.source.id, { patch: { tier: "T2" }, version: new Date(created.source.updated_at as unknown as string).toISOString() }, "test");
  assert.equal(ordinary!.interval_minutes, 30);
  const priority = await updateSource(created.source.id, { patch: { tier: "T1_5" }, version: new Date(ordinary!.updated_at as Date).toISOString() }, "test");
  assert.equal(priority!.interval_minutes, 15);
});
