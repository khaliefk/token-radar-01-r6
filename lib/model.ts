// radar-7: the value model behind this token launch radar.
//
// The snapshot holds 758 protocols. 416 record a token (128 of them carry a
// market cap, the priced set the model learns from), 198 record no token and
// pass the house's clean-subject screens (the ranked board: 40 watchlist,
// 20 adjacent above the floor, 138 early below it), and 144 record no token
// but fail a screen (set aside, with the reason kept).
//
// The model prices a pre-token protocol as if its token traded today:
//
//   log value = intercept + 0.51 * ln(TVL)
//             + category offset (empirical-Bayes, capped)
//             + chain-breadth band offset (empirical-Bayes, capped)
//             + Ethereum-first offset (median difference, shrunk)
//             + growth coefficient * clamped 7-day TVL change
//             + age premium * trapezoid(age)              (radar-6 stopped here)
//             + age-size term * trapezoid(age) * (ln TVL - ref)
//             + category age slope * trapezoid(age)       (per category)
//             + age-momentum term * g * trapezoid(age)
//
// radar-7 adds the last three terms to radar-6: the age premium is not flat.
// Among priced protocols it fades for the largest ones, differs by category,
// and is partly undone when TVL is already surging. Every coefficient is fitted by
// median backfitting on the 128 priced protocols, refit inside every
// leave-one-out fold for the honest metrics the dashboard shows.

import { farmSteps, farmOutlay } from './farm.ts';

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

// ------------------------------------------------------------------ screens

const FORBIDDEN_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_MARKER = /\s(V\d+|v\d+|\d+\.0)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Why a no-token protocol is set aside, or null when it is a clean subject. */
export function setAsideReason(p: Protocol): string | null {
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return 'exchange name';
  if (VERSION_MARKER.test(p.name)) return 'version marker';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked name';
  if (p.category !== null && FORBIDDEN_CATEGORIES.has(p.category)) return 'category class';
  return null;
}

export function isCleanSubject(p: Protocol): boolean {
  return setAsideReason(p) === null;
}

// ------------------------------------------------------------------ helpers

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
const mean = (v: number[]): number => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
const median = (v: number[]): number => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const popVar = (v: number[]): number => {
  if (!v.length) return 0;
  const m = mean(v);
  return mean(v.map((x) => (x - m) ** 2));
};
const sampleVar = (v: number[]): number => {
  if (v.length < 2) return 0;
  const m = mean(v);
  return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1);
};
function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
function ranks(v: number[]): number[] {
  const order = v.map((_, i) => i).sort((a, b) => v[a]! - v[b]!);
  const r = new Array<number>(v.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && v[order[j + 1]!] === v[order[i]!]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[order[k]!] = avg;
    i = j + 1;
  }
  return r;
}
function pearson(x: number[], y: number[]): number {
  const mx = mean(x);
  const my = mean(y);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < x.length; i++) {
    num += (x[i]! - mx) * (y[i]! - my);
    dx += (x[i]! - mx) ** 2;
    dy += (y[i]! - my) ** 2;
  }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}
