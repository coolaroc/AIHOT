// 英文版用的行业词：类别、标签、主题和公司的英文名。键是 taxonomy.ts、topics.json 里的中文写法或 key；
// 换行业时和它们一起改。网页英文页和英文的公开接口都读这里，没写到的词照原样显示；tests/industry-english.standalone.test.ts 检查都写到了。
import type { CATEGORIES } from "./taxonomy.ts";

type CategoryKey = (typeof CATEGORIES)[number]["key"];

/** 类别：筛选标签、分类 RSS 标题、日报栏目。 */
export const CATEGORY_EN: Record<CategoryKey, { label: string; feedLabel: string; section: string }> = {
  "l1-l2": { label: "L1/L2", feedLabel: "L1 & Layer2", section: "Layer1 & Layer2 progress" },
  defi: { label: "DeFi", feedLabel: "DeFi & Finance", section: "DeFi & on-chain finance" },
  "ai-depin": { label: "AI/DePIN", feedLabel: "AI & DePIN", section: "AI & decentralized infrastructure" },
  security: { label: "Security", feedLabel: "Security & Hacks", section: "Security alerts & incidents" },
  policy: { label: "Policy", feedLabel: "Policy & Regulation", section: "Global policy & compliance" },
  industry: { label: "Industry", feedLabel: "Industry & Funding", section: "Industry news & funding" },
  opinion: { label: "Opinion", feedLabel: "Opinion", section: "Research & opinion" },
  tip: { label: "Tutorials", feedLabel: "Tutorials", section: "Research & opinion" },
};

/** 标签（含 TAG_DISPLAY 里给读者看的短词）。 */
export const TAG_EN: Record<string, string> = {
  协议升级: "Protocol upgrades",
  产品更新: "Product updates",
  "研报/研究": "Research",
  "安全/预警": "Security alerts",
  "融资/并购": "Funding & M&A",
  "政策/监管": "Policy & regulation",
  政策: "Policy",
  大佬观点: "Opinion",
  "教程/实践": "Tutorials",
  教程: "Tutorials",
  "现象/趋势": "Trends",
  趋势: "Trends",
  "开源/仓库": "Open source",
  开源: "Open source",
  "评测/数据": "Data & benchmarks",
  行业动态: "Industry",
  其他: "Other",
  以太坊: "Ethereum",
  借贷: "Lending",
  稳定币: "Stablecoins",
  链上衍生品: "On-chain derivatives",
  预言机: "Oracles",
  预测市场: "Prediction markets",
  "链游/GameFi": "GameFi",
  跨链: "Cross-chain",
  "ZK/零知识证明": "Zero-knowledge proofs",
  模块化区块链: "Modular blockchains",
  "钱包/账户抽象": "Wallets & AA",
  代币经济: "Tokenomics",
};

/** 主题（topics.json 的 slug）：名字和一句话介绍。 */
export const TOPIC_EN: Record<string, { name: string; definition: string }> = {
  ethereum: { name: "Ethereum", definition: "Ethereum upgrades, Foundation updates, EIPs and core ecosystem progress." },
  vitalik: { name: "Vitalik Buterin", definition: "Latest essays, technical proposals and public positions from Vitalik Buterin." },
  solana: { name: "Solana", definition: "Solana performance, Firedancer client, ecosystem milestones and core technical updates." },
  bitcoin: { name: "Bitcoin", definition: "Bitcoin Core development, Taproot/Runes, Bitcoin Layer2s and spot ETF dynamics." },
  uniswap: { name: "Uniswap", definition: "Uniswap protocol upgrades (v4/Unichain), liquidity governance and Labs releases." },
  aave: { name: "Aave", definition: "Aave lending governance, GHO stablecoin and cross-chain liquidity deployments." },
  arbitrum: { name: "Arbitrum", definition: "Arbitrum Nitro, Orbit L3 chains and Foundation ecosystem programs." },
  binance: { name: "Binance", definition: "Binance exchange updates, BNB Chain ecosystem and Binance Research." },
  coinbase: { name: "Coinbase / Base", definition: "Coinbase business moves, Base Layer2 ecosystem and regulatory litigation." },
  paradigm: { name: "Paradigm", definition: "Cryptography research, open-source tools and investment theses from Paradigm." },
  "a16z-crypto": { name: "a16z crypto", definition: "Industry reports, policy advocacy and portfolio updates from a16z crypto." },
  slowmist: { name: "SlowMist", definition: "Security audits, exploit post-mortems and on-chain AML tracking from SlowMist." },
  sui: { name: "Sui", definition: "Sui network upgrades, Move engineering and Mysten Labs ecosystem news." },
  hyperliquid: { name: "Hyperliquid", definition: "Hyperliquid perpetuals DEX, HyperEVM protocol upgrades and ecosystem growth." },
  eigenlayer: { name: "EigenLayer", definition: "Ethereum restaking, EigenDA and AVS ecosystem developments on EigenLayer." },
  chainlink: { name: "Chainlink", definition: "Chainlink oracles, CCIP cross-chain messaging and institutional RWA partnerships." },
  tether: { name: "Tether / USDT", definition: "Tether reserve attestations, multi-chain issuance, compliance and investments." },
  polymarket: { name: "Polymarket", definition: "Polymarket prediction markets, major market events and regulatory developments." },
  layer2: { name: "Layer2 / Rollup", definition: "Ethereum and Bitcoin scaling: Optimistic Rollups, ZK-Rollups and modular stacks." },
  defi: { name: "DeFi", definition: "DEXs, lending protocols, restaking, RWAs and decentralized stablecoins." },
  "ai-crypto": { name: "AI + Web3 / DePIN", definition: "Decentralized AI compute, on-chain AI agents and physical infrastructure networks." },
  security: { name: "Security & Hacks", definition: "Smart contract exploits, flash loan attacks, fund tracing and white-hat recoveries." },
  policy: { name: "Policy & ETFs", definition: "SEC enforcement, crypto ETF approvals, global taxation and digital asset legislation." },
  zk: { name: "ZK / Zero-Knowledge", definition: "Engineering progress in zero-knowledge scaling, privacy compute and zkVMs." },
  upgrades: { name: "Protocol Upgrades", definition: "Mainnet launches, testnet upgrades, hard forks and tokenomics updates." },
  research: { name: "Research Reports", definition: "In-depth research from crypto funds, cryptographers and protocol teams." },
  tutorials: { name: "Tutorials", definition: "Smart contract best practices, security guides, node setup and on-chain tooling." },
  opinions: { name: "Opinion", definition: "Deep takes from founders, core developers and researchers on crypto cycles and tech." },
};

/** 主题分组（topics.json 的 groups）。 */
export const TOPIC_GROUP_EN: Record<string, { name: string; blurb: string }> = {
  company: { name: "Chains & Institutions", blurb: "Track major L1 foundations, protocols, exchanges and security teams" },
  field: { name: "Sectors", blurb: "Go deep by sector: Layer2, DeFi, AI+DePIN, security, regulation…" },
  genre: { name: "Content Types", blurb: "Browse by kind: protocol upgrades, research, tutorials, opinion…" },
};

/** 日报报头“N 个重大升级”。 */
export const RELEASE_UNIT_EN = { one: "major upgrade", many: "major upgrades" };
