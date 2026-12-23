import { pointModels, stub, tag } from "../../../tests/setup.ts";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { sql, closeDb } from "@aihot/backend/db";
import { installModules } from "@aihot/backend/modules";
import { newArticleId } from "@aihot/backend/lib/ids";
import { authorities, currentWatches } from "../backend/event-evidence.ts";
import { extractSnapshot, sample } from "../backend/sample.ts";
import mainSite from "../server.ts";
import { groupEvents } from "../backend/outlooks.ts";
import { selectSuggestions, writeOutlooks } from "../backend/write-outlooks.ts";

installModules([mainSite]);
after(async () => { installModules([]); await closeDb(); });
const candidate = { subject: "CertiK", anchor: "CertiK", question: "CertiK 是否会修订报告损失数字？", known: "已发布报告",
  change: "首次修改损失总额", evidence: "document_revision", source: "CertiK 报告原页", hours: 12 };

test("outlook follows facts, not placement, and accepts neither a direction nor an unrelated question", () => {
  const now = Date.now();
  const origin = { itemId: "test", sourceId: "official", url: "https://example.org/report", channel: "news" as const, firstParty: true };
  const hot = { origin, eventKey: "story:test", refs: ["aihot:story:test"], title: "CertiK 发布安全报告", summary: "", latest: "", factAt: new Date(now).toISOString() };
  const [event] = groupEvents([hot], [], now, new Map());
  const [moved] = groupEvents([{ ...hot, refs: ["aihot:item:new"] }], [], now + 1000, new Map());
  assert.equal(event!.revision, moved!.revision);
  assert.notEqual(groupEvents([{ ...hot, latest: "已回应" }], [], now, new Map())[0]!.revision, event!.revision);
  assert.deepEqual(selectSuggestions(event!, [candidate, candidate, { ...candidate, side: "YES" }, { ...candidate, hours: 25 },
    { ...candidate, question: "BTC 能否跑赢 ETH？" }, { ...candidate, anchor: "无此事实" }]), [candidate]);
  const followup = { ...candidate, question: "CertiK 是否会发布该安全报告的统计口径说明？", change: "补充统计口径说明",
    source: "CertiK 官方账号", evidence: "official_post" };
  assert.deepEqual(selectSuggestions(event!, [candidate, { ...candidate, question: "CertiK 会修改报告总额吗？" }, { ...followup, angle: "disclosure" }]), [candidate, followup]);
  const report = { ...event!, summary: "报告估计损失 96.16 亿美元" };
  const revised = { ...candidate, anchor: "96.16亿美元", question: "CertiK 是否会修订 96.16亿美元的损失估计？" };
  const choices = selectSuggestions(report, [revised, { ...candidate, change: "改动同一报告的另一个数字" }, { ...followup, angle: "disclosure" }]);
  assert.deepEqual(choices.map(item => item.anchor), ["96.16 亿美元", "CertiK"]);
  assert.ok(choices[0]!.question.includes("96.16 亿美元"));
  assert.deepEqual(selectSuggestions({ ...report, summary: "报告估计损失 96.17 亿美元" }, [revised]), []);
  const transfer = { ...event!, summary: "CertiK 披露 21,900 枚 BTC 转账" };
  const draft = { ...followup, angle: "disclosure", anchor: "21,900 枚 BTC", question: "CertiK 会披露21900枚BTC的去向吗？" };
  assert.equal(selectSuggestions(transfer, [draft])[0]?.question, "CertiK 会披露21,900 枚 BTC的去向吗？");
  for (const text of ["121,900 枚 BTC", "2,1900 枚 BTC", "21,900.1 枚 BTC", "-21900枚BTC", "21900枚ETH", "其他转账"]) {
    assert.deepEqual(selectSuggestions(transfer, [{ ...draft, question: "CertiK 会披露" + text + "的去向吗？" }]), []);
  }
  assert.deepEqual(selectSuggestions({ ...report, summary: "损失 196.16 亿美元" }, [revised]), []);
  assert.deepEqual(selectSuggestions(event!, [{ ...candidate, question: "源名称是否有新标题包含 CertiK？" }]), []);
  assert.equal(groupEvents([hot], [], now + 86400000, new Map()).length, 0);
});

