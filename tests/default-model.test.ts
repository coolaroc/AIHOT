// The engine's own model: one OpenAI-compatible model (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL) runs every
// step of the analysis when nothing picks another one for a step.
import { pointModels, Reply, stub, tag } from "./setup.ts";
import { analysisStep, SELECTING_SCORE, type AnalysisStep } from "./analysis-steps.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { analyzeArticle, loadAnalyzeInput, runSelectionScores } from "@aihot/backend/editorial/analyze";
import { CAPABILITIES, type Capability } from "@aihot/backend/editorial/models";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { chatJson } from "@aihot/backend/providers/llm";
import { z } from "zod";
import { PREFILTER_SYSTEM } from "@aihot/backend/editorial/writing";

// Nothing chosen per step: every capability falls back to the `default` model (a step the site
// gives a model of its own is sent back to it by its environment variable).
for (const c of Object.values(CAPABILITIES) as Capability[]) {
  if (c.default === "default") delete process.env[c.env];
  else process.env[c.env] = "default";
}

const T = tag();
const SOURCE = `test-default-model-${T}`;
const seen: Array<{ model: string; step: AnalysisStep }> = [];
const backupThinking: Array<{ step: AnalysisStep; enabled: boolean }> = [];
const bodies: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
let primaryUnavailable = false;
const answer = (body: string) => {
  bodies.push(JSON.parse(body));
  const step = analysisStep(body);
  seen.push({ model: (JSON.parse(body) as { model: string }).model, step });
  const content =
    step === "prefilter" ? { label: "PASS", reason: "测试" }
    : step === "score" ? { attentionScore: SELECTING_SCORE }
    : step === "understand" ? { itemType: "product_launch", authorRole: "principal", tags: ["产品更新"], editorialJudgment: "理由", titleZh: "一个模型的标题", summaryZh: "一个模型写的摘要。第二句。" }
    : step === "structure" ? { category: "ai-products", tags: ["产品更新"], subjects: [], fact: null }
    : "title_zh: 标题\nsummary_zh: 摘要。";
  return { id: `stub-${seen.length}`, choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
};
const provider = await stub((_hit, req) => primaryUnavailable ? new Reply(503, { error: "overloaded" }) : answer(req.body));
const backup = await stub((_hit, req) => {
  backupThinking.push({ step: analysisStep(req.body), enabled: JSON.parse(req.body).thinking?.type === "enabled" });
  return answer(req.body);
});

pointModels(backup.url, ["deepseek-flash"]);
Object.assign(process.env, { LLM_BASE_URL: `${provider.url}/v1`, LLM_API_KEY: "test-key", LLM_MODEL: "one-model", MODEL_CALLS_ENABLED: "true" });

before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at) VALUES (${SOURCE}, 'Test default model', 'rss', 'T1', 'editorial', '2100-01-01')`;
});
after(async () => {
  await provider.close();
  await backup.close();
  await stopBoss();
  await closeDb();
});

test("one model runs the prefilter, both scores, the writing and the structure", async () => {
  const { articleId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/${T}`, title: `A product launch ${T}`, bodyText: `A company launched a product with pricing and availability. ${T} `.repeat(6),
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(Date.now() - 60_000),
  } as never);
  const res = await analyzeArticle(articleId);
  assert.equal(res!.output!.selected, true);
  assert.equal(res!.output!.titleZh, "一个模型的标题");
  assert.deepEqual(seen.map((r) => r.step).sort(), ["prefilter", "score", "score", "structure", "understand"]);
  assert.ok(seen.every((r) => r.model === "one-model"), "every request names the configured model");
  const services = await sql<{ service: string }[]>`SELECT DISTINCT service FROM receipts WHERE subject LIKE ${`article:${articleId}%`}`;
  assert.deepEqual(services.map((s) => s.service), ["llm"]);
});