export const spearman = (x: number[], y: number[]): number => pearson(ranks(x), ranks(y));
function kendall(x: number[], y: number[]): number {
  let conc = 0;
  let disc = 0;
  for (let i = 0; i < x.length; i++) {
    for (let j = i + 1; j < x.length; j++) {
      const s = Math.sign(x[i]! - x[j]!) * Math.sign(y[i]! - y[j]!);
      if (s > 0) conc++;
      else if (s < 0) disc++;
    }
  }
  return conc + disc > 0 ? (conc - disc) / (conc + disc) : 0;
}
/** mulberry32: a tiny seeded PRNG so the bootstrap is byte-stable. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ features

const TVL_REF = 32_600_000;
const LOG_REF = Math.log(TVL_REF);

export interface Features {
  lnT: number;
  g: number;
  gMissing: boolean;
  w: number;
  ageDays: number | null;
  band: number;
  ethFirst: number;
  category: string;
}

function ageDaysOf(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const a = Date.parse(`${p.listed_at}T00:00:00Z`);
  const b = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

function trapezoid(age: number | null, win: [number, number, number, number]): number {
  if (age === null) return 0;
  const x = Math.log(age + 30);
  const [a0, a1, b1, b0] = win.map((d) => Math.log(d + 30)) as [number, number, number, number];
  if (x <= a0 || x >= b0) return 0;
  if (x < a1) return (x - a0) / (a1 - a0);
  if (x <= b1) return 1;
  return (b0 - x) / (b0 - b1);
}

function chainBand(n: number): number {
  return n <= 1 ? 0 : n === 2 ? 1 : n <= 5 ? 2 : n <= 15 ? 3 : 4;
}
export const BAND_LABELS = ['1 chain', '2 chains', '3-5 chains', '6-15 chains', '16+ chains'];

interface ModelConfig {
  name: string;
  alpha: number;
  passes: number;
  catCap: number;
  catWins: number;
  catShrink: 'resid' | 'within';
  tauFloor: number;
  bandCap: number;
  ethCap: number;
  ethK: number;
  gLo: number;
  gHi: number;
  gShrink: number;
  gCap: number;
  ageWin: [number, number, number, number];
  ageCap: number;
  ageK: number;
  ageSize: boolean;
  ageMomentum: boolean;
  catAge: boolean;
  interShrink: number;
  interCap: number;
}

/** radar-6, the previous entry, kept as the measured comparator. */
const RADAR6: ModelConfig = {
  name: 'radar-6', alpha: 0.51, passes: 6, catCap: 0.2, catWins: 1.7, catShrink: 'resid',
  tauFloor: 0.02, bandCap: 0.12, ethCap: 0.32, ethK: 5, gLo: -60, gHi: 120, gShrink: 0.7,
  gCap: 0.55, ageWin: [120, 180, 365, 540], ageCap: 0.65, ageK: 2,
  ageSize: false, ageMomentum: false, catAge: false, interShrink: 1, interCap: 0.7,
};

/** radar-7, this entry. */
const RADAR7: ModelConfig = {
  name: 'radar-7', alpha: 0.51, passes: 10, catCap: 0.2, catWins: 1.7, catShrink: 'within',
  tauFloor: 0.02, bandCap: 0.12, ethCap: 0.32, ethK: 5, gLo: -60, gHi: 120, gShrink: 0.7,
  gCap: 0.4, ageWin: [90, 180, 300, 480], ageCap: 1.0, ageK: 0,
  ageSize: true, ageMomentum: true, catAge: true, interShrink: 1, interCap: 0.9,
};

export interface Fitted {
  cfg: ModelConfig;
  intercept: number;
  catOff: Map<string, number>;
  catN: Map<string, number>;
  bandOff: number[];
  ethCoef: number;
  ethMean: number;
  ethN: number;
  gCoef: number;
  ageCoef: number;
  ageSizeCoef: number;
  ageMomCoef: number;
  catAge: Map<string, number>;
  tau2: number;
  catAtCap: number;
}

function featuresOf(p: Protocol, asOf: string, cfg: ModelConfig): Features {
  const age = ageDaysOf(p, asOf);
  return {
    lnT: Math.log(p.tvl_usd),
    g: p.change_7d === null ? 0 : clamp(p.change_7d, cfg.gLo, cfg.gHi) / 100,
    gMissing: p.change_7d === null,
    w: trapezoid(age, cfg.ageWin),
    ageDays: age,
    band: chainBand(p.chains.length),
    ethFirst: p.chains[0] === 'Ethereum' ? 1 : 0,
    category: p.category ?? '(none)',
  };
}

