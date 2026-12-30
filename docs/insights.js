/*
 * Matchup highlights: turns the numbers into "good spot / tough spot" flags.
 * Used by the dashboard and by scripts/highlight_backtest.js, so what is shown is what was tested.
 *
 * SCORED (tested on past games, and already inside the model's projection):
 *   defence vs position × teammates out × minutes trend  = "lift" vs his season average
 * CONTEXT (shown, never scored — small samples, or overlaps with the defence number):
 *   shot zones, individual defenders, head-to-head, shot/rebound/assist chances
 */
(function (root) {
  'use strict';
  const Model = root.Model || (typeof require !== 'undefined' ? require('./model.js') : null);
  const COMBOS = ['PRA', 'PR', 'PA', 'RA'];
  const STATS = ['PTS', 'REB', 'AST', 'FG3M', ...COMBOS];
  const NAME = { PTS: 'points', REB: 'rebounds', AST: 'assists', FG3M: 'threes', PRA: 'pts+reb+ast', PR: 'pts+reb', PA: 'pts+ast', RA: 'reb+ast', STL: 'steals', BLK: 'blocks' };
  const SHORT = { FG3M: '3PM' };
  const FLOOR = { PTS: 8, REB: 4, AST: 3, FG3M: 1.2, PRA: 14, PR: 12, PA: 11, RA: 6 }; // skip tiny averages where % swings mean nothing
  const GOOD = 0.06, STRONG = 0.12, DRIVER = 0.02;
  const MIN_TRUST = 0.75; // recent minutes swings partly fade (backtest)
  const GRP = { G: 'guards', F: 'forwards', C: 'centres' };
  const avg = (gs, f) => (gs.length ? gs.reduce((a, g) => a + f(g), 0) / gs.length : null);
  const pc = (x) => Math.abs(Math.round(x * 100)) + '%';
  const ord = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  const softness = (rank, n) => (rank > n / 2 ? (rank === n ? 'softest' : ord(n - rank + 1) + ' softest') : (rank === 1 ? 'toughest' : ord(rank) + ' toughest')) + ' of ' + n;

  /** The scored part. Returns null when there is too little to go on. */
  function spot({ games, stat, oppFactor = 1, mates = [] }) {
    const cur = games.filter((g) => g.season === 'current' && g.min >= Model.DEFAULTS.minMinutes);
    if (cur.length < 5) return null;
    // Only teammates he has actually played with this season: if someone has been gone all year,
    // his season average already reflects it.
    const ids = new Set(cur.map((g) => g.gid));
    const real = mates.filter((m) => m.games.filter((g) => ids.has(g.gid)).length >= 3);
    const pr = Model.project(games, stat, { oppFactor, mates: real });
    if (!pr) return null;
    const normal = avg(cur, (g) => Model.statValue(stat, g));
    const seasonMin = avg(cur, (g) => g.min);
    const f = { opp: oppFactor, mates: pr.factors.minutes * pr.factors.rate, minutes: Math.pow(pr.baseMinutes / seasonMin, MIN_TRUST) };
    return { stat, normal, proj: pr, factors: f, seasonMin, lift: f.opp * f.mates * f.minutes - 1 };
  }

  /** Per-minute amount a team allows to a position vs the league, with a rank (n = softest). */
  function allowed(team, teams, grp, stat) {
    const per = (t) => { const d = t.dvp && t.dvp.season && t.dvp.season[grp]; return d && d.MIN && d[stat] != null ? d[stat] / d.MIN : null; };
    const v = per(team), all = teams.map(per).filter((x) => x != null);
    if (v == null || all.length < 10) return null;
    return { diff: v / (all.reduce((a, b) => a + b, 0) / all.length) - 1, rank: all.filter((x) => x < v).length + 1, n: all.length };
  }

  const ZONES = { 'Restricted Area': ['at the rim', 2, 300], 'In The Paint (Non-RA)': ['in the paint', 2, 400], 'Mid-Range': ['from mid-range', 2, 500],
    'Left Corner 3': ['from the left corner', 3, 900], 'Right Corner 3': ['from the right corner', 3, 900], 'Above the Break 3': ['from above-the-break three', 3, 900] };
  /** Does he shoot from where this defence is weak? Shrunk by shots faced, because zone FG% is noisy. */
  function shotFit(p, team, teams) {
    const mine = p.zones && p.zones.season, th = team.zones && team.zones.season && team.zones.season.allowed;
    if (!mine || !th) return null;
    let exp = 0, base = 0, tot = 0, best = null;
    for (const z in ZONES) tot += (mine[z] && mine[z].FGA) || 0;
    if (tot < 5) return null;
    for (const z in ZONES) {
      const m = mine[z], a = th[z];
      if (!m || !m.FGA || !a || !a.FGA) continue;
      let M = 0, A = 0; const all = [];
      teams.forEach((t) => { const x = t.zones && t.zones.season && t.zones.season.allowed && t.zones.season.allowed[z]; if (x && x.FGA) { M += x.FGM; A += x.FGA; all.push(x.FGM / x.FGA); } });
      const lg = M / A, fg = a.FGM / a.FGA, faced = a.FGA * ((team.base && team.base.GP) || 10);
      const adj = lg + (fg - lg) * (faced / (faced + ZONES[z][2]));
      const w = m.FGA * ZONES[z][1];
      exp += w * adj; base += w * lg;
      const c = w * (adj - lg);
      if (!best || Math.abs(c) > Math.abs(best.c)) best = { c, z, share: m.FGA / tot, fg, rank: all.filter((x) => x < fg).length + 1, n: all.length };
    }
    if (!base || !best) return null;
    const eff = exp / base - 1;
    return Math.sign(best.c) === Math.sign(eff) ? { eff, ...best } : { eff, z: null };
  }

  const TYPES = { cs: 'Catch and shoot', pu: 'Pull-up', in10: 'Under 10 ft' };
  const eFG = (x) => (x && x[1] ? (x[0] + 0.5 * x[2]) / x[1] : null); // x = [FGM, FGA, FG3M, FG3A, share, GP]
  /** What a team allows on one shot type: eFG% and attempts per game, ranked (n = allows the most). */
  function typeAllowed(shot, teamId, type, span) {
    const T = shot && shot.teams, mine = T && T[teamId] && T[teamId][span] && T[teamId][span][type];
    if (!mine || !mine[1]) return null;
    const all = Object.values(T).map((t) => t[span] && t[span][type]).filter((x) => x && x[1]);
    const vol = (x) => (x[5] ? x[1] / x[5] : 0), rank = (f) => all.filter((x) => f(x) < f(mine)).length + 1;
    return { efg: eFG(mine), rank: rank(eFG), fga: vol(mine), fgaRank: rank(vol), n: all.length };
  }

  /**
   * Everything worth pointing out about one player's next game.
   * ctx: {p, games, opp, teams, mates, oppFactorFor(stat), guards:[{name,poss,pts}], guardAvg, risks:[text]}
   */
  function read(ctx) {
    const { p, games, opp, teams, mates = [] } = ctx;
    const spots = {}, good = [], bad = [];
    const put = (dir, text, o) => (dir > 0 ? good : bad).push({ text, ...o });
    for (const st of STATS) {
      const s = spot({ games, stat: st, oppFactor: opp ? ctx.oppFactorFor(st) : 1, mates });
      if (s) { s.reasons = reasons(s, ctx); spots[st] = s; }
    }
    // scored reasons, grouped so one cause is not listed five times
    if (opp) for (const st of ['PTS', 'REB', 'AST', 'FG3M']) {
      const s = spots[st]; if (!s || s.normal < FLOOR[st]) continue;
      const e = s.factors.opp - 1;
      if (Math.abs(e) >= DRIVER) put(e, defText(st, ctx), { scored: true, size: Math.abs(e) });
    }
    const any = spots.PRA;
    if (any) {
      const m = any.factors.minutes - 1;
      if (Math.abs(m) >= 0.05) put(m, minText(any), { scored: true, size: Math.abs(m) });
      const lead = ['PTS', 'REB', 'AST'].map((k) => spots[k]).filter((s) => s && s.normal >= FLOOR[s.stat] && Math.abs(s.factors.mates - 1) >= DRIVER)
        .sort((a, b) => Math.abs(b.factors.mates - 1) - Math.abs(a.factors.mates - 1))[0];
      if (lead) put(lead.factors.mates - 1, mateText(lead), { scored: true, size: Math.abs(lead.factors.mates - 1) });
    }
    // context
    if (opp) {
      const z = shotFit(p, opp, teams);
      if (z && z.z && Math.abs(z.eff) >= 0.015) put(z.eff, `Takes ${pc(z.share)} of his shots ${ZONES[z.z][0]}, where ${opp.abbr} allow ${pc(z.fg)} (${softness(z.rank, z.n)})`, { size: Math.abs(z.eff) });
      const my = ctx.shot && ctx.shot.players && ctx.shot.players[p.id] && ctx.shot.players[p.id].season;
      if (my) for (const k of ['cs', 'pu']) {
        const m = my[k], a = typeAllowed(ctx.shot, opp.id, k, 'season'), b = typeAllowed(ctx.shot, opp.id, k, 'l10');
        if (!m || m[1] < 40 || m[4] < 0.3 || !a || a.n < 20 || (a.rank > 8 && a.rank < a.n - 7)) continue;
        put(a.rank > 8 ? 1 : -1, `${pc(m[4])} of his shots are ${k === 'cs' ? 'catch and shoot' : 'pull-ups'}, where ${opp.abbr} allow ${pc(a.efg)} eFG (${softness(a.rank, a.n)}${b ? `; last 10: ${softness(b.rank, b.n)}` : ''})`, { size: 0.02 });
      }
      const g = (ctx.guards || [])[0];
      if (g && g.poss >= 75 && ctx.guardAvg) {
        const d = (g.pts / g.poss * 100) / ctx.guardAvg - 1;
        if (Math.abs(d) >= 0.2) put(d, `${g.name} has guarded him most: ${pc(d)} ${d > 0 ? 'more' : 'fewer'} points per possession than usual (${Math.round(g.poss)} possessions)`, { size: 0.01 });
      }
      const vs = games.filter((x) => x.opp === opp.abbr && x.min >= 10);
      if (vs.length >= 3 && any) {
        const a = avg(vs, (x) => Model.statValue('PRA', x)), d = a / any.normal - 1;
        if (Math.abs(d) >= 0.15) put(d, `Averages ${a.toFixed(1)} PRA in ${vs.length} games vs ${opp.abbr} (season ${any.normal.toFixed(1)})`, { size: 0.005 });
      }
    }
    const t = p.track || {}, ch = (a, b) => (a != null && b ? a / b - 1 : 0);
    [['REB', ch(t.l10 && t.l10.REB_CHANCES, t.season && t.season.REB_CHANCES), 'rebound chances'],
      ['AST', ch(t.l10 && t.l10.POTENTIAL_AST, t.season && t.season.POTENTIAL_AST), 'potential assists'],
      ['PTS', ch(p.l10 && p.l10.FGA, p.season && p.season.FGA), 'shot attempts']].forEach(([st, d, label]) => {
      if (spots[st] && spots[st].normal >= FLOOR[st] && Math.abs(d) >= 0.12) put(d, `${pc(d)} ${d > 0 ? 'more' : 'fewer'} ${label} over his last 10`, { size: 0.01 });
    });
    const order = (a, b) => (b.scored ? 1 : 0) - (a.scored ? 1 : 0) || b.size - a.size;
    return { spots, good: good.sort(order), bad: bad.sort(order), watch: ctx.risks || [] };

    function mateText(s) {
      return `${matesOf(s).join(' and ')} out: he usually gets ${s.factors.mates > 1 ? 'more' : 'fewer'} ${NAME[s.stat]} in those games`;
    }
  }
  /** Surnames of the (up to two) absent teammates driving the adjustment. */
  function matesOf(s) {
    return s.proj.mates.filter((m) => m.n && Math.sign(m.minFactor * m.rateFactor - 1) === Math.sign(s.factors.mates - 1))
        .sort((a, b) => Math.abs(b.minFactor * b.rateFactor - 1) - Math.abs(a.minFactor * a.rateFactor - 1)).slice(0, 2)
        .map((m) => m.name.replace(/ (Jr\.?|Sr\.?|II|III|IV)$/, '').split(' ').slice(1).join(' ') || m.name);
  }
  function defText(st, { opp, teams, p }) {
    const a = allowed(opp, teams, p.grp, st);
    if (!a) return `${opp.abbr} ${NAME[st]} defence`;
    return `${opp.abbr} allow ${GRP[p.grp]} ${pc(a.diff)} ${a.diff > 0 ? 'more' : 'fewer'} ${NAME[st]} than average (${softness(a.rank, a.n)})`;
  }
  const minText = (s) => `Minutes ${s.factors.minutes > 1 ? 'up' : 'down'}: about ${s.proj.baseMinutes.toFixed(0)} lately vs ${s.seasonMin.toFixed(0)} on the season`;
  /** Short reason chips for the Today board, only those pushing the same way as the lift. */
  function reasons(s, ctx) {
    const out = [], up = s.lift > 0;
    const add = (e, t) => { if (Math.abs(e) >= DRIVER && (e > 0) === up) out.push([Math.abs(e), t]); };
    if (ctx.opp) add(s.factors.opp - 1, `${ctx.opp.abbr} ${up ? 'soft' : 'tough'} on ${GRP[ctx.p.grp] || 'his position'}`);
    add(s.factors.minutes - 1, `Minutes ${up ? 'up' : 'down'} (${s.proj.baseMinutes.toFixed(0)} vs ${s.seasonMin.toFixed(0)})`);
    add(s.factors.mates - 1, matesOf(s).join(' and ') + ' out');
    return out.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  }
  /** Which team each logged game was played for: the opponent of whoever was on the other side. Returns gid -> [abbr, abbr]. */
  function gameSides(allLogs) {
    const by = {};
    for (const g of allLogs) { const s = (by[g.gid] = by[g.gid] || []); if (!s.includes(g.opp)) s.push(g.opp); }
    return by;
  }
  const teamIn = (g, sides) => (sides[g.gid] || []).find((t) => t !== g.opp) || null;
  /**
   * His games that a teammate missed. Only counts games when the teammate was on the same team at the time,
   * so games before a trade (or for a former club) are not mistaken for absences.
   * mateTeamNow: the teammate's current team, used when he has no later (or no) games this season.
   */
  function gamesMissedBy(games, mateGames, sides, mateTeamNow) {
    const played = new Set(mateGames.map((g) => g.gid));
    return games.filter((g) => {
      if (played.has(g.gid)) return false;
      const team = teamIn(g, sides); if (!team) return false;
      let prev = null, next = null; // his closest games either side, same season
      for (const m of mateGames) {
        if (m.season !== g.season) continue;
        if (m.date < g.date) { if (!prev || m.date > prev.date) prev = m; } else if (!next || m.date < next.date) next = m;
      }
      const a = prev && teamIn(prev, sides), b = next ? teamIn(next, sides) : g.season === 'current' ? mateTeamNow : a;
      return b === team && (!prev || a === team);
    });
  }

  const Insights = { TYPES, eFG, typeAllowed, gameSides, teamIn, gamesMissedBy, STATS, COMBOS, NAME, SHORT, FLOOR, GOOD, STRONG, spot, read, allowed, shotFit };
  if (typeof module !== 'undefined' && module.exports) module.exports = Insights; else root.Insights = Insights;
})(typeof globalThis !== 'undefined' ? globalThis : this);
