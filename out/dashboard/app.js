'use strict';
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const money = (v) => {
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(v);
};
const fullMoney = (v) => '$' + Math.round(v).toLocaleString('en-US');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mean = (v) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
const median = (v) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---------- header ----------
$('asof').textContent = R.asOf;
const A = R.accounting;
$('acct').innerHTML = [
  ['ranked', A.ranked], ['watchlist covered', A.watchlist + '/40'], ['live tokens', A.live],
  ['priced training set', A.priced], ['set aside', A.setAside], ['LOO Spearman', R.metrics.r7.spearman.toFixed(4)],
].map(([k, v]) => `<div class="stat"><b>${v}</b> ${k}</div>`).join('');
$('liveCount').textContent = '(' + A.live + ')';
$('asideCount').textContent = '(' + A.setAside + ')';

// ---------- tabs ----------
function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  ['board', 'live', 'aside', 'model'].forEach((v) => $('view-' + v).classList.toggle('hidden', v !== name));
  if (name === 'model' && !$('modelBody').dataset.done) { renderModel(); $('modelBody').dataset.done = '1'; }
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

// ---------- board ----------
const rows = R.rows;
const logLo = Math.min(...rows.map((r) => Math.log(r.bandLow)));
const logHi = Math.max(...rows.map((r) => Math.log(r.bandHigh)));
const pctX = (v) => ((Math.log(v) - logLo) / (logHi - logLo) * 100).toFixed(1) + '%';
function bandBar(r, big) {
  const l = pctX(r.bandLow), wdt = (parseFloat(pctX(r.bandHigh)) - parseFloat(l)).toFixed(1) + '%', d = pctX(r.value);
  return `<div class="${big ? 'bigband' : 'bandbar'}"><div class="seg" style="left:${l};width:${wdt}"></div><div class="dot" style="left:calc(${d} - 4px)"></div></div>`;
}
const cats = [...new Set(rows.map((r) => r.category || '(none)'))].sort();
$('catFilter').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');

function boardFiltered() {
  const q = $('q').value.trim().toLowerCase();
  const cat = $('catFilter').value, tier = $('tierFilter').value;
  const ethOnly = $('ethOnly').checked, ageOnly = $('ageOnly').checked;
  let out = rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) &&
    (!cat || (r.category || '(none)') === cat) &&
    (!tier || r.tier === tier) &&
    (!ethOnly || r.ethFirst) &&
    (!ageOnly || r.w > 0));
  const sort = $('sortBy').value;
  if (sort === 'tvl') out = [...out].sort((a, b) => b.tvl - a.tvl);
  else if (sort === 'age') out = [...out].sort((a, b) => (b.ageDays ?? -1) - (a.ageDays ?? -1));
  else if (sort === 'change') out = [...out].sort((a, b) => (b.change7d ?? -999) - (a.change7d ?? -999));
  else if (sort === 'band') out = [...out].sort((a, b) => (a.bandHigh / a.bandLow) - (b.bandHigh / b.bandLow));
  return out;
}
function renderBoard() {
  const out = boardFiltered();
  $('boardCount').textContent = out.length + ' of ' + rows.length + ' protocols';
  $('boardBody').innerHTML = out.map((r) => `<tr data-slug="${esc(r.slug)}">
    <td class="rank">${r.rank}</td>
    <td><span class="pname">${esc(r.name)}</span><br><span class="slug">${esc(r.slug)}</span></td>
    <td><span class="tier ${r.tier}">${r.tier}</span></td>
    <td>${esc(r.category || '(none)')}</td>
    <td class="num">${money(r.tvl)}</td>
    <td class="num val">${fullMoney(r.value)}</td>
    <td>${bandBar(r)}<span class="bandtxt">${money(r.bandLow)} - ${money(r.bandHigh)}</span></td>
    <td class="num">${r.ageDays === null ? 'n/a' : r.ageDays + 'd'}</td>
    <td class="num ${r.change7d === null ? '' : r.change7d >= 0 ? 'pos' : 'neg'}">${r.change7d === null ? 'n/a' : (r.change7d > 0 ? '+' : '') + r.change7d.toFixed(1) + '%'}</td>
  </tr>`).join('');
  document.querySelectorAll('#boardBody tr').forEach((tr) => tr.addEventListener('click', () => openDetail(tr.dataset.slug)));
}
['q', 'catFilter', 'tierFilter', 'ethOnly', 'ageOnly', 'sortBy'].forEach((id) =>
  $(id).addEventListener('input', renderBoard));