/** Empirical-Bayes group offsets from winsorized partial residuals. */
function groupOffsets(
  resid: number[], gid: number[], nGroups: number, cap: number, wins: number,
  shrinkMode: 'resid' | 'within', tauFloor: number,
): { off: number[]; tau2: number } {
  const r = resid.map((x) => clamp(x, -wins, wins));
  const sums = new Array<number>(nGroups).fill(0);
  const cnt = new Array<number>(nGroups).fill(0);
  for (let i = 0; i < r.length; i++) {
    sums[gid[i]!]! += r[i]!;
    cnt[gid[i]!]! += 1;
  }
  const means = sums.map((s, i) => (cnt[i]! > 0 ? s / cnt[i]! : 0));
  let num = 0;
  let den = 0;
  for (let i = 0; i < r.length; i++) num += (r[i]! - means[gid[i]!]!) ** 2;
  for (let gIdx = 0; gIdx < nGroups; gIdx++) den += Math.max(0, cnt[gIdx]! - 1);
  const s2w = den > 0 ? num / den : 1;
  const present = cnt.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0);
  const varMeans = sampleVar(present.map((i) => means[i]!));
  const tau2 = Math.max(tauFloor, varMeans - s2w * mean(present.map((i) => 1 / cnt[i]!)));
  const s2r = popVar(r);
  const off = means.map((m, i) => {
    if (cnt[i]! === 0) return 0;
    const shrink = tau2 / (tau2 + (shrinkMode === 'resid' ? s2r : s2w) / cnt[i]!);
    return clamp(m * shrink, -cap, cap);
  });
  return { off, tau2 };
}

function scalarCoef(resid: number[], x: number[], shrink: number, cap: number): number {
  const mx = mean(x);
  const mr = mean(resid);
  let den = 0;
  let num = 0;
  for (let i = 0; i < x.length; i++) {
    den += (x[i]! - mx) ** 2;
    num += (x[i]! - mx) * (resid[i]! - mr);
  }
  if (den === 0) return 0;
  return clamp((num / den) * shrink, -cap, cap);
}

function binaryCoef(resid: number[], x: number[], k: number, cap: number, wins: number): number {
  const r = resid.map((v) => clamp(v, -wins, wins));
  const a = r.filter((_, i) => x[i]! > 0.5);
  const b = r.filter((_, i) => x[i]! <= 0.5);
  if (!a.length || !b.length) return 0;
  const diff = median(a) - median(b);
  return clamp(diff * (a.length / (a.length + k)), -cap, cap);
}

interface TrainRow { f: Features; y: number }