test("one event yields distinct outcomes, not multiple reactions or already established facts", () => {
  const now = Date.now();
  const [event] = groupEvents([{ eventKey: "story:claims", refs: ["aihot:item:claim"],
    title: "甲平台启动赔付，乙基金质疑首批名单", summary: "甲平台将补充明细并恢复提现", latest: "",
    factAt: new Date(now).toISOString(), origin: { itemId: "claim", sourceId: "platform", url: "https://example.org/claims",
      channel: "news", firstParty: true } }], [], now, new Map());
  const reply = { angle: "response", subject: "甲平台", anchor: "首批名单", question: "甲平台是否会回应首批名单争议？",
    known: "乙基金质疑名单", change: "回应名单争议", source: "甲平台公告", evidence: "official_post", hours: 8 };
  const payout = { ...reply, angle: "execution", anchor: "赔付", question: "甲平台是否会完成首批赔付？", change: "首笔赔付到账" };
  const disclosure = { ...reply, angle: "disclosure", question: "甲平台是否会披露首批名单明细？", change: "发布明细" };
  const milestone = { ...reply, angle: "milestone", anchor: "提现", question: "甲平台是否会恢复提现？", change: "提现恢复" };
  const choices = selectSuggestions(event!, [
    { ...payout, question: "甲平台是否已启动赔付？" },
    { ...reply, subject: "丙协会", question: "丙协会是否会回应首批名单？" }, reply,
    { ...reply, angle: "disclosure", subject: "乙基金", question: "乙基金会否对首批名单再次表态？", change: "再表态" },
    payout, { ...payout, change: "款项到达", question: "甲平台首批赔付会到账吗？" }, disclosure, milestone,
  ]);
  // event-outlook-5: concrete next steps lead, the single response draft comes last.
  assert.deepEqual(choices.map(c => c.question), [payout.question, disclosure.question, milestone.question, reply.question]);
  assert.ok(choices.every(c => !("angle" in c)));
  assert.deepEqual(selectSuggestions(event!, [{ ...payout, evidence: "other" }, { ...payout, angle: "price" },
    { ...payout, angle: undefined }, { ...payout, question: "是否会完成首批赔付？" }]), []);
});

