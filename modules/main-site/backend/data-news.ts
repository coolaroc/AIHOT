// 固定的数据消息：比特币/以太坊现货 ETF 的净流向，美国 CPI、PCE、失业率与非农，美联储利率决定和官员对利率的表态。
// 这类消息每条只有一个数字或一句表态，评分模型给不到精选门槛，所以按信源和原标题直接列为精选候选；
// 仍要经过新闻归并和增量判断，重复的不会再出一张卡，后台也可以手动取消。

const FLOW_SOURCES = new Set(["rss-panews"]);
/** 数据和利率消息不多，漏一条代价高：两家快讯都收，同一条由归并合成一张卡。 */
const MACRO_SOURCES = new Set(["rss-panews", "rss-odaily-flash"]);

/** 汇总、预告合集、行情点评和提问式文章，不是一条单独的数据消息。 */
const NOT_ONE_FACT = /[|｜丨?？]|日报|周报|早讯|午讯|晚讯|预告|概率|昨夜今晨|交易时刻/;
const ETF_FLOW = /^(?:终结[^，,]{1,16}[，,]\s*)?(?:美国)?\s*(?:比特币|以太坊)\s*现货\s*ETF[^。]{0,24}(?:昨日|上周)(?:总)?净流[入出]/;
const US_DATA = /^美国(?:劳工部|劳工统计局|商务部|经济分析局)?[^，,。]{0,10}\d{1,2}\s*月[^，,。]{0,14}(?:\bCPI|\bPCE|失业率|非农)/;
const FED_DECISION = /^(?:美联储|FOMC)\s*(?:(?:宣布|决定|如期|再次|连续[^，,]{1,4}|将)\s*)*(?:加息|降息|维持[^，,]{0,10}利率|按兵不动|(?:上调|下调)[^，,]{0,10}利率)/;
const FED_SPEAKER = /^美联储(?:主席|副主席|理事|官员|[^，,：:\s]{2,8}[：:])[^。]*(?:加息|降息|利率)/;

export function isDataNews({ sourceId, title }: { sourceId: string; title: string }): boolean {
  const text = title.trim();
  if (NOT_ONE_FACT.test(text)) return false;
  if (FLOW_SOURCES.has(sourceId) && ETF_FLOW.test(text)) return true;
  return MACRO_SOURCES.has(sourceId) && (US_DATA.test(text) || FED_DECISION.test(text) || FED_SPEAKER.test(text));
}
