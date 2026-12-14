// Fetch CoinGecko data and write a snapshot the static dashboard renders.
// Key handling: COINGECKO_API_KEY from the environment or a local .env file
// (Analyst plan -> pro host, x-cg-pro-api-key header). Without a key, fall
// back to the public host so the board still runs. The key is never written
// to any output file — leaked keys disqualify the hackathon entry.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

async function loadKey() {
  if (process.env.COINGECKO_API_KEY) return process.env.COINGECKO_API_KEY.trim();
  try {
    const env = await readFile(`${root}/.env`, 'utf8');
    const m = env.match(/^COINGECKO_API_KEY=(.+)$/m);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}

const KEY = await loadKey();
const BASE = KEY ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
const headers = KEY ? { 'x-cg-pro-api-key': KEY } : {};

async function get(path) {
  const res = await fetch(`${BASE}${path}`, { headers });
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
}

// Small concurrency pool so ~90 Analyst calls stay polite (500 RPM cap).
async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

// Solana-relevant narrative categories tracked on the board.
const TRACKED = [
  'solana-ecosystem', 'artificial-intelligence', 'depin', 'real-world-assets-rwa',
  'meme-token', 'gaming', 'decentralized-finance-defi', 'layer-1',
  'liquid-staking-tokens', 'decentralized-exchange', 'payments', 'storage',
];

// ---- Launchpad survival -------------------------------------------------
// Cohort = pump.fun pools created in a 24h window that ended N days ago
// (day 1: created 24-48h ago, day 7: 168-192h, day 30: 720-744h).
// pump.fun launches ~20 pools/minute, so the newest page alone is a
// 1-minute slice; instead we binary-search the window's page count and
// sample 60 pages evenly across it (~1,200 pools per cohort); 20-page samples swung several points between runs, so the sample was enlarged for stability.
// "Alive" = reserve >= $1,000 AND at least one trade in the last 24h.
// Caveat: the sample is drawn from pools CoinGecko still indexes, so
// survival is an upper bound — fully delisted pools are not counted.
const COHORTS = [
  { label: 'Day 1', hourMin: 24, hourMax: 48 },
  { label: 'Day 7', hourMin: 168, hourMax: 192 },
  { label: 'Day 30', hourMin: 720, hourMax: 744 },
];
const SAMPLE_PAGES = 60;

function megafilterUrl(hourMin, hourMax, page) {
  return `/onchain/pools/megafilter?networks=solana&dexes=pump-fun&page=${page}` +
    `&sort=pool_created_at_desc&pool_created_hour_min=${hourMin}&pool_created_hour_max=${hourMax}`;
}

async function cohortRows({ hourMin, hourMax }) {
  const pageHas = async (p) => ((await get(megafilterUrl(hourMin, hourMax, p))).data || []).length > 0;
  // Binary-search the last non-empty page (window is ~1-2k pages).
  let lo = 1, hi = 4000;
  if (!(await pageHas(1))) return { rows: [], totalPages: 0 };
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (await pageHas(mid)) lo = mid; else hi = mid - 1;
  }
  const totalPages = lo;
  const pages = [...new Set(Array.from({ length: SAMPLE_PAGES }, (_, i) =>
    Math.max(1, Math.round(1 + (totalPages - 1) * (i / (SAMPLE_PAGES - 1))))))];
  const batches = await pool(pages, 6, async (p) => (await get(megafilterUrl(hourMin, hourMax, p))).data || []);
  const seen = new Set();
  const rows = batches.flat().filter((r) => !seen.has(r.id) && seen.add(r.id));
  return { rows, totalPages };
}

const median = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);