test("only the worker pays, only once per version; authentication, correction and withdrawal are enforced on reads", async t => {
  const app = Fastify();
  mainSite.http!(app);
  t.after(() => app.close());
  const url = "/api/internal/event-outlooks";
  process.env.EVENT_OUTLOOK_ENABLED = "false";
  assert.equal((await app.inject({ url })).statusCode, 404);
  assert.equal(await writeOutlooks(), undefined);
  process.env.EVENT_OUTLOOK_ENABLED = "true";
  process.env.EVENT_OUTLOOK_TOKEN = randomBytes(32).toString("hex");
  const headers = { authorization: `Bearer ${process.env.EVENT_OUTLOOK_TOKEN}` };
  assert.equal((await app.inject({ url })).statusCode, 401);
  const provider = await stub(() => ({ choices: [{ message: { content: JSON.stringify({ candidates: [{ ...candidate, angle: "revision" }] }) } }],
    usage: { prompt_tokens: 200, completion_tokens: 60, total_tokens: 260 } }));
  t.after(() => provider.close());
  process.env.OUTLOOK_MODEL = "deepseek-flash";
  pointModels(provider.url, ["deepseek-flash"]);
  const id = newArticleId(), source = tag(), date = new Date(Date.now() - 60000), story = randomUUID();
  const title = "CertiK 发布年度报告";
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,next_fetch_at) VALUES (${source},'Test','rss','T1','editorial','2100-01-01')`;
  const [s] = await sql`INSERT INTO stories (public_id,title) VALUES (${story},${title}) RETURNING id`;
  const [f] = await sql`INSERT INTO facts (public_id,story_id,title) VALUES (${randomUUID()},${s!.id},${title}) RETURNING id`;
  await sql`INSERT INTO articles (id,source_id,identity_key,url,title,timeline_at,discovered_at,published_at)
    VALUES (${id},${source},${id},'https://example.org/report',${title},${date},${date},${date})`;
  const [a] = await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,title_zh,summary_zh,score,selected,output)
    VALUES (${id},1,'rule','pass',${title},${title},80,true,'{}') RETURNING id`;
  await sql`INSERT INTO publications (article_id,analysis_id,source_id,title,summary,url,channel,first_party,timeline_at,discovered_at,published_at,sort_at,
    story_id,fact_id,selected,eligible,visible_after,tags,body_mode,score)
    VALUES (${id},${a!.id},${source},${title},${title},'https://example.org/report','news',true,${date},${date},${date},${date},
    ${s!.id},${f!.id},true,true,${date},${[source]},'full',80)`;
  await sql`INSERT INTO fact_articles (fact_id,article_id,role) VALUES (${f!.id},${id},'report')`;
  const read = async () => {
    const res = await app.inject({ url, headers });
    assert.equal(res.statusCode, 200, res.body);
    assert.match(res.headers['cache-control'] as string, /no-store/);
    return res.json().events;
  };
  assert.deepEqual(await read(), []);
  assert.equal(provider.hits(), 0);
  assert.deepEqual(await writeOutlooks(), { attempted: 1, failed: 0, suggestions: 1 });
  const [event] = await read();
  assert.deepEqual(event.candidates, [candidate]);
  assert.equal(event.origin.url, "https://example.org/report");
  assert.equal(event.origin.itemId, id);
  assert.deepEqual(event.refs, [`aihot:item:${id}`]);
  assert.equal((await writeOutlooks())?.attempted, 0);
  assert.equal(provider.hits(), 1);
  await sql`UPDATE publications SET summary='CertiK 已修订数字' WHERE article_id=${id}`;
  assert.deepEqual(await read(), []);
  await sql`UPDATE publications SET summary=${title} WHERE article_id=${id}`;
  assert.deepEqual(await read(), [event]);
  await sql`UPDATE publications SET selected=false, eligible=false WHERE article_id=${id}`;
  assert.deepEqual(await read(), []);
  assert.equal(provider.hits(), 1);

  const prevBatch = process.env.EVENT_OUTLOOK_BATCH_LIMIT;
  const prevDaily = process.env.EVENT_OUTLOOK_DAILY_LIMIT;
  delete process.env.EVENT_OUTLOOK_BATCH_LIMIT;
  delete process.env.EVENT_OUTLOOK_DAILY_LIMIT;
  t.after(() => {
    if (prevBatch === undefined) delete process.env.EVENT_OUTLOOK_BATCH_LIMIT;
    else process.env.EVENT_OUTLOOK_BATCH_LIMIT = prevBatch;
    if (prevDaily === undefined) delete process.env.EVENT_OUTLOOK_DAILY_LIMIT;
    else process.env.EVENT_OUTLOOK_DAILY_LIMIT = prevDaily;
  });
  const marker = randomUUID();
  await sql`INSERT INTO receipts (logical_key,service,purpose,status,created_at)
    SELECT ${marker}::text || i, 'stub', 'event_outlook', 'failed',
      CASE WHEN i = 199 THEN now()-interval '25 hours' ELSE now() END FROM generate_series(1,199) AS i`;
  const load = async () => [1, 2, 3].map(n => ({ ...event, title: "CertiK 补充报告 " + n, eventKey: "story:" + n, revision: String(n).repeat(64) }));
  assert.deepEqual(await writeOutlooks(load, 99), { attempted: 1, failed: 0, suggestions: 1 });
  assert.equal(provider.hits(), 2);
  assert.equal((await writeOutlooks(load))?.attempted, 0);
  assert.equal(provider.hits(), 2);
});

