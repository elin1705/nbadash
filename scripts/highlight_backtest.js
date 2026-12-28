// Do the matchup highlights mean anything? Walk-forward test: every flag is rebuilt from earlier games only,
// then compared with what the player actually did. Run: node scripts/highlight_backtest.js
// Caveat: "teammates out" uses who really didn't play, which is a little cleaner than a pre-game injury report.
const fs = require('fs');
const path = require('path');
const M = require('../docs/model.js');
const I = require('../docs/insights.js');
const dir = path.join(__dirname, '../docs/data');
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const L = read('gamelogs.json');
const grp = {}; read('players.json').forEach((p) => (grp[p.id] = p.grp));
const KEYS = ['pts', 'reb', 'ast', 'fg3m'];

const by = {};
for (const s of ['current', 'previous']) for (const id in L[s]) {
  (by[id] = by[id] || []).push(...L[s][id].map((r) => { const o = { season: s, pid: id }; L.cols.forEach((c, i) => (o[c] = r[i])); return o; }));
}
const teamGame = {}; // same game + same opponent = teammates
for (const id in by) for (const g of by[id]) (teamGame[g.gid + '|' + g.opp] = teamGame[g.gid + '|' + g.opp] || new Set()).add(id);

// defence-vs-position totals as they stood before each date, in the shape opponentFactor() expects
const all = Object.values(by).flat().filter((g) => grp[g.pid]).sort((a, b) => (a.date < b.date ? -1 : 1));
const run = { current: {}, previous: {} }, snap = {};
for (let i = 0; i < all.length;) {
  const { date, season } = all[i], teams = {};
  for (const t in run[season]) {
    const r = run[season][t]; const season_ = { gp: r.gids.size };
    for (const q of 'GFC') if (r[q]) season_[q] = { ...r[q] };
    teams[t] = { dvp: { season: season_ } };
  }
  snap[date] = teams;
  while (i < all.length && all[i].date === date) {
    const g = all[i++]; const t = (run[season][g.opp] = run[season][g.opp] || { gids: new Set() });
    t.gids.add(g.gid); const x = (t[grp[g.pid]] = t[grp[g.pid]] || { MIN: 0, PTS: 0, REB: 0, AST: 0, FG3M: 0 });
    x.MIN += g.min; KEYS.forEach((k) => (x[k.toUpperCase()] += g[k]));
  }
}

const rec = [];
for (const id in by) {
  if (!grp[id]) continue;
  for (let i = 0; i < by[id].length - 15; i++) {
    const g = by[id][i];
    // relabel so "current" means the season being predicted
    const prior = by[id].slice(i + 1).map((x) => ({ ...x, season: x.season === g.season ? 'current' : 'previous' }));
    const cur = prior.filter((x) => x.season === 'current');
    if (cur.length < 5 || cur.reduce((a, x) => a + x.min, 0) / cur.length < 20) continue;
    const seen = {};
    cur.slice(0, 25).forEach((x) => teamGame[x.gid + '|' + x.opp].forEach((m) => { if (m !== id) seen[m] = (seen[m] || 0) + 1; }));
    const mates = [];
    for (const m in seen) {
      if (seen[m] < 3 || teamGame[g.gid + '|' + g.opp].has(m)) continue;
      const mg = by[m].filter((x) => x.date < g.date), r = mg.slice(0, 15);
      if (r.reduce((a, x) => a + x.min, 0) / r.length >= 12) mates.push({ name: m, games: mg });
    }
    const l15 = cur.slice(0, 15), rates = {};
    KEYS.forEach((k) => (rates[k] = l15.reduce((a, x) => a + x[k], 0) / l15.length || 0.01));
    const teams = snap[g.date];
    for (const stat of I.STATS) {
      const of = teams[g.opp] ? M.opponentFactor(stat, grp[id], teams[g.opp], Object.values(teams), rates).factor : 1;
      const s = I.spot({ games: prior, stat, oppFactor: of, mates });
      if (!s || s.normal < I.FLOOR[stat]) continue;
      rec.push({ season: g.season, stat, lift: s.lift, normal: s.normal, actual: M.statValue(stat, g) });
    }
  }
}
const BANDS = [['tough2', -9, -I.STRONG], ['tough1', -I.STRONG, -I.GOOD], ['neutral', -I.GOOD, I.GOOD], ['good1', I.GOOD, I.STRONG], ['good2', I.STRONG, 9]];
const sum = (rs) => Object.fromEntries(BANDS.map(([k, lo, hi]) => {
  const q = rs.filter((r) => r.lift >= lo && r.lift < hi), n = q.length, B = q.reduce((a, r) => a + r.normal, 0);
  return [k, { n, predicted: n ? q.reduce((a, r) => a + r.normal * r.lift, 0) / B : null, actual: n ? q.reduce((a, r) => a + r.actual, 0) / B - 1 : null, beat: n ? q.filter((r) => r.actual > r.normal).length / n : null }];
}));
const out = { generated: new Date().toISOString(), n: rec.length, all: sum(rec), current: sum(rec.filter((r) => r.season === 'current')), byStat: Object.fromEntries(I.STATS.map((s) => [s, sum(rec.filter((r) => r.stat === s))])) };
fs.writeFileSync(path.join(dir, 'highlight_backtest.json'), JSON.stringify(out));
for (const k of ['all', 'current', ...I.STATS]) console.log(k.padEnd(8), Object.entries(out[k] || out.byStat[k]).map(([b, v]) => `${b}: said ${(v.predicted * 100).toFixed(0)}% did ${(v.actual * 100).toFixed(0)}% beat-avg ${(v.beat * 100).toFixed(0)}% n${v.n}`).join(' | '));