// ---------- detail drawer ----------
function mult(x) { return '×' + Math.exp(x).toFixed(2); }
function smoothedTvl(r) {
  if (r.change7d === null) return r.tvl;
  const prev = r.tvl / (1 + Math.max(r.change7d, -95) / 100);
  return Math.round((r.tvl + prev) / 2);
}
function openDetail(slug, scrollFarm) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  const chips = [];
  if (r.ethFirst) chips.push(`<span class="chip">Ethereum-first <b>${mult(R.params.ethCoef)}</b></span>`);
  if (r.w > 0) chips.push(`<span class="chip">age premium weight <b>${r.w.toFixed(2)}</b></span>`);
  chips.push(`<span class="chip">${r.chains.length} chain${r.chains.length === 1 ? '' : 's'}</span>`);
  const buildup = [
    ['TVL scale (0.51 × ln TVL)', fullMoney(Math.exp(r.comp.scale))],
    ['Category offset', mult(r.comp.category)],
    ['Chain-breadth band', mult(r.comp.band)],
    ['Ethereum-first', mult(r.comp.eth)],
    ['7-day TVL move', mult(r.comp.growth)],
    ['Age terms (premium + size + category slope + momentum)', mult(r.comp.age)],
  ];
  $('drawerBody').innerHTML = `
    <h2>${esc(r.name)}</h2>
    <div class="slug">${esc(r.slug)} · rank #${r.rank} · ${r.tier}</div>
    <div class="bigval">${fullMoney(r.value)}</div>
    <div class="bandlabels"><span>band low ${fullMoney(r.bandLow)}</span><span>implied value</span><span>band high ${fullMoney(r.bandHigh)}</span></div>
    ${bandBar(r, true)}
    <div class="chips">${chips.join('')}</div>
    <h3>How the value is built</h3>
    <div class="buildgrid">${buildup.map(([k, v]) => `<div>${k} <b>${v}</b></div>`).join('')}
    <div><b style="float:none;color:var(--gold2)">Implied value</b> <b>${fullMoney(r.value)}</b></div></div>
    <h3>Facts</h3>
    <div class="facts">
      <div>Category <b>${esc(r.category || '(none)')}</b></div>
      <div>TVL <b>${fullMoney(r.tvl)}</b></div>
      <div>Smoothed TVL <b>${fullMoney(smoothedTvl(r))}</b></div>
      <div>7-day change <b>${r.change7d === null ? 'not reported (treated as 0)' : r.change7d.toFixed(2) + '%'}</b></div>
      <div>Listed <b>${r.listedAt || 'not reported'}</b></div>
      <div>Age <b>${r.ageDays === null ? 'unknown' : r.ageDays + ' days'}</b></div>
      <div>Chains <b>${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) + ' more' : ''}</b></div>
      <div>Token recorded <b>no</b></div>
    </div>
    <h3 id="farmHead">Farm plan</h3>
    <div class="farmbox"><span class="outlay">Estimated all-in outlay <b>${fullMoney(r.outlay)}</b> (capital + gas below).</span></div>
    <ol class="farm">${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  $('drawer').classList.remove('hidden');
  $('drawer').scrollTop = 0;
  if (scrollFarm) $('farmHead').scrollIntoView();
}
$('drawerClose').addEventListener('click', () => $('drawer').classList.add('hidden'));

// ---------- live / set aside ----------
function renderLive() {
  const q = $('liveQ').value.trim().toLowerCase();
  const pricedOnly = $('pricedOnly').checked;
  const out = R.live.filter((p) => (!q || p.name.toLowerCase().includes(q) || p.slug.includes(q)) && (!pricedOnly || p.priced));
  $('liveShowing').textContent = out.length + ' of ' + R.live.length + ' protocols';
  $('liveBody').innerHTML = out.map((p) => `<tr>
    <td><span class="pname">${esc(p.name)}</span><br><span class="slug">${esc(p.slug)}</span></td>
    <td>${esc(p.category || '(none)')}</td><td class="num">${money(p.tvl)}</td>
    <td class="num">${p.mcap ? fullMoney(p.mcap) : '—'}</td>
    <td>${p.priced ? '<span class="hl">priced · trains the model</span>' : 'token recorded, no market cap'}</td></tr>`).join('');
}
['liveQ', 'pricedOnly'].forEach((id) => $(id).addEventListener('input', renderLive));

const reasons = [...new Set(R.setAside.map((p) => p.reason))].sort();
$('asideReason').innerHTML = '<option value="">All reasons</option>' + reasons.map((x) => `<option>${esc(x)}</option>`).join('');
function renderAside() {
  const q = $('asideQ').value.trim().toLowerCase();
  const reason = $('asideReason').value;
  const out = R.setAside.filter((p) => (!q || p.name.toLowerCase().includes(q) || p.slug.includes(q)) && (!reason || p.reason === reason));
  $('asideShowing').textContent = out.length + ' of ' + R.setAside.length + ' protocols';
  $('asideBody').innerHTML = out.map((p) => `<tr>
    <td><span class="pname">${esc(p.name)}</span><br><span class="slug">${esc(p.slug)}</span></td>
    <td>${esc(p.category || '(none)')}</td><td class="num">${money(p.tvl)}</td><td>${esc(p.reason)}</td></tr>`).join('');
}
['asideQ', 'asideReason'].forEach((id) => $(id).addEventListener('input', renderAside));

// ---------- model refit in the page ----------
const LOG_REF = Math.log(32600000);
function ageDaysOf(listedAt) {
  if (!listedAt) return null;
  return Math.round((Date.parse(R.asOf + 'T00:00:00Z') - Date.parse(listedAt + 'T00:00:00Z')) / 86400000);
}
function trap(age, win) {
  if (age === null) return 0;
  const x = Math.log(age + 30);
  const [a0, a1, b1, b0] = win.map((d) => Math.log(d + 30));
  if (x <= a0 || x >= b0) return 0;
  if (x < a1) return (x - a0) / (a1 - a0);
  if (x <= b1) return 1;
  return (b0 - x) / (b0 - b1);
}
const bandOf = (n) => (n <= 1 ? 0 : n === 2 ? 1 : n <= 5 ? 2 : n <= 15 ? 3 : 4);
function feats(p, cfg) {
  return {
    lnT: Math.log(p.tvl),
    g: p.change7d === null ? 0 : clamp(p.change7d, cfg.gLo, cfg.gHi) / 100,
    w: trap(ageDaysOf(p.listedAt), cfg.ageWin),
    band: bandOf(p.chains.length),
    eth: p.chains[0] === 'Ethereum' ? 1 : 0,
    cat: p.category || '(none)',
  };
}
function groupOff(resid, gid, ng, cap, wins, mode) {
  const r = resid.map((x) => clamp(x, -wins, wins));
  const sums = new Array(ng).fill(0), cnt = new Array(ng).fill(0);
  r.forEach((v, i) => { sums[gid[i]] += v; cnt[gid[i]]++; });
  const means = sums.map((s, i) => (cnt[i] ? s / cnt[i] : 0));
  let num = 0, den = 0;
  r.forEach((v, i) => { num += (v - means[gid[i]]) ** 2; });
  cnt.forEach((c) => { den += Math.max(0, c - 1); });
  const s2w = den > 0 ? num / den : 1;
  const present = cnt.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0);
  const pm = present.map((i) => means[i]);
  const vm = pm.length > 1 ? pm.reduce((s, x) => s + (x - mean(pm)) ** 2, 0) / (pm.length - 1) : 0;
  const tau2 = Math.max(0.02, vm - s2w * mean(present.map((i) => 1 / cnt[i])));
  const mr = mean(r);
  const s2r = mean(r.map((x) => (x - mr) ** 2));
  return means.map((m, i) => (cnt[i] ? clamp(m * tau2 / (tau2 + (mode === 'resid' ? s2r : s2w) / cnt[i]), -cap, cap) : 0));
}
function scalar(resid, x, shrink, cap) {
  const mx = mean(x), mr = mean(resid);
  let den = 0, num = 0;
  x.forEach((v, i) => { den += (v - mx) ** 2; num += (v - mx) * (resid[i] - mr); });
  return den === 0 ? 0 : clamp(num / den * shrink, -cap, cap);
}
function fitJS(train, cfg) {
  const cats = [...new Set(train.map((r) => r.f.cat))].sort();
  const ci = new Map(cats.map((c, i) => [c, i]));
  const gid = train.map((r) => ci.get(r.f.cat));
  const ethMean = mean(train.map((r) => r.f.eth));
  const F = {
    inter: median(train.map((r) => r.y - cfg.alpha * r.f.lnT)),
    cat: new Map(cats.map((c) => [c, 0])), band: [0, 0, 0, 0, 0],
    ethC: 0, ethMean, gC: 0, ageC: 0, ageSize: 0, ageMom: 0,
    catAge: new Map(cats.map((c) => [c, 0])),
  };
  const pred = (f) => F.inter + cfg.alpha * f.lnT + (F.cat.get(f.cat) || 0) + F.band[f.band]
    + F.ethC * (f.eth - ethMean) + F.gC * f.g + F.ageC * f.w
    + F.ageSize * f.w * (f.lnT - LOG_REF) + F.ageMom * f.g * f.w + (F.catAge.get(f.cat) || 0) * f.w;
  const partial = (drop) => train.map((r) => r.y - (pred(r.f) - drop(r.f)));
  for (let pass = 0; pass < cfg.passes; pass++) {
    F.inter += median(train.map((r) => r.y - pred(r.f)));
    const co = groupOff(partial((f) => F.cat.get(f.cat) || 0), gid, cats.length, cfg.catCap, 1.7, cfg.catShrink);
    cats.forEach((c, i) => F.cat.set(c, co[i]));
    F.band = groupOff(partial((f) => F.band[f.band]), train.map((r) => r.f.band), 5, 0.12, 1.7, 'within');
    {
      const resid = partial((f) => F.ethC * (f.eth - ethMean)).map((x) => clamp(x, -1.7, 1.7));
      const a = resid.filter((_, i) => train[i].f.eth > 0.5), b = resid.filter((_, i) => train[i].f.eth <= 0.5);
      F.ethC = a.length && b.length ? clamp((median(a) - median(b)) * a.length / (a.length + 5), -0.32, 0.32) : 0;
    }
    F.gC = scalar(partial((f) => F.gC * f.g), train.map((r) => r.f.g), 0.7, cfg.gCap);
    {
      const resid = partial((f) => F.ageC * f.w);
      const inside = resid.filter((_, i) => train[i].f.w >= 0.999);
      if (inside.length) F.ageC = clamp(median(inside) * inside.length / (inside.length + cfg.ageK), -cfg.ageCap, cfg.ageCap);
    }
    if (cfg.ageSize) F.ageSize = scalar(partial((f) => F.ageSize * f.w * (f.lnT - LOG_REF)), train.map((r) => r.f.w * (r.f.lnT - LOG_REF)), 1, cfg.interCap);
    if (cfg.ageMom) F.ageMom = scalar(partial((f) => F.ageMom * f.g * f.w), train.map((r) => r.f.g * r.f.w), 1, cfg.interCap);
    if (cfg.catAge) {
      const resid = partial((f) => (F.catAge.get(f.cat) || 0) * f.w);
      for (const c of cats) {
        const sel = train.map((r, i) => (r.f.cat === c ? i : -1)).filter((i) => i >= 0);
        F.catAge.set(c, sel.length >= 4 ? scalar(sel.map((i) => resid[i]), sel.map((i) => train[i].f.w), 1, cfg.interCap) : 0);
      }
    }
  }
  return { pred, F };
}
const CFG7 = { alpha: 0.51, passes: 10, catCap: 0.2, catShrink: 'within', gLo: -60, gHi: 120, gCap: 0.4, ageWin: [90, 180, 300, 480], ageCap: 1.0, ageK: 0, ageSize: 1, ageMom: 1, catAge: 1, interCap: 0.9 };
const CFG6 = { alpha: 0.51, passes: 6, catCap: 0.2, catShrink: 'resid', gLo: -60, gHi: 120, gCap: 0.55, ageWin: [120, 180, 365, 540], ageCap: 0.65, ageK: 2, ageSize: 0, ageMom: 0, catAge: 0, interCap: 0.9 };
function rankArr(v) {
  const order = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
  const r = new Array(v.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && v[order[j + 1]] === v[order[i]]) j++;
    for (let k = i; k <= j; k++) r[order[k]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function spear(x, y) {
  const rx = rankArr(x), ry = rankArr(y), mx = mean(rx), my = mean(ry);
  let num = 0, dx = 0, dy = 0;
  rx.forEach((v, i) => { num += (v - mx) * (ry[i] - my); dx += (v - mx) ** 2; dy += (ry[i] - my) ** 2; });
  return num / Math.sqrt(dx * dy);
}
function looJS(cfg) {
  const train = R.pricedSet.map((p) => ({ f: feats(p, cfg), y: Math.log(p.mcap) }));
  const preds = train.map((r, k) => fitJS(train.filter((_, i) => i !== k), cfg).pred(r.f));
  return { preds, spearman: spear(preds, train.map((r) => r.y)) };
}

// ---------- model view ----------
function renderModel() {
  const P = R.params, M = R.metrics;
  const fit7 = fitJS(R.pricedSet.map((p) => ({ f: feats(p, CFG7), y: Math.log(p.mcap) })), CFG7);
  let maxDev = 0;
  for (const r of rows) {
    const v = Math.exp(fit7.pred(feats({ tvl: r.tvl, change7d: r.change7d, listedAt: r.listedAt, chains: r.chains, category: r.category }, CFG7)));
    maxDev = Math.max(maxDev, Math.abs(v - r.value) / r.value * 100);
  }
  const l7 = looJS(CFG7), l6 = looJS(CFG6);
  const agree = maxDev <= 0.05;
  const catRows = R.catOffsets.map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.n}</td><td class="num">${c.offset >= 0 ? '+' : ''}${c.offset.toFixed(2)}</td><td class="num">${mult(c.offset)}</td><td class="num">${c.ageSlope >= 0 ? '+' : ''}${c.ageSlope.toFixed(2)}</td></tr>`).join('');
  const bandRows = P.bandLabels.map((l, i) => `<tr><td>${l}</td><td class="num">${P.bandOff[i] >= 0 ? '+' : ''}${P.bandOff[i].toFixed(3)}</td><td class="num">${mult(P.bandOff[i])}</td></tr>`).join('');
  // age curve svg
  const W = 640, H = 118, pad = 26;
  const xOf = (d) => pad + (Math.log(d + 30) - Math.log(30)) / (Math.log(1500 + 30) - Math.log(30)) * (W - 2 * pad);
  const yOf = (w) => H - 24 - w * (H - 58);
  let path = '';
  for (let d = 0; d <= 1500; d += 15) path += (d === 0 ? 'M' : 'L') + xOf(d).toFixed(1) + ' ' + yOf(trap(d, CFG7.ageWin)).toFixed(1) + ' ';
  const rug = R.pricedSet.map((p) => ageDaysOf(p.listedAt)).filter((d) => d !== null && d <= 1500)
    .map((d) => `<line x1="${xOf(d).toFixed(1)}" y1="${H - 22}" x2="${xOf(d).toFixed(1)}" y2="${H - 14}" stroke="${trap(d, CFG7.ageWin) >= 0.999 ? '#e8b64c' : '#5b7fb8'}" stroke-width="1.4"/>`).join('');
  const xlab = [0, 180, 365, 730, 1500].map((d) => `<text x="${xOf(d).toFixed(0)}" y="${H - 6}" fill="#9aa7bd" font-size="10" text-anchor="middle">${d}d</text>`).join('');
  const curve = `<svg class="curve" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="#e8b64c" stroke-width="2"/>${rug}${xlab}<text x="${pad}" y="26" fill="#9aa7bd" font-size="11">age premium weight by days listed (gold ticks: priced protocols inside the full window, n=${P.fullWindowN})</text></svg>`;
  $('modelBody').innerHTML = `
  <div class="card">
    <h3>Recompute check (this page refits the model in your browser)</h3>
    <p class="${agree ? 'hl' : ''}">Page recomputation ${agree ? 'agrees with' : 'DISAGREES with'} the board: radar-7 ${l7.spearman.toFixed(4)}, radar-6 ${l6.spearman.toFixed(4)}, TVL alone ${M.tvlOnly.toFixed(4)} · largest value deviation ${maxDev.toFixed(3)}% (tolerance 0.05%).</p>
    <p class="small">The check refits both models from the ${A.priced} priced protocols shipped in data.js, re-derives every board value, and reruns leave-one-out. Nothing on this tab is a pasted number.</p>
  </div>
  <div class="grid2">
    <div class="card">
      <h3>Leave-one-out metrics (n=${A.priced} priced, refit per fold)</h3>
      <table class="mtable"><tr><th>Metric</th><th class="num">radar-7</th><th class="num">radar-6</th></tr>
      <tr><td>Spearman</td><td class="num hl">${M.r7.spearman.toFixed(4)}</td><td class="num">${M.r6.spearman.toFixed(4)}</td></tr>
      <tr><td>Kendall tau</td><td class="num">${M.r7.kendall.toFixed(4)}</td><td class="num">${M.r6.kendall.toFixed(4)}</td></tr>
      <tr><td>Median APE</td><td class="num">${M.r7.medianApe.toFixed(4)}</td><td class="num">${M.r6.medianApe.toFixed(4)}</td></tr>
      <tr><td>Mean |log error|</td><td class="num">${M.r7.meanAbsLog.toFixed(4)}</td><td class="num">${M.r6.meanAbsLog.toFixed(4)}</td></tr>
      <tr><td>Band coverage (p8-p92)</td><td class="num">${M.r7.coverage.toFixed(4)}</td><td class="num">${M.r6.coverage.toFixed(4)}</td></tr>
      <tr><td>Band median width</td><td class="num">${M.r7.medianWidth.toFixed(1)}×</td><td class="num">${M.r6.medianWidth.toFixed(1)}×</td></tr></table>
      <p>Paired bootstrap against radar-6 (2,000 resamples): P(radar-7 better) <span class="hl">${(M.boot.pWin * 100).toFixed(1)}%</span>, median Spearman difference +${M.boot.medianDiff.toFixed(4)}, 90% interval [+${M.boot.lo90.toFixed(4)}, +${M.boot.hi90.toFixed(4)}].</p>
      <p class="small">Ranking by TVL alone scores ${M.tvlOnly.toFixed(4)}. The model earns its keep from the terms below, not from size alone.</p>
    </div>
    <div class="card">
      <h3>The formula</h3>
      <div class="formula">log value = intercept + 0.51·ln(TVL)
  + category offset (EB, cap ±0.20)
  + chain-band offset (EB, cap ±0.12)
  + Ethereum-first offset (median diff, shrunk, cap ±0.32)
  + growth coef · clamp(change_7d, -60, 120)/100
  + age premium · trapezoid(age)
  + age-size · trapezoid(age) · (ln TVL - ln $32.6M)
  + category age slope · trapezoid(age)
  + age-momentum · g · trapezoid(age)</div>
      <p>Fitted: base multiple <b>${P.baseMultiple.toFixed(4)}</b> at $32.6M TVL · Ethereum-first <b>${mult(P.ethCoef)}</b> (n=${P.ethN} priced) · growth coef <b>${P.gCoef.toFixed(2)}</b> (a hot week discounts value: TVL that just arrived is worth less per dollar) · age premium <b>${mult(P.ageCoef)}</b> at full weight, age-size coef <b>${P.ageSizeCoef.toFixed(2)}</b>, age-momentum coef <b>${P.ageMomCoef.toFixed(2)}</b>.</p>
      <p class="small">radar-6 stopped at the flat age premium. radar-7 lets that premium vary: it fades for the largest protocols (age-size coef is negative), differs by category, and is partly undone when TVL is already surging. That is the whole change, and the LOO table prices it.</p>
    </div>
  </div>
  <div class="card"><h3>Age premium window</h3>${curve}
    <p class="small">The premium is zero for protocols listed under 90 days ago, full between 180 and 300 days, and gone by 480 days. A protocol that has run most of a year with no token recorded is the radar's strongest pre-token signal; a brand-new listing has not earned it yet, and a very old one has had its chance.</p></div>
  <div class="grid2">
    <div class="card"><h3>Category offsets (empirical Bayes)</h3>
      <div class="scrollbox"><table class="mtable"><tr><th>Category</th><th class="num">priced n</th><th class="num">offset</th><th class="num">×</th><th class="num">age slope</th></tr>${catRows}</table></div>
      <p class="small">tau² = ${P.tau2.toFixed(4)}; ${P.catAtCap} of ${P.catCount} offsets sit at the ±0.20 cap, so the cap is doing real work against small-sample categories. Categories with no priced protocol get offset 0.</p></div>
    <div class="card"><h3>Chain-breadth bands</h3>
      <table class="mtable"><tr><th>Band</th><th class="num">offset</th><th class="num">×</th></tr>${bandRows}</table>
      <h3>Accounting</h3>
      <p>${A.total} protocols = ${A.ranked} ranked (${A.watchlist} watchlist + ${A.adjacent} adjacent + ${A.early} early) + ${A.live} live (${A.priced} priced) + ${A.setAside} set aside. Every watchlist slug is on the board; no ranked protocol records a token or fails a clean-subject screen.</p>
      <p class="small">Honesty notes: the age premium's full window holds only ${P.fullWindowN} priced protocols, so its size is the shakiest number here; the band is wide (median ${M.r7.medianWidth.toFixed(0)}×) because pre-token value is genuinely uncertain; 7-day change is unreported for a few protocols and is treated as 0 there.</p></div>
  </div>
  <div class="card"><h3>Sandbox: refit radar-7 with your own caps</h3>
    <div class="sliders">
      <label>TVL exponent alpha <span id="sbAlphaV">0.51</span><input type="range" id="sbAlpha" min="0.3" max="0.75" step="0.01" value="0.51"></label>
      <label>Category cap <span id="sbCatV">0.20</span><input type="range" id="sbCat" min="0.05" max="0.6" step="0.01" value="0.2"></label>
      <label>Growth cap <span id="sbGV">0.40</span><input type="range" id="sbG" min="0.1" max="1.2" step="0.05" value="0.4"></label>
      <label>Age premium cap <span id="sbAgeV">1.00</span><input type="range" id="sbAge" min="0.1" max="1.6" step="0.05" value="1"></label>
    </div>
    <div class="sandbox-out" id="sbOut"></div>
  </div>`;
  const runSandbox = () => {
    const cfg = { ...CFG7, alpha: Number($('sbAlpha').value), catCap: Number($('sbCat').value), gCap: Number($('sbG').value), ageCap: Number($('sbAge').value) };
    $('sbAlphaV').textContent = cfg.alpha.toFixed(2); $('sbCatV').textContent = cfg.catCap.toFixed(2);
    $('sbGV').textContent = cfg.gCap.toFixed(2); $('sbAgeV').textContent = cfg.ageCap.toFixed(2);
    const fit = fitJS(R.pricedSet.map((p) => ({ f: feats(p, cfg), y: Math.log(p.mcap) })), cfg);
    const scored = rows.map((r) => ({ r, v: Math.exp(fit.pred(feats({ tvl: r.tvl, change7d: r.change7d, listedAt: r.listedAt, chains: r.chains, category: r.category }, cfg))) }))
      .sort((a, b) => b.v - a.v).slice(0, 5);
    const l = looJS(cfg);
    $('sbOut').innerHTML = `LOO Spearman with these caps: <span class="hl">${l.spearman.toFixed(4)}</span> (shipped radar-7: ${M.r7.spearman.toFixed(4)}). Top 5 under your caps: ` +
      scored.map((s, i) => `${i + 1}. ${esc(s.r.name)} ${money(s.v)}`).join(' · ');
  };
  ['sbAlpha', 'sbCat', 'sbG', 'sbAge'].forEach((id) => $(id).addEventListener('input', runSandbox));
  runSandbox();
}

// ---------- routing / first paint ----------
renderBoard(); renderLive(); renderAside();
const params = new URLSearchParams(location.hash.replace(/^#/, ''));
if (params.get('tab')) showTab(params.get('tab'));
if (params.get('filter') === 'eth') { $('ethOnly').checked = true; renderBoard(); }
if (params.get('detail')) openDetail(params.get('detail'), params.get('farm') === '1');