test("a pinned announcement list requires stable same-origin links and explicit publication instants on every row", async t => {
  const config = { kind: "announcements", label: "CertiK 官方公告", aliases: ["CertiK"], url: "https://example.org/notices" };
  process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([config]);
  t.after(() => { delete process.env.EVENT_EVIDENCE_SOURCES; });
  assert.throws(authorities);
  process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([{ ...config, selector: "#notices" }]);
  const source = authorities()[0]!;
  const now = Date.parse("2026-03-01T02:00:00Z");
  const row = '<li><a href="/n/2">年度损失 <b>更新</b></a><time datetime="2026-03-01T09:00:00+08:00"></time></li>';
  const old = row.replace("/n/2", "/n/1").replace("09:00", "08:00");
  const doc = (rows: string) => '<html><body><ul id="notices">' + rows + '</ul></body></html>';
  const result = extractSnapshot(source, doc(row + old), now);
  assert.ok("entries" in result);
  assert.equal(result.entries[0]?.title, "年度损失 更新");
  assert.equal(result.entries[0]?.publishedAt, "2026-03-01T01:00:00.000Z");
  const absolute = extractSnapshot(source, doc(row.replace('/n/2', 'https://example.org/n/2') + old), now);
  assert.deepEqual(absolute, result);
  for (const invalid of ["", old + row, row + row, row + "<li>pending</li>", row.replace("+08:00", ""),
    row.replace("09:00", "11:00"), row.replace("03-01", "02-30"), row.replace("/n/2", "//other.example/n/2"),
    row.replace("/n/2", "/n/2?id=1"), row.replace("</li>", "<a href='/x'>other</a></li>")]) {
    assert.throws(() => extractSnapshot(source, doc(invalid), now));
  }
  assert.throws(() => extractSnapshot(source, doc(row).slice(0, -7), now));
  const { key, kind, label, url, configHash } = source;
  const [event] = groupEvents([{ eventKey: "story:news", refs: ["aihot:item:one"], title: "CertiK 年度损失报告", summary: "",
    latest: "", factAt: new Date(now).toISOString(), origin: { itemId: "one", sourceId: "news", url: "https://example.org/other", channel: "news", firstParty: false } }],
    [], now, new Map(), [{ aliases: config.aliases, watch: { key, kind, label, url, configHash } }]);
  const proposal = { ...candidate, question: "CertiK 的新公告标题会提到年度损失吗？", evidence: "release", source: label,
    probe: { key, op: "new_title", terms: ["年度损失"] } };
  assert.equal(selectSuggestions(event!, [proposal])[0]?.question, "CertiK 官方公告是否有新标题包含“年度损失”？");
  assert.deepEqual(selectSuggestions(event!, [{ ...proposal, question: "CertiK 会公开回应年度损失吗？" }]), []);
});