function fitModel(rows: TrainRow[], cfg: ModelConfig): Fitted {
  const cats = [...new Set(rows.map((r) => r.f.category))].sort();
  const catIndex = new Map(cats.map((c, i) => [c, i]));
  const gid = rows.map((r) => catIndex.get(r.f.category)!);
  const ethMean = mean(rows.map((r) => r.f.ethFirst));
  const fit: Fitted = {
    cfg,
    intercept: median(rows.map((r) => r.y - cfg.alpha * r.f.lnT)),
    catOff: new Map(cats.map((c) => [c, 0])),
    catN: new Map(cats.map((c) => [c, rows.filter((r) => r.f.category === c).length])),
    bandOff: [0, 0, 0, 0, 0],
    ethCoef: 0, ethMean, ethN: rows.filter((r) => r.f.ethFirst > 0.5).length,
    gCoef: 0, ageCoef: 0, ageSizeCoef: 0, ageMomCoef: 0,
    catAge: new Map(cats.map((c) => [c, 0])),
    tau2: 0, catAtCap: 0,
  };
  const predictRow = (f: Features): number => predictWith(fit, f);
  const partial = (drop: (f: Features) => number): number[] =>
    rows.map((r) => r.y - (predictRow(r.f) - drop(r.f)));

  for (let pass = 0; pass < cfg.passes; pass++) {
    fit.intercept += median(rows.map((r) => r.y - predictRow(r.f)));
    // category offsets
    {
      const resid = partial((f) => fit.catOff.get(f.category) ?? 0);
      const { off, tau2 } = groupOffsets(resid, gid, cats.length, cfg.catCap, cfg.catWins, cfg.catShrink, cfg.tauFloor);
      cats.forEach((c, i) => fit.catOff.set(c, off[i]!));
      fit.tau2 = tau2;
      fit.catAtCap = off.filter((o) => Math.abs(o) >= cfg.catCap - 1e-12).length;
    }
    // chain-breadth band offsets
    {
      const resid = partial((f) => fit.bandOff[f.band]!);
      const { off } = groupOffsets(resid, rows.map((r) => r.f.band), 5, cfg.bandCap, cfg.catWins, 'within', cfg.tauFloor);
      fit.bandOff = off;
    }
    // Ethereum-first
    {
      const resid = partial((f) => fit.ethCoef * (f.ethFirst - ethMean));
      fit.ethCoef = binaryCoef(resid, rows.map((r) => r.f.ethFirst), cfg.ethK, cfg.ethCap, cfg.catWins);
    }
    // growth
    {
      const resid = partial((f) => fit.gCoef * f.g);
      fit.gCoef = scalarCoef(resid, rows.map((r) => r.f.g), cfg.gShrink, cfg.gCap);
    }
    // age premium: median partial residual inside the full window
    {
      const resid = partial((f) => fit.ageCoef * f.w);
      const inside = resid.filter((_, i) => rows[i]!.f.w >= 0.999);
      if (inside.length) {
        fit.ageCoef = clamp(median(inside) * (inside.length / (inside.length + cfg.ageK)), -cfg.ageCap, cfg.ageCap);
      }
    }
    if (cfg.ageSize) {
      const resid = partial((f) => fit.ageSizeCoef * f.w * (f.lnT - LOG_REF));
      fit.ageSizeCoef = scalarCoef(resid, rows.map((r) => r.f.w * (r.f.lnT - LOG_REF)), cfg.interShrink, cfg.interCap);
    }
    if (cfg.ageMomentum) {
      const resid = partial((f) => fit.ageMomCoef * f.g * f.w);
      fit.ageMomCoef = scalarCoef(resid, rows.map((r) => r.f.g * r.f.w), cfg.interShrink, cfg.interCap);
    }
    if (cfg.catAge) {
      const resid = partial((f) => (fit.catAge.get(f.category) ?? 0) * f.w);
      for (const c of cats) {
        const sel = rows.map((r, i) => (r.f.category === c ? i : -1)).filter((i) => i >= 0);
        if (sel.length >= 4) {
          fit.catAge.set(c, scalarCoef(sel.map((i) => resid[i]!), sel.map((i) => rows[i]!.f.w), cfg.interShrink, cfg.interCap));
        } else {
          fit.catAge.set(c, 0);
        }
      }
    }
  }
  return fit;
}

export interface Components {
  scale: number; category: number; band: number; eth: number; growth: number; age: number;
}

export function componentsOf(fit: Fitted, f: Features): Components {
  return {
    scale: fit.intercept + fit.cfg.alpha * f.lnT,
    category: fit.catOff.get(f.category) ?? 0,
    band: fit.bandOff[f.band]!,
    eth: fit.ethCoef * (f.ethFirst - fit.ethMean),
    growth: fit.gCoef * f.g,
    age: fit.ageCoef * f.w + fit.ageSizeCoef * f.w * (f.lnT - LOG_REF)
      + (fit.catAge.get(f.category) ?? 0) * f.w + fit.ageMomCoef * f.g * f.w,
  };
}

function predictWith(fit: Fitted, f: Features): number {
  const c = componentsOf(fit, f);
  return c.scale + c.category + c.band + c.eth + c.growth + c.age;
}

// ------------------------------------------------------------------ metrics

export interface Metrics {
  spearman: number; kendall: number; medianApe: number; meanAbsLog: number;
  coverage: number; medianWidth: number;
}