async function launchpad() {
  if (!KEY) return { status: 'awaiting-analyst-key', cohorts: [] };
  const cohorts = [];
  for (const c of COHORTS) {
    const { rows, totalPages } = await cohortRows(c);
    const reserve = rows.map((r) => parseFloat(r.attributes.reserve_in_usd) || 0);
    const volume = rows.map((r) => parseFloat(r.attributes.volume_usd?.h24) || 0);
    const trades = rows.map((r) =>
      (r.attributes.transactions?.h24?.buys || 0) + (r.attributes.transactions?.h24?.sells || 0));
    const pct = (n) => (rows.length ? (n / rows.length) * 100 : null);
    const created = rows.map((r) => r.attributes.pool_created_at).sort();
    cohorts.push({
      label: c.label,
      windowHoursAgo: [c.hourMin, c.hourMax],
      sampled: rows.length,
      indexedInWindow: totalPages * 20,
      createdSpanUtc: created.length ? [created[0], created[created.length - 1]] : null,
      alivePct: pct(rows.filter((_, i) => reserve[i] >= 1000 && trades[i] > 0).length),
      reserve100Pct: pct(reserve.filter((v) => v >= 100).length),
      traded24hPct: pct(trades.filter((v) => v > 0).length),
      medianReserveUsd: median(reserve),
      medianVolume24hUsd: median(volume),
    });
    console.log(`cohort ${c.label}: sampled ${rows.length} of ~${totalPages * 20} indexed, alive ${cohorts.at(-1).alivePct?.toFixed(1)}%`);
  }
  return {
    status: 'ok',
    dex: 'pump-fun',
    definition: 'Alive = reserve >= $1,000 and >=1 trade in last 24h. Stratified sample of 60 pages ' +
      'across each 24h creation window, from pools CoinGecko still indexes (upper bound).',
    cohorts,
  };
}

// ---- Week-on-week history ------------------------------------------------
// Category market-cap history is not an endpoint, so each narrative gets a
// bellwether: its top coin's market-cap change over 7d/30d (Analyst
// market_chart). Global totals come from /global/market_cap_chart.
async function history(narratives) {
  if (!KEY) return { globalChange7d: null, globalChange30d: null };
  const chart = await get('/global/market_cap_chart?days=30');
  const mc = chart.market_cap_chart.market_cap; // [[ts, usd], ...] daily
  const change = (days) => {
    const now = mc.at(-1)[1], then = mc.at(-1 - days)?.[1];
    return then ? ((now - then) / then) * 100 : null;
  };
  await pool(narratives, 6, async (n) => {
    const STABLE = new Set(['tether', 'usd-coin', 'dai', 'ethena-usde', 'usds', 'first-digital-usd']);
    const bell = n.topCoins.find((id) => !STABLE.has(id));
    if (!bell) return;
    try {
      const c = await get(`/coins/${bell}/market_chart?vs_currency=usd&days=30&interval=daily`);
      const caps = c.market_caps;
      const chg = (days) => {
        const now = caps.at(-1)[1], then = caps.at(-1 - days)?.[1];
        return then ? ((now - then) / then) * 100 : null;
      };
      n.bellwether = bell;
      n.bellwetherChange7d = chg(7);
      n.bellwetherChange30d = chg(30);
    } catch (e) {
      console.error(`bellwether ${bell}: ${e.message}`);
      n.bellwether = bell; n.bellwetherChange7d = null; n.bellwetherChange30d = null;
    }
  });
  return { globalChange7d: change(7), globalChange30d: change(30) };
}