test("OKX English US notices pin the region, complete order, publication clock and source contract", async t => {
  const config = { kind: "announcements", format: "okx_en_us_v5", label: "OKX 美区英文公告", aliases: ["OKX"],
    url: "https://www.okx.com/api/v5/support/announcements" };
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["EVENT_EVIDENCE_SOURCES", "EVENT_OUTLOOK_TOKEN", "COLLECT_ENABLED"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.EVENT_OUTLOOK_TOKEN = randomBytes(32).toString("hex");
  process.env.COLLECT_ENABLED = "true";
  for (const invalid of [{ url: "https://example.org/" }, { kind: "rss" }, { selector: "#news" }, { label: "OKX" }, { format: undefined }]) {
    process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([{ ...config, ...invalid }]);
    assert.throws(authorities);
  }
  process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([config]);
  const watch = authorities()[0]!;
  const now = Date.now();
  const rows = Array.from({ length: 20 }, (_, i) => ({ url: "https://www.okx.com/en-us/help/notice-" + i,
    pTime: String(now - 1000 * (i + 1)), businessPTime: String(now + 60_000), title: "OKX announcement " + i }));
  const encode = (details: unknown[], code = "0") => JSON.stringify({ code, data: [{ details }] });
  const body = encode(rows);
  const valid = extractSnapshot(watch, body, now);
  assert.ok("entries" in valid && valid.entries.length === 20);
  assert.equal(valid.entries[0]!.publishedAt, new Date(now - 1000).toISOString());
  for (const invalid of [{ url: "https://www.okx.com/en-gb/help/sample" }, { url: rows[1]!.url }, { url: rows[0]!.url + "?x" },
    { title: "  " }, { pTime: undefined }, { pTime: String(now + 1) }, { pTime: String(now - 5000) }]) {
    assert.throws(() => extractSnapshot(watch, encode([{ ...rows[0], ...invalid }, ...rows.slice(1)]), now));
  }
  for (const text of [encode(rows.slice(1)), encode(rows, "1"), body.slice(1)]) assert.throws(() => extractSnapshot(watch, text, now));
  const fake = (date: number, age = "0") => async () => ({ status: 200, url: watch.url, truncated: false,
    headers: new Headers({ date: new Date(date).toUTCString(), age }), body: Buffer.from(body), text: () => body });
  await assert.rejects(sample(watch, fake(now - 61_000)), /INVALID_FETCH_DATE/);
  await assert.rejects(sample(watch, fake(now + 60_000)), /INVALID_FETCH_DATE/);
  await assert.rejects(sample(watch, fake(now, "61")), /INVALID_FETCH/);
  await sample(watch, async (url, options) => {
    assert.equal(url, watch.url);
    assert.equal(options?.maxRedirects, 0);
    assert.equal(options?.headers?.["accept-language"], "en-US");
    return fake(now)();
  });
  const [event] = groupEvents([{ title: "OKX 宣布 ZIL 迁移", summary: "", latest: "", eventKey: "story:okx", refs: ["aihot:item:zil"],
    factAt: new Date(now).toISOString(), origin: { itemId: "zil", sourceId: "test", url: rows[0]!.url, channel: "news", firstParty: true } }],
    [], now, new Map(), await currentWatches(new Date()));
  const proposal = (term: string) => ({ ...candidate, subject: "OKX", anchor: term, evidence: "release", source: watch.label,
    question: "OKX 美区英文公告是否有新标题包含“" + term + "”？", probe: { key: watch.key, op: "new_title", terms: [term] } });
  assert.deepEqual(selectSuggestions(event!, [proposal("迁移"), proposal("ZIL")]), [proposal("ZIL")]);

  // Global English OKX feed (/help/*) has its own isolated contract and source key.
  const globalConfig = { kind: "announcements", format: "okx_en_global_v5", label: "OKX 国际英文公告", aliases: ["OKX"],
    url: "https://www.okx.com/api/v5/support/announcements" };
  for (const invalid of [{ label: "OKX 美区英文公告" }, { label: "OKX" }, { selector: "#news" }, { kind: "rss" }]) {
    process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([{ ...globalConfig, ...invalid }]);
    assert.throws(authorities);
  }
  process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([globalConfig]);
  const globalWatch = authorities()[0]!;
  assert.notEqual(globalWatch.key, watch.key);
  const globalRows = Array.from({ length: 20 }, (_, i) => ({ url: "https://www.okx.com/help/notice-" + i,
    pTime: String(now - 1000 * (i + 1)), businessPTime: String(now + 60_000), title: "OKX global announcement " + i }));
  const globalBody = encode(globalRows);
  const globalValid = extractSnapshot(globalWatch, globalBody, now);
  assert.ok("entries" in globalValid && globalValid.entries.length === 20);
  assert.equal(globalValid.entries[0]!.publishedAt, new Date(now - 1000).toISOString());
  for (const invalid of [{ url: "https://www.okx.com/en-us/help/notice-0" }, { url: "https://www.okx.com/en-gb/help/sample" },
    { url: globalRows[1]!.url }, { url: globalRows[0]!.url + "?x" }]) {
    assert.throws(() => extractSnapshot(globalWatch, encode([{ ...globalRows[0], ...invalid }, ...globalRows.slice(1)]), now));
  }
  const fakeGlobal = (date: number, age = "0") => async () => ({ status: 200, url: globalWatch.url, truncated: false,
    headers: new Headers({ date: new Date(date).toUTCString(), age }), body: Buffer.from(globalBody), text: () => globalBody });
  await assert.rejects(sample(globalWatch, fakeGlobal(now - 61_000)), /INVALID_FETCH_DATE/);
  await sample(globalWatch, async (url, options) => {
    assert.equal(url, globalWatch.url);
    assert.equal(options?.maxRedirects, 0);
    assert.equal(options?.headers?.["accept-language"], "en-US");
    return fakeGlobal(now)();
  });
  const [globalEvent] = groupEvents([{ title: "OKX 宣布 ZIL 迁移", summary: "", latest: "", eventKey: "story:okx-global", refs: ["aihot:item:zil-global"],
    factAt: new Date(now).toISOString(), origin: { itemId: "zil-global", sourceId: "test", url: globalRows[0]!.url, channel: "news", firstParty: true } }],
    [], now, new Map(), await currentWatches(new Date()));
  const globalProposal = (term: string) => ({ ...candidate, subject: "OKX", anchor: term, evidence: "release", source: globalWatch.label,
    question: "OKX 国际英文公告是否有新标题包含“" + term + "”？", probe: { key: globalWatch.key, op: "new_title", terms: [term] } });
  assert.deepEqual(selectSuggestions(globalEvent!, [globalProposal("迁移"), globalProposal("ZIL")]), [globalProposal("ZIL")]);
});

test("Binance English notices pin one whole catalog, its English titles and the release clock", async t => {
  const url = "https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=48&pageNo=1&pageSize=20";
  const config = { kind: "announcements", format: "binance_listing_en_v1", label: "币安新币上线英文公告", aliases: ["Binance", "币安"], url };
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["EVENT_EVIDENCE_SOURCES", "EVENT_OUTLOOK_TOKEN", "COLLECT_ENABLED"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.EVENT_OUTLOOK_TOKEN = randomBytes(32).toString("hex");
  process.env.COLLECT_ENABLED = "true";
  for (const invalid of [{ url: url.replace("catalogId=48", "catalogId=161") }, { url: url.replace("pageSize=20", "pageSize=50") },
    { label: "币安下架英文公告" }, { format: "binance_delisting_en_v1" }, { format: undefined }, { selector: "#news" }, { kind: "rss" },
    // A query string stays reserved for the pinned formats.
    { format: undefined, selector: "#news", url: "https://example.org/notices?page=1" }]) {
    process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([{ ...config, ...invalid }]);
    assert.throws(authorities);
  }
  process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([config]);
  const watch = authorities()[0]!;
  const now = Date.now();
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: 290000 - i, code: (i.toString(16) + "a".repeat(32)).slice(0, 32),
    title: "Binance Will List Token" + i, type: 1, releaseDate: now - 1000 * (i + 1) }));
  const encode = (articles: unknown[], catalogId = 48, code = "000000") =>
    JSON.stringify({ code, success: true, data: { catalogs: [{ catalogId, catalogName: "New Cryptocurrency Listing", total: 2324, articles }] } });
  const body = encode(rows);
  const valid = extractSnapshot(watch, body, now);
  assert.ok("entries" in valid && valid.entries.length === 20);
  assert.equal(valid.entries[0]!.publishedAt, new Date(now - 1000).toISOString());
  for (const invalid of [{ code: rows[1]!.code }, { code: "ABC" }, { title: "  " }, { releaseDate: undefined },
    { releaseDate: String(now - 1000) }, { releaseDate: now + 1 }, { releaseDate: now - 5000 }]) {
    assert.throws(() => extractSnapshot(watch, encode([{ ...rows[0], ...invalid }, ...rows.slice(1)]), now));
  }
  for (const text of [encode(rows.slice(1)), encode(rows, 161), encode(rows, 48, "100001"), body.slice(1)]) {
    assert.throws(() => extractSnapshot(watch, text, now));
  }
  const fake = (date: number, age = "0") => async () => ({ status: 200, url, truncated: false,
    headers: new Headers({ date: new Date(date).toUTCString(), age }), body: Buffer.from(body), text: () => body });
  await assert.rejects(sample(watch, fake(now - 61_000)), /INVALID_FETCH_DATE/);
  await assert.rejects(sample(watch, fake(now, "61")), /INVALID_FETCH/);
  await sample(watch, async (requested, options) => {
    assert.equal(requested, url);
    assert.equal(options?.maxRedirects, 0);
    assert.equal(options?.headers?.lang, "en");
    return fake(now)();
  });
  const [event] = groupEvents([{ title: "币安将上线 ZAMA", summary: "", latest: "", eventKey: "story:binance-zama", refs: ["aihot:item:zama"],
    factAt: new Date(now).toISOString(), origin: { itemId: "zama", sourceId: "test", url: "https://www.binance.com/en/support/announcement/detail/x",
      channel: "news", firstParty: true } }], [], now, new Map(), await currentWatches(new Date()));
  const proposal = (term: string) => ({ ...candidate, subject: "币安", anchor: term, evidence: "release", source: watch.label,
    question: "币安新币上线英文公告是否有新标题包含“" + term + "”？", probe: { key: watch.key, op: "new_title", terms: [term] } });
  assert.deepEqual(selectSuggestions(event!, [proposal("上线"), proposal("ZAMA")]), [proposal("ZAMA")]);
});