test("an unavailable relay uses official backups, preserves scoring thinking mode and keeps its receipts", async () => {
  primaryUnavailable = true;
  process.env.SCORE_MODEL = "aihub-flash-think";
  const start = seen.length;
  try {
    const { articleId } = await upsertMaterial({
      sourceId: SOURCE, url: `https://example.com/${T}/outage`, title: `Another product launch ${T}`,
      bodyText: `A different company launched a product with new pricing and availability. ${T} `.repeat(6),
      bodyStatus: "ok", via: "fetch", publishedAt: new Date("2026-09-28T01:02:03Z"),
    } as never);
    const res = await analyzeArticle(articleId);
    assert.equal(res!.output!.selected, true);
    assert.equal(res!.output!.scoreModel, "deepseek-flash-think");
    const calls = seen.slice(start);
    assert.deepEqual(calls.map(r => r.step).sort(), ["prefilter", "score", "score", "structure", "understand"]);
    assert.ok(calls.every(r => r.model === "deepseek-flash"));
    assert.equal(backupThinking.filter(r => r.step === "score" && r.enabled).length, 2);
    assert.ok(backupThinking.filter(r => r.step !== "score").every(r => !r.enabled));
    const receipts = await sql<{ purpose: string; service: string }[]>`
      SELECT purpose, service FROM receipts WHERE subject LIKE ${`article:${articleId}%`} AND status IN ('received', 'completed')`;
    assert.equal(receipts.length, 5);
    assert.ok(receipts.every(r => r.service === "deepseek"));

    const input = await loadAnalyzeInput(articleId);
    const before = backup.hits();
    await assert.rejects(runSelectionScores(input!, { scoreModel: "default", attemptTag: "explicit-evaluation" }), /503/);
    assert.equal(backup.hits(), before, "an explicit scoring evaluation never mixes in another provider");
  } finally {
    primaryUnavailable = false;
    delete process.env.SCORE_MODEL;
  }
});

test("a gateway that ignores system messages receives instructions with text and image input; official calls keep system messages", async () => {
  const previous = process.env.LLM_SYSTEM_IN_USER;
  process.env.LLM_SYSTEM_IN_USER = "true";
  const options = { purpose: "deploy_probe", promptVersion: "system-input-test", system: "Return JSON with label and reason.", schema: z.object({ label: z.string(), reason: z.string() }) };
  const gateway = await stub((_hit, req) => {
    const { messages } = JSON.parse(req.body);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].role, "user");
    if (typeof messages[0].content === "string") assert.equal(messages[0].content, `${options.system}\n\nmaterial`);
    else assert.deepEqual(messages[0].content, [{ type: "text", text: options.system }, { type: "text", text: "material" }, { type: "image_url", image_url: { url: "https://example.com/image.jpg" } }]);
    return { choices: [{ message: { content: '{"label":"BLOCK","reason":"test"}' } }] };
  });
  const previousUrl = process.env.LLM_BASE_URL;
  try {
    process.env.LLM_BASE_URL = `${gateway.url}/v1`;
    await chatJson({ ...options, model: "default", subject: `${T}:folded-text`, user: "material" });
    await chatJson({ ...options, model: "aihub-flash-think", subject: `${T}:folded-image`, user: [{ type: "text", text: "material" }, { type: "image_url", image_url: { url: "https://example.com/image.jpg" } }] });
    assert.equal(gateway.hits(), 2);
    await chatJson({ model: "deepseek-flash", purpose: "deploy_probe", subject: `${T}:official-system`, promptVersion: "system-input-test", system: PREFILTER_SYSTEM, user: "material", schema: z.object({}) });
    assert.equal(bodies.at(-1)!.messages[0]!.role, "system");
  } finally {
    process.env.LLM_BASE_URL = previousUrl;
    if (previous === undefined) delete process.env.LLM_SYSTEM_IN_USER;
    else process.env.LLM_SYSTEM_IN_USER = previous;
    await gateway.close();
  }
});
