// Standalone tests for structured market asset & catalyst extraction (editorial/assets.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  inferFallbackAssets,
  normalizeMarketAssets,
  normalizeMarketCatalyst,
  normalizeQuerySymbol,
  parseStoredAssets,
  parseStoredCatalyst,
} from "@aihot/backend/editorial/assets";
import { readFileSync } from "node:fs";
import path from "node:path";
import { migrationPlan } from "../scripts/migration-safety.ts";

test("normalizes entity names into canonical crypto and US-stock tickers while dropping ungrounded hallucinations", () => {
  const text = "Curve Finance 公布新回购方案，同时 Coinbase 财报超预期并上线 $JTO 永续合约，Base 生态热度攀升。";
  const result = normalizeMarketAssets(
    [
      { symbol: "Curve", kind: "crypto", role: "primary", bias: "bullish" },
      { symbol: "Coinbase", kind: "crypto", role: "primary", bias: "bullish" },
      { symbol: "$jto", kind: "crypto", role: "related", bias: "bullish" },
      { symbol: "Base", kind: "crypto", role: "related", bias: "neutral" },
      { symbol: "SOL", kind: "crypto", role: "related", bias: "bullish" }, // not in text or subjects -> hallucination
    ],
    text,
    ["curve", "coinbase"],
  );
  assert.deepEqual(result, [
    { symbol: "CRV", kind: "crypto", role: "primary", bias: "bullish" },
    { symbol: "COIN", kind: "us_stock", role: "primary", bias: "bullish" },
    { symbol: "JTO", kind: "crypto", role: "related", bias: "bullish" },
  ]);
});

test("supports macro assets and never forces BTC when no token is mentioned", () => {
  const macro = normalizeMarketAssets(
    [{ symbol: "MACRO", kind: "macro", role: "primary", bias: "bearish" }],
    "美联储 FOMC 纪要释放鹰派信号，市场下调年内降息预期。",
    [],
  );
  assert.deepEqual(macro, [{ symbol: "MACRO", kind: "macro", role: "primary", bias: "bearish" }]);

  const fallbackNone = inferFallbackAssets({
    title: "某安全团队发布智能合约审计最佳实践指南",
    summary: "分享如何防止重入漏洞与权限误配置。",
    subjects: ["slowmist"],
  });
  assert.deepEqual(fallbackNone, []);

  // Ungrounded legacy subject (e.g. Kraken mis-tagged as binance) is dropped cleanly
  const ungroundedSubject = inferFallbackAssets({
    title: "Kraken 母公司 Payward 获 OCC 有条件批准设立国民信托银行",
    summary: "Payward 宣布推进数字资产托管与欧洲银行业务。",
    subjects: ["binance"],
  });
  assert.deepEqual(ungroundedSubject, []);
});

test("fallback asset inference resolves crypto and US equities cleanly from subjects and title", () => {
  const out = inferFallbackAssets({
    title: "英伟达财报超预期带动 AI 算力概念走强，Hyperliquid 成交量创新高",
    summary: "",
    subjects: ["hyperliquid"],
  });
  assert.deepEqual(out, [
    { symbol: "HYPE", kind: "crypto", role: "primary", bias: "neutral" },
    { symbol: "NVDA", kind: "us_stock", role: "related", bias: "neutral" },
  ]);
});

test("catalyst normalization enforces none consistency and storage round-trip", () => {
  assert.deepEqual(normalizeMarketCatalyst({ type: "security", impact: "high" }), { type: "security", impact: "high" });
  assert.deepEqual(normalizeMarketCatalyst({ type: "none", impact: "high" }), { type: "none", impact: "none" });
  assert.deepEqual(normalizeMarketCatalyst({ type: "protocol", impact: "none" }), { type: "none", impact: "none" });
  assert.equal(normalizeMarketCatalyst(null), null);

  assert.deepEqual(parseStoredAssets('[{"symbol":"ETH","kind":"crypto","role":"primary","bias":"bullish"}]'), [
    { symbol: "ETH", kind: "crypto", role: "primary", bias: "bullish" },
  ]);
  assert.deepEqual(parseStoredCatalyst('{"type":"etf_flow","impact":"high"}'), { type: "etf_flow", impact: "high" });
});

test("normalizeQuerySymbol canonicalizes aliases and rejects non-asset tags", () => {
  assert.equal(normalizeQuerySymbol("ethereum"), "ETH");
  assert.equal(normalizeQuerySymbol("$nvda"), "NVDA");
  assert.equal(normalizeQuerySymbol("curve"), "CRV");
  assert.equal(normalizeQuerySymbol("DeFi"), null);
  assert.equal(normalizeQuerySymbol("Base"), null);
});

test("new online migrations pass online migration safety planner", () => {
  const dir = path.resolve(import.meta.dirname, "..", "database", "migrations");
  assert.equal(migrationPlan(readFileSync(path.join(dir, "0128_publications_assets.sql"), "utf8")).kind, "transaction");
  assert.equal(migrationPlan(readFileSync(path.join(dir, "0129_publications_catalyst.sql"), "utf8")).kind, "transaction");
  assert.equal(migrationPlan(readFileSync(path.join(dir, "0130_publications_assets_idx.sql"), "utf8")).kind, "index");
});