test("operator-pinned fields and official lists supply authenticated, replayable evidence, not model URLs", async t => {
  const app = Fastify();
  mainSite.http!(app);
  t.after(() => app.close());
  const number = { kind: "number", label: "CertiK 报告总损失（美元）", url: "https://example.org/report", selector: "#total", aliases: ["CertiK"] };
  const rss = { kind: "rss", label: "官方公告", url: "https://example.org/rss", aliases: ["Binance"] };
  process.env.EVENT_EVIDENCE_SOURCES = JSON.stringify([number, rss]);
  process.env.EVENT_OUTLOOK_TOKEN = randomBytes(32).toString("hex");
  t.after(() => { delete process.env.EVENT_EVIDENCE_SOURCES; });
  const [metric, feed] = authorities();
  const now = Date.now();
  const html = '<span id="total">$9,615,728,882.00</span>';
  assert.throws(() => extractSnapshot(metric!, html + html, now));
  assert.throws(() => extractSnapshot(metric!, "", now));
  const xml = `<rss><channel><item><title>October update</title><link>https://example.org/a</link><pubDate>${new Date(now - 5000).toUTCString()}</pubDate></item></channel></rss>`;
  assert.throws(() => extractSnapshot(feed!, xml.slice(0, -6), now));
  assert.throws(() => extractSnapshot(feed!, xml.replace("pubDate", "missing"), now));
  assert.ok("entries" in extractSnapshot(feed!, xml, now));
  process.env.COLLECT_ENABLED = "true";
  const fake = async () => ({ status: 200, headers: new Headers(), url: metric!.url, truncated: false, body: Buffer.from(html), text: () => html });
  await assert.rejects(sample(metric!, async () => ({ ...await fake(), status: 503 })));
  assert.equal((await currentWatches(new Date())).length, 0);
  await sample(metric!, fake);
  const watches = await currentWatches(new Date());
  assert.equal(watches[0]?.watch.value, "9615728882");
  const event = groupEvents([{ title: "CertiK 发布报告", summary: "", latest: "", eventKey: "story:case", refs: ["aihot:item:example"],
    factAt: new Date(now).toISOString(), origin: { itemId: "example", sourceId: "test", url: metric!.url, channel: "news", firstParty: true } }], [], now, new Map(), watches)[0]!;
  const bound = { ...candidate, question: "CertiK 报告总损失（美元）是否仍为 9,615,728,882？", source: metric!.label,
    probe: { key: metric!.key, op: "unchanged", terms: [] } };
  assert.deepEqual(selectSuggestions(event, [candidate, bound, { ...bound, probe: { ...bound.probe, key: feed!.key } }]), [bound]);
  const unrelated = { ...event, title: "CertiK 融资进展", origin: { ...event.origin, url: "https://example.org/other" } };
  assert.equal(groupEvents([unrelated], [], now, new Map(), watches)[0]!.watches, undefined);
  const announcement = { ...event, title: "CertiK 年度损失报告", watches: [{ key: feed!.key, kind: "rss" as const,
    label: "CertiK 官方公告", url: rss.url, configHash: feed!.configHash }] };
  const proposal = { ...candidate, question: "CertiK 的新公告标题会提到年度损失吗？", evidence: "release", source: "CertiK 官方公告",
    probe: { key: feed!.key, op: "new_title", terms: ["年度损失"] } };
  assert.deepEqual(selectSuggestions(announcement, [proposal]), [{ ...proposal, question: "CertiK 官方公告是否有新标题包含“年度损失”？" }]);
  assert.deepEqual(selectSuggestions(announcement, [{ ...proposal, probe: { ...proposal.probe, terms: ["CertiK"] } }]), []);
  const url = `/api/internal/event-evidence?key=${metric!.key}&from=${now - 1000}&to=${Date.now()}`;
  assert.equal((await app.inject({ url })).statusCode, 401);
  const headers = { authorization: `Bearer ${process.env.EVENT_OUTLOOK_TOKEN}` };
  const res = await app.inject({ url, headers });
  assert.equal(res.statusCode, 200);
  const payload = res.json();
  assert.equal(payload.samples.length, 1);
  assert.deepEqual(payload.observations[payload.samples[0].hash], { value: "9615728882" });
  assert.equal((await app.inject({ url: url.replace(metric!.key, "https://other.test"), headers })).statusCode, 400);
});
