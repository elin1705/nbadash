// Run: node --test tests/insights.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../docs/model.js');
const I = require('../docs/insights.js');
const games = (n, fn) => Array.from({ length: n }, (_, i) => Object.assign({ date: new Date(Date.UTC(2026, 11, 30) - i * 2 * 864e5).toISOString().slice(0, 10),
  opp: 'BOS', min: 30, pts: 18, reb: 6, ast: 4, fg3m: 2, gid: 'g' + i, season: 'current' }, fn ? fn(i) : {}));
const near = (a, b, t = 1e-9) => assert.ok(Math.abs(a - b) < t, `${a} vs ${b}`);

test('steady player in a neutral matchup is not flagged', () => near(I.spot({ games: games(20), stat: 'PTS' }).lift, 0));
test('opponent factor flows straight into the lift', () => near(I.spot({ games: games(20), stat: 'PTS', oppFactor: 1.08 }).lift, 0.08));
test('needs 5 games this season', () => assert.equal(I.spot({ games: games(20, (i) => (i > 3 ? { season: 'previous' } : {})), stat: 'PTS' }), null));

// scores more without the mate; he played the older half only
const p = games(24, (i) => (i < 12 ? { min: 34, pts: 26 } : {}));
test('a long absence already in recent form is not counted twice', () => {
  const longOut = M.project(p, 'PTS', { mates: [{ name: 'A', games: p.slice(12) }] });
  // same evidence, but he played the most recent games
  const q = games(24, (i) => (i >= 12 ? { min: 34, pts: 26 } : {}));
  const fresh = M.project(q, 'PTS', { mates: [{ name: 'A', games: [...q.slice(0, 12), ...q.slice(23)] }] });
  const lift = (x) => x.factors.minutes * x.factors.rate - 1;
  assert.ok(lift(longOut) > 0 && lift(fresh) > 0.04, 'fresh absence should count');
  assert.ok(lift(longOut) < lift(fresh) / 2, `already-seen absence should count far less: ${lift(longOut)} vs ${lift(fresh)}`);
});
test('teammates who have not played with him this season are ignored', () => {
  const g = games(30, (i) => (i >= 15 ? { season: 'previous', pts: 10 } : {}));
  near(I.spot({ games: g, stat: 'PTS', mates: [{ name: 'A', games: g.slice(15) }] }).factors.mates, 1);
});

test('games a teammate missed: only while on the same team', () => {
  const g = (gid, date, opp, season = 'current') => ({ gid, date, opp, season });
  // our player is on AAA all year; the mate joins from BBB in a trade, then gets hurt
  const mine = [g('1', '2026-11-01', 'CCC'), g('2', '2026-11-03', 'BBB'), g('3', '2026-11-05', 'CCC'), g('4', '2026-11-07', 'DDD'), g('5', '2026-11-09', 'CCC')];
  const mate = [g('2', '2026-11-03', 'AAA'), g('3', '2026-11-05', 'CCC'), g('5', '2026-11-09', 'CCC')];
  const others = [g('1', '2026-11-01', 'AAA'), g('3', '2026-11-05', 'AAA'), g('4', '2026-11-07', 'AAA'), g('5', '2026-11-09', 'AAA')];
  const sides = I.gameSides([...mine, ...mate, ...others]);
  assert.equal(I.teamIn(mate[0], sides), 'BBB');
  assert.deepEqual(I.gamesMissedBy(mine, mate, sides, 'AAA').map((x) => x.gid), ['4']);
  // still out: no later game, but he is on the team now
  assert.deepEqual(I.gamesMissedBy(mine, mate.slice(0, 2), sides, 'AAA').map((x) => x.gid), ['4', '5']);
  // traded away afterwards: later games are not absences
  assert.deepEqual(I.gamesMissedBy(mine, mate.slice(0, 2), sides, 'EEE').map((x) => x.gid), []);
});

test('shot types: eFG% and ranks of what a team allows', () => {
  const teams = {}; for (let i = 1; i <= 30; i++) teams[i] = { season: { cs: [300 + i, 800 + i * 40, 280, 700, 0.3, 30] } };
  near(I.eFG([4, 10, 2, 5]), 0.5);
  const soft = I.typeAllowed({ teams }, 1, 'cs', 'season'); // same makes on fewest attempts
  assert.equal(soft.rank, 30); assert.equal(soft.fgaRank, 1); assert.equal(soft.n, 30);
  assert.equal(I.typeAllowed({ teams }, 1, 'cs', 'l10'), null);
  assert.equal(I.typeAllowed(null, 1, 'cs', 'season'), null);
});
