// Market asset ticker & catalyst normalization over the industry pack's catalog (industry/taxonomy.ts).
// Keeps extracted symbols grounded in source text and normalized to canonical crypto / US-equity tickers.
import { z } from "zod";
import type { AssetBias, AssetKind, AssetRole, CatalystImpact, CatalystType, MarketAssetRef, MarketCatalyst } from "@aihot/contracts/site";
import { ENTITY_TO_ASSET_SYMBOL, MARKET_ASSET_CATALOG, NON_ASSET_SYMBOLS } from "@aihot/industry/taxonomy";

export const ASSET_KINDS = ["crypto", "us_stock", "macro"] as const satisfies readonly AssetKind[];
export const ASSET_ROLES = ["primary", "related"] as const satisfies readonly AssetRole[];
export const ASSET_BIASES = ["bullish", "bearish", "neutral"] as const satisfies readonly AssetBias[];

export const CATALYST_TYPES = [
  "listing",
  "security",
  "unlock_supply",
  "etf_flow",
  "regulation",
  "protocol",
  "funding_mna",
  "earnings",
  "macro",
  "none",
] as const satisfies readonly CatalystType[];

export const CATALYST_IMPACTS = ["high", "medium", "low", "none"] as const satisfies readonly CatalystImpact[];

export const MarketAssetSchema = z.object({
  symbol: z.string().trim().min(1).max(40),
  kind: z.enum(ASSET_KINDS).catch("crypto"),
  role: z.enum(ASSET_ROLES).catch("related"),
  bias: z.enum(ASSET_BIASES).catch("neutral"),
});

export const MarketCatalystSchema = z.object({
  type: z.enum(CATALYST_TYPES).catch("none"),
  impact: z.enum(CATALYST_IMPACTS).catch("none"),
});

type CatalogEntry = (typeof MARKET_ASSET_CATALOG)[number];

const ALIAS_LOOKUP = new Map<string, CatalogEntry>();
const BY_SYMBOL = new Map<string, CatalogEntry>();
for (const entry of MARKET_ASSET_CATALOG) {
  BY_SYMBOL.set(entry.symbol, entry);
  ALIAS_LOOKUP.set(entry.symbol.toLowerCase(), entry);
  for (const alias of entry.aliases) {
    ALIAS_LOOKUP.set(alias.trim().toLowerCase(), entry);
  }
}

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;
const RAW_TICKER_RE = /^[A-Z][A-Z0-9]{1,9}$/;
const AMBIGUOUS_SHORT_ASCII = new Set(["op", "ar", "ai", "on", "in", "go", "ok", "us", "io", "ip", "id", "me", "my", "to", "so", "do", "no", "up", "at", "as", "is", "it", "be", "by", "or", "if", "of", "an", "we", "he", "co", "am", "pm", "re", "vs", "ad", "ex", "tv", "pr", "vc", "hr", "ir", "qa", "ui", "ux", "os"]);

function aliasMatchesText(alias: string, text: string): boolean {
  const clean = alias.trim();
  if (!clean || !text) return false;
  if (CJK_RE.test(clean)) return text.includes(clean);
  const escaped = clean.replace(ESCAPE_RE, "\\$&");
  // Short ambiguous 2-char ASCII aliases (e.g. "op", "ar") must appear uppercase or with $ prefix.
  if (clean.length <= 2 && AMBIGUOUS_SHORT_ASCII.has(clean.toLowerCase())) {
    const upper = clean.toUpperCase().replace(ESCAPE_RE, "\\$&");
    return new RegExp(`(?:\\$|\\b)${upper}\\b`).test(text);
  }
  return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, "i").test(text);
}