async function main() {
  const [categories, global, solanaCoins] = await Promise.all([
    get('/coins/categories'),
    get('/global'),
    get('/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=25&page=1&price_change_percentage=24h,7d'),
  ]);

  const byId = new Map(categories.map((c) => [c.id, c]));
  // The solana-ecosystem category returns null aggregates; synthesize them
  // from its top-250 coins by market cap (mcap-weighted 24h change).
  const solCat = byId.get('solana-ecosystem');
  if (solCat && solCat.market_cap == null) {
    const coins = await get('/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h');
    const mc = coins.reduce((sum, c) => sum + (c.market_cap || 0), 0);
    solCat.market_cap = mc;
    solCat.market_cap_change_24h = mc
      ? coins.reduce((sum, c) => sum + (c.market_cap || 0) * (c.price_change_percentage_24h_in_currency || 0), 0) / mc
      : null;
    const STABLE = new Set(['tether', 'usd-coin', 'dai', 'ethena-usde', 'usds', 'first-digital-usd']);
    solCat.top_3_coins_id = coins.filter((c) => !STABLE.has(c.id)).slice(0, 3).map((c) => c.id);
    solCat.synthesized = 'top-250 aggregate';
  }
  // Data-quality guard: a category aggregate can jump when CoinGecko
  // reconstitutes it (e.g. RWA printed -42.8% on 2026-12-14 while its top
  // constituents moved ~+0.3%). If the category change diverges from the
  // market-cap-weighted change of its top-3 coins by >15pp and those coins
  // are >=50% of the category, flag it and exclude it from the ranking
  // instead of reporting a reconstitution as rotation.
  for (const c of categories) {
    if (!TRACKED.includes(c.id) || c.market_cap_change_24h == null || !c.top_3_coins_id?.length) continue;
    if (Math.abs(c.market_cap_change_24h) < 15) continue;
    const coins = await get(`/coins/markets?vs_currency=usd&ids=${c.top_3_coins_id.join(',')}` +
      `&price_change_percentage=24h`);
    const mc = coins.reduce((sum, x) => sum + (x.market_cap || 0), 0);
    if (!mc || !c.market_cap || mc / c.market_cap < 0.5) continue;
    const weighted = coins.reduce((sum, x) =>
      sum + (x.market_cap || 0) * (x.price_change_percentage_24h_in_currency || 0), 0) / mc;
    if (Math.abs(c.market_cap_change_24h - weighted) > 15) {
      c.flag = `category aggregate ${c.market_cap_change_24h.toFixed(1)}% vs top-3 weighted ` +
        `${weighted.toFixed(1)}% — likely reconstitution, excluded from ranking`;
      c.market_cap_change_24h = null;
    }
  }
  const tracked = TRACKED.filter((id) => byId.has(id)).map((id) => byId.get(id));
  const trackedTotal = tracked.reduce((s, c) => s + (c.market_cap || 0), 0);
  const globalChange = global.data.market_cap_change_percentage_24h_usd;
  const narratives = tracked
    .map((c) => ({
      id: c.id,
      name: c.name,
      marketCap: c.market_cap ?? null,
      change24h: c.market_cap_change_24h ?? null,
      relStrength: c.market_cap_change_24h == null ? null : c.market_cap_change_24h - globalChange,
      sharePct: c.market_cap && trackedTotal ? (c.market_cap / trackedTotal) * 100 : null,
      volume24h: c.volume_24h ?? null,
      topCoins: c.top_3_coins_id || [],
      flag: c.flag || null,
    }))
    .sort((a, b) => (b.relStrength ?? -Infinity) - (a.relStrength ?? -Infinity));

  const [hist, lp] = [await history(narratives), await launchpad()];

  const snapshot = {
    fetchedAt: new Date().toISOString(),
    source: KEY ? 'CoinGecko Analyst API (pro host)' : 'CoinGecko public API (keyless fallback)',
    global: {
      totalMarketCapUsd: global.data.total_market_cap.usd,
      marketCapChange24h: global.data.market_cap_change_percentage_24h_usd,
      marketCapChange7d: hist.globalChange7d,
      marketCapChange30d: hist.globalChange30d,
      btcDominance: global.data.market_cap_percentage.btc,
      ethDominance: global.data.market_cap_percentage.eth,
    },
    narratives,
    solanaTop: solanaCoins.map((c) => ({
      id: c.id, symbol: c.symbol.toUpperCase(), name: c.name,
      price: c.current_price, marketCap: c.market_cap,
      change24h: c.price_change_percentage_24h_in_currency,
      change7d: c.price_change_percentage_7d_in_currency,
    })),
    launchpad: lp,
  };

  const day = snapshot.fetchedAt.slice(0, 10);
  await mkdir(`${root}/data/history`, { recursive: true });
  await writeFile(`${root}/data/history/${day}.json`, JSON.stringify(snapshot, null, 2));
  await writeFile(`${root}/public/data.json`, JSON.stringify(snapshot, null, 2));
  console.log(`snapshot ${day}: ${narratives.length} narratives, ${snapshot.solanaTop.length} solana coins, ` +
    `launchpad=${lp.status}, source=${snapshot.source}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