function bandQuantiles(trainResid: number[], trainCats: string[]): { lo: number; hi: number; perCat: Map<string, { lo: number; hi: number; n: number }> } {
  const sorted = [...trainResid].sort((a, b) => a - b);
  const lo = quantile(sorted, 0.08);
  const hi = quantile(sorted, 0.92);
  const perCat = new Map<string, { lo: number; hi: number; n: number }>();
  const byCat = new Map<string, number[]>();
  trainResid.forEach((r, i) => {
    const c = trainCats[i]!;
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(r);
  });
  for (const [c, v] of byCat) {
    const s = [...v].sort((a, b) => a - b);
    const w = v.length / (v.length + 6);
    perCat.set(c, {
      lo: w * quantile(s, 0.08) + (1 - w) * lo,
      hi: w * quantile(s, 0.92) + (1 - w) * hi,
      n: v.length,
    });
  }
  return { lo, hi, perCat };
}

function looRun(rows: TrainRow[], cfg: ModelConfig): { preds: number[]; metrics: Metrics } {
  const n = rows.length;
  const preds = new Array<number>(n).fill(0);
  let covered = 0;
  const widths: number[] = [];
  for (let k = 0; k < n; k++) {
    const train = rows.filter((_, i) => i !== k);
    const fit = fitModel(train, cfg);
    preds[k] = predictWith(fit, rows[k]!.f);
    const trainResid = train.map((r) => r.y - predictWith(fit, r.f));
    const bq = bandQuantiles(trainResid, train.map((r) => r.f.category));
    const cat = bq.perCat.get(rows[k]!.f.category);
    const lo = cat ? cat.lo : bq.lo;
    const hi = cat ? cat.hi : bq.hi;
    if (rows[k]!.y >= preds[k]! + lo && rows[k]!.y <= preds[k]! + hi) covered++;
    widths.push(Math.exp(hi - lo));
  }
  const y = rows.map((r) => r.y);
  return {
    preds,
    metrics: {
      spearman: spearman(preds, y),
      kendall: kendall(preds, y),
      medianApe: median(preds.map((p, i) => Math.abs(Math.exp(p) - Math.exp(y[i]!)) / Math.exp(y[i]!))),
      meanAbsLog: mean(preds.map((p, i) => Math.abs(p - y[i]!))),
      coverage: covered / n,
      medianWidth: median(widths),
    },
  };
}

function pairedBootstrap(a: number[], b: number[], y: number[], iters = 2000, seed = 20261208): { pWin: number; medianDiff: number; lo90: number; hi90: number } {
  const rand = rng(seed);
  const n = y.length;
  const diffs: number[] = [];
  let wins = 0;
  for (let t = 0; t < iters; t++) {
    const idx = Array.from({ length: n }, () => Math.floor(rand() * n));
    const ys = idx.map((i) => y[i]!);
    const d = spearman(idx.map((i) => a[i]!), ys) - spearman(idx.map((i) => b[i]!), ys);
    diffs.push(d);
    if (d > 0) wins++;
  }
  diffs.sort((x, z) => x - z);
  return {
    pWin: wins / iters,
    medianDiff: median(diffs),
    lo90: quantile(diffs, 0.05),
    hi90: quantile(diffs, 0.95),
  };
}

// ------------------------------------------------------------------ board

export interface BoardRow {
  slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[];
  tier: string; category: string | null; tvl_usd: number; band_low_usd: number; band_high_usd: number;
}

export interface Radar {
  board: BoardRow[];
  data: Record<string, unknown>;
  earlySize: number; liveSize: number;
  summary: string;
}