function unknownTickerGrounded(symbol: string, text: string): boolean {
  if (!text) return false;
  const escaped = symbol.replace(ESCAPE_RE, "\\$&");
  // Explicit cashtag ($XYZ) can match case-insensitively; bare ticker must appear uppercase as a distinct token.
  if (new RegExp(`\\$${escaped}(?![A-Za-z0-9])`, "i").test(text)) return true;
  if (symbol.length <= 2) return false;
  return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`).test(text);
}

function resolveRawSymbol(raw: string): { symbol: string; kindHint: AssetKind | null; catalog: CatalogEntry | null } | null {
  const cleaned = raw.trim().replace(/^[$#]+/, "").replace(/\s+/g, " ");
  if (!cleaned) return null;
  const known = ALIAS_LOOKUP.get(cleaned.toLowerCase());
  if (known) return { symbol: known.symbol, kindHint: known.kind, catalog: known };
  // Strip common quote-pair suffixes such as BTC/USDT, ETH-USD, SOLUSDT, NVDAX
  const base = cleaned
    .toUpperCase()
    .replace(/[-/](?:USDT|USDC|USD|PERP)$/i, "")
    .replace(/(?:USDT|USDC)$/i, (m, offset: number, str: string) => (offset >= 2 && str.length - m.length >= 2 ? "" : m));
  const baseKnown = ALIAS_LOOKUP.get(base.toLowerCase());
  if (baseKnown) return { symbol: baseKnown.symbol, kindHint: baseKnown.kind, catalog: baseKnown };
  if (!RAW_TICKER_RE.test(base) || NON_ASSET_SYMBOLS.has(base)) return null;
  return { symbol: base, kindHint: null, catalog: null };
}

/**
 * Normalize and ground model-extracted market assets against the original article text and verified subjects.
 * Drops hallucinated symbols, normalizes entity names (Curve -> CRV, Coinbase -> COIN), and caps to 5.
 */
export function normalizeMarketAssets(
  rawAssets: ReadonlyArray<z.infer<typeof MarketAssetSchema>> | null | undefined,
  textEvidence: string,
  subjects: readonly string[] = [],
): MarketAssetRef[] {
  if (!rawAssets?.length) return [];
  const subjectSymbols = new Set<string>();
  for (const s of subjects) {
    const mapped = ENTITY_TO_ASSET_SYMBOL[s.trim().toLowerCase()];
    if (mapped) subjectSymbols.add(mapped.symbol);
  }

  const bySymbol = new Map<string, MarketAssetRef>();
  for (const item of rawAssets) {
    if (!item || typeof item.symbol !== "string") continue;
    const resolved = resolveRawSymbol(item.symbol);
    if (!resolved) continue;
    const { symbol, kindHint, catalog } = resolved;
    const kind: AssetKind = kindHint ?? item.kind;
    const grounded = kind === "macro"
      || subjectSymbols.has(symbol)
      || (catalog
        ? catalog.aliases.some((alias) => aliasMatchesText(alias, textEvidence)) || aliasMatchesText(symbol, textEvidence)
        : unknownTickerGrounded(symbol, textEvidence));
    if (!grounded) continue;

    const existing = bySymbol.get(symbol);
    if (!existing) {
      bySymbol.set(symbol, { symbol, kind, role: item.role, bias: item.bias });
    } else {
      bySymbol.set(symbol, {
        symbol,
        kind: existing.kind,
        role: existing.role === "primary" || item.role === "primary" ? "primary" : "related",
        bias: existing.bias !== "neutral" ? existing.bias : item.bias,
      });
    }
  }

  return [...bySymbol.values()]
    .sort((a, b) => (a.role === b.role ? 0 : a.role === "primary" ? -1 : 1))
    .slice(0, 5);
}

/**
 * Deterministic fallback asset extraction for items without model-extracted assets (e.g., official editorial
 * items that skipped LLM or legacy analyses). Never blindly defaults to BTC when nothing matches.
 */
export function inferFallbackAssets(input: {
  title?: string | null;
  summary?: string | null;
  subjects?: readonly string[] | null;
}): MarketAssetRef[] {
  const out = new Map<string, MarketAssetRef>();
  const add = (symbol: string, kind: AssetKind, role: AssetRole) => {
    if (!out.has(symbol)) out.set(symbol, { symbol, kind, role, bias: "neutral" });
  };

  const title = (input.title ?? "").trim();
  const summary = (input.summary ?? "").trim();
  const evidence = `${title}\n${summary}`;

  for (const s of input.subjects ?? []) {
    const mapped = ENTITY_TO_ASSET_SYMBOL[s.trim().toLowerCase()];
    if (!mapped) continue;
    const entry = BY_SYMBOL.get(mapped.symbol);
    // Guard against legacy ungrounded subject hallucinations (e.g. Kraken mis-tagged as binance).
    const grounded = !evidence.trim()
      || (entry ? entry.aliases.some((alias) => aliasMatchesText(alias, evidence)) : aliasMatchesText(mapped.symbol, evidence));
    if (grounded) add(mapped.symbol, mapped.kind, out.size === 0 ? "primary" : "related");
  }

  const scan = (text: string, roleForFirst: AssetRole) => {
    if (!text) return;
    for (const entry of MARKET_ASSET_CATALOG) {
      if (out.size >= 5) break;
      if (out.has(entry.symbol)) continue;
      // Avoid matching macro on generic words unless there is no explicit asset yet.
      if (entry.kind === "macro" && out.size > 0) continue;
      if (entry.aliases.some((alias) => aliasMatchesText(alias, text))) {
        add(entry.symbol, entry.kind, out.size === 0 ? roleForFirst : "related");
      }
    }
  };

  scan(title, "primary");
  if (out.size === 0 && summary) scan(summary.slice(0, 300), "related");

  return [...out.values()].slice(0, 5);
}

/** Normalize model-extracted catalyst classification, enforcing `none` consistency. */
export function normalizeMarketCatalyst(
  raw: z.infer<typeof MarketCatalystSchema> | null | undefined,
): MarketCatalyst | null {
  if (!raw) return null;
  if (raw.type === "none" || raw.impact === "none") {
    return { type: "none", impact: "none" };
  }
  return { type: raw.type, impact: raw.impact };
}

/** Normalize a URL query parameter `?symbol=` into a safe canonical uppercase ticker or null. */
export function normalizeQuerySymbol(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? "").trim().replace(/^[$#]+/, "");
  if (!cleaned) return null;
  const known = ALIAS_LOOKUP.get(cleaned.toLowerCase());
  if (known) return known.symbol;
  const upper = cleaned.toUpperCase();
  return RAW_TICKER_RE.test(upper) && !NON_ASSET_SYMBOLS.has(upper) ? upper : null;
}

/** Safe runtime parser for JSONB `publications.assets`. */
export function parseStoredAssets(value: unknown): MarketAssetRef[] {
  const parsed = typeof value === "string"
    ? (() => { try { return JSON.parse(value); } catch { return []; } })()
    : value;
  if (!Array.isArray(parsed)) return [];
  const out: MarketAssetRef[] = [];
  for (const row of parsed) {
    const res = MarketAssetSchema.safeParse(row);
    if (res.success) out.push(res.data);
  }
  return out.slice(0, 5);
}

/** Safe runtime parser for JSONB `publications.catalyst`. */
export function parseStoredCatalyst(value: unknown): MarketCatalyst | null {
  if (!value) return null;
  const parsed = typeof value === "string"
    ? (() => { try { return JSON.parse(value); } catch { return null; } })()
    : value;
  const res = MarketCatalystSchema.safeParse(parsed);
  return res.success ? normalizeMarketCatalyst(res.data) : null;
}
