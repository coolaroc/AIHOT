import assert from "node:assert/strict";
import { test } from "node:test";
import { isDataNews } from "../backend/data-news.ts";

const pa = (title: string) => isDataNews({ sourceId: "rss-panews", title });
const odaily = (title: string) => isDataNews({ sourceId: "rss-odaily-flash", title });

test("single ETF-flow, US-data and Fed-rate reports are nominated", () => {
  for (const title of [
    "比特币现货 ETF 昨日总净流出 2.17 亿美元，灰度 BTC 净流入 868.45 万美元居首",
    "以太坊现货 ETF 昨日净流入 4299.98 万美元，贝莱德 ETHA 净流入3790.33 万美元居首",
    "以太坊现货ETF终结连续十一周净流出，上周净流入 4783.05 万美元，",
    "终结连续十一周净流出，以太坊现货 ETF 上周净流入 4783.05 万美元",
    "美国11月未季调CPI年率 2.7%，预期 2.8%", "美国 11 月核心 PCE 物价指数同比 2.8%", "美国12月失业率 4.5%，预期 4.4%",
    "美国劳工部：美国12月非农就业人口增加 6 万人",
    "美联储宣布加息 25 个基点", "美联储维持利率不变，符合市场预期", "美联储如期降息25个基点",
    "美联储官员暗示2027年进一步加息，Beth Hammack称需再加息几次", "美联储沃勒：若通胀回落，支持明年降息",
  ]) assert.ok(pa(title), title);
  assert.ok(odaily("美联储官员暗示2027年进一步加息，Beth Hammack称需再加息几次"));
  assert.ok(!odaily("比特币现货 ETF 昨日总净流出 2.17 亿美元"), "one source is enough for the daily figure");
  assert.ok(!isDataNews({ sourceId: "rss-cointelegraph", title: "美联储宣布加息 25 个基点" }));
});

test("digests, other coins, promotions, opinions and foreign data are not", () => {
  for (const title of [
    "PA日报 | 比特币现货ETF昨日净流入1255.18万美元；MiniMax安全负责人称AI破解比特币需看攻击成本",
    "一周预告 | Anthropic纳入纳斯达克100指数、美国公布11月PCE数据；超112亿美元加密期权到期",
    "美国 HYPE 现货 ETF 单日净流入 229.81 万美元", "XRP 现货 ETF 上周净流出 499.79 万美元，灰度 GXRP 为唯一流出",
    "数据：现货比特币ETF年内净流出已达75.5亿美元，总净资产缩水过半", "数据：美国比特币ETF今日净流出2237枚BTC",
    "74 亿美元撤离：比特币 ETF 的“蜜月期”在 2026 年终结", "Gate 理财加息狂欢第 2 期已开启，USDT、BTC、ETH、XAUT 理财最高年化10%",
    "QCP：美联储预计2027年再加息两次，甲骨文自由现金流为-244亿美元", "美联储1月加息25个基点的概率为 31%",
    "美国11月CPI降温，比特币还能涨吗？", "日本11月核心CPI同比上涨 3.0%", "美国上周初请失业金人数 21.4 万人",
  ]) assert.ok(!pa(title), title);
});