export function buildRadar(snapshot: Snapshot): Radar {
  const asOf = snapshot.as_of;
  const watch = new Set(snapshot.watchlist);
  const priced = snapshot.protocols.filter((p) => (p.mcap_usd ?? 0) > 0);
  const rankedP = snapshot.protocols.filter((p) => !recordsToken(p) && isCleanSubject(p));
  const liveP = snapshot.protocols.filter((p) => recordsToken(p));
  const asideP = snapshot.protocols.filter((p) => !recordsToken(p) && !isCleanSubject(p));

  const tierOf = (p: Protocol): 'watchlist' | 'adjacent' | 'early' =>
    watch.has(p.slug) ? 'watchlist' : p.tvl_usd >= snapshot.floor_usd ? 'adjacent' : 'early';

  const rows7: TrainRow[] = priced.map((p) => ({ f: featuresOf(p, asOf, RADAR7), y: Math.log(p.mcap_usd!) }));
  const rows6: TrainRow[] = priced.map((p) => ({ f: featuresOf(p, asOf, RADAR6), y: Math.log(p.mcap_usd!) }));
  const fit7 = fitModel(rows7, RADAR7);
  const loo7 = looRun(rows7, RADAR7);
  const loo6 = looRun(rows6, RADAR6);
  const yAll = rows7.map((r) => r.y);
  const boot = pairedBootstrap(loo7.preds, loo6.preds, yAll);
  const tvlOnly = spearman(rows7.map((r) => r.f.lnT), yAll);

  const trainResid = rows7.map((r) => r.y - predictWith(fit7, r.f));
  const bq = bandQuantiles(trainResid, rows7.map((r) => r.f.category));

  const scored = rankedP.map((p) => {
    const f = featuresOf(p, asOf, RADAR7);
    const pred = predictWith(fit7, f);
    const comp = componentsOf(fit7, f);
    const cat = bq.perCat.get(f.category);
    const lo = cat ? cat.lo : bq.lo;
    const hi = cat ? cat.hi : bq.hi;
    const value = Math.max(1, Math.round(Math.exp(pred)));
    const steps = farmSteps({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, tier: tierOf(p) });
    return { p, f, pred, comp, value, lo, hi, steps, tier: tierOf(p) };
  });
  scored.sort((a, b) => b.value - a.value || (a.p.slug < b.p.slug ? -1 : 1));

  const board: BoardRow[] = scored.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.value,
    farm_steps: s.steps,
    tier: s.tier,
    category: s.p.category,
    tvl_usd: s.p.tvl_usd,
    band_low_usd: Math.max(1, Math.round(Math.exp(s.pred + Math.min(s.lo, -0.01)))),
    band_high_usd: Math.round(Math.exp(s.pred + Math.max(s.hi, 0.01))),
  }));

  const r4 = (x: number): number => Math.round(x * 10000) / 10000;
  const data: Record<string, unknown> = {
    asOf,
    floorUsd: snapshot.floor_usd,
    modelName: 'radar-7',
    accounting: {
      total: snapshot.protocols.length,
      ranked: rankedP.length,
      watchlist: rankedP.filter((p) => tierOf(p) === 'watchlist').length,
      adjacent: rankedP.filter((p) => tierOf(p) === 'adjacent').length,
      early: rankedP.filter((p) => tierOf(p) === 'early').length,
      live: liveP.length,
      priced: priced.length,
      setAside: asideP.length,
    },
    metrics: {
      r7: { spearman: r4(loo7.metrics.spearman), kendall: r4(loo7.metrics.kendall), medianApe: r4(loo7.metrics.medianApe), meanAbsLog: r4(loo7.metrics.meanAbsLog), coverage: r4(loo7.metrics.coverage), medianWidth: r4(loo7.metrics.medianWidth) },
      r6: { spearman: r4(loo6.metrics.spearman), kendall: r4(loo6.metrics.kendall), medianApe: r4(loo6.metrics.medianApe), meanAbsLog: r4(loo6.metrics.meanAbsLog), coverage: r4(loo6.metrics.coverage), medianWidth: r4(loo6.metrics.medianWidth) },
      tvlOnly: r4(tvlOnly),
      boot: { pWin: r4(boot.pWin), medianDiff: r4(boot.medianDiff), lo90: r4(boot.lo90), hi90: r4(boot.hi90) },
    },
    params: {
      alpha: RADAR7.alpha,
      intercept: r4(fit7.intercept),
      baseMultiple: r4(Math.exp(fit7.intercept + RADAR7.alpha * LOG_REF) / TVL_REF),
      ethCoef: r4(fit7.ethCoef), ethMean: r4(fit7.ethMean), ethN: fit7.ethN,
      gCoef: r4(fit7.gCoef), ageCoef: r4(fit7.ageCoef), ageSizeCoef: r4(fit7.ageSizeCoef), ageMomCoef: r4(fit7.ageMomCoef),
      tau2: r4(fit7.tau2), catAtCap: fit7.catAtCap, catCount: fit7.catOff.size,
      bandOff: fit7.bandOff.map(r4), bandLabels: BAND_LABELS,
      ageWin: RADAR7.ageWin, gLo: RADAR7.gLo, gHi: RADAR7.gHi, catCap: RADAR7.catCap,
      fullWindowN: rows7.filter((r) => r.f.w >= 0.999).length,
    },
    catOffsets: [...fit7.catOff.entries()].map(([c, o]) => ({ category: c, offset: r4(o), n: fit7.catN.get(c) ?? 0, ageSlope: r4(fit7.catAge.get(c) ?? 0) })).sort((a, b) => b.offset - a.offset),
    rows: scored.map((s, i) => ({
      rank: i + 1, slug: s.p.slug, name: s.p.name, tier: s.tier, category: s.p.category,
      chains: s.p.chains, tvl: s.p.tvl_usd, change7d: s.p.change_7d, listedAt: s.p.listed_at,
      ageDays: s.f.ageDays, value: s.value,
      bandLow: Math.max(1, Math.round(Math.exp(s.pred + Math.min(s.lo, -0.01)))),
      bandHigh: Math.round(Math.exp(s.pred + Math.max(s.hi, 0.01))),
      comp: { scale: r4(s.comp.scale), category: r4(s.comp.category), band: r4(s.comp.band), eth: r4(s.comp.eth), growth: r4(s.comp.growth), age: r4(s.comp.age) },
      w: r4(s.f.w), ethFirst: s.f.ethFirst, g: r4(s.f.g),
      outlay: farmOutlay(s.steps), steps: s.steps,
    })),
    live: liveP.map((p) => ({
      slug: p.slug, name: p.name, category: p.category, tvl: p.tvl_usd, mcap: p.mcap_usd,
      priced: (p.mcap_usd ?? 0) > 0,
    })).sort((a, b) => b.tvl - a.tvl),
    setAside: asideP.map((p) => ({
      slug: p.slug, name: p.name, category: p.category, tvl: p.tvl_usd, reason: setAsideReason(p),
    })).sort((a, b) => b.tvl - a.tvl),
    pricedSet: priced.map((p) => ({
      slug: p.slug, category: p.category ?? '(none)', chains: p.chains, tvl: p.tvl_usd,
      change7d: p.change_7d, listedAt: p.listed_at, mcap: p.mcap_usd,
    })),
  };

  return {
    board,
    data,
    earlySize: rankedP.filter((p) => tierOf(p) === 'early').length,
    liveSize: liveP.length,
    summary: `radar-7 LOO Spearman ${loo7.metrics.spearman.toFixed(4)} vs radar-6 ${loo6.metrics.spearman.toFixed(4)}; paired bootstrap P(r7>r6) ${(boot.pWin * 100).toFixed(1)}%`,
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of board) {
    if (!slugs.has(row.slug)) return `invented slug ${row.slug}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (!row.name) return `empty name at ${row.slug}`;
    if (!(row.implied_value_usd > 0)) return `non-positive value at ${row.slug}`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm steps count at ${row.slug}`;
    for (const s of row.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `farm step length ${t.length} at ${row.slug}`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `rank gap at ${i + 1}`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `values rise at rank ${i + 1}`;
  }
  return null;
}

export function dataScript(data: Record<string, unknown>): string {
  return `window.RADAR = ${JSON.stringify(data).replace(/</g, '\\u003c')};\n`;
}
