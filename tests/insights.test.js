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
