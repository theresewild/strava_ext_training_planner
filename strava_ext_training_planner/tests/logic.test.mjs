import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../js/logic.js';
import { pruned } from '../js/store.js';

const act = (id, date, sport, min, km = 0) => ({ id, sport_type: sport, start_date_local: `${date}T07:00:00Z`, moving_time: min * 60, distance: km * 1000, has_heartrate: true });
const plan = (id, date, sport, min, km = 0) => ({ id, date, sport, seconds: min * 60, meters: km * 1000 });

test('week boundaries', () => {
  assert.equal(L.weekStart('2026-12-08', 1), '2026-12-07');
  assert.equal(L.weekStart('2026-12-06', 1), '2026-11-30');
  assert.equal(L.weekStart('2026-12-06', 0), '2026-12-06');
  assert.equal(L.addDays('2026-12-31', 1), '2027-01-01');
});
test('split recordings on the same day add up', () => {
  const c = L.compliance([plan('p', '2026-12-07', 'Run', 60)], [act('a', '2026-12-07', 'Run', 20), act('b', '2026-12-07', 'TrailRun', 40)], '2026-12-09');
  assert.equal(c.results[0].matched.length, 1); // TrailRun is not "Run"
  const g = L.compliance([plan('p', '2026-12-07', 'group:running', 60)], [act('a', '2026-12-07', 'Run', 20), act('b', '2026-12-07', 'TrailRun', 40)], '2026-12-09');
  assert.equal(g.score, 1);
  assert.equal(g.results[0].status, 'on-target');
});
test('moved, missed, upcoming, over and unplanned', () => {
  const c = L.compliance(
    [plan('1', '2026-12-07', 'Run', 30), plan('2', '2026-12-07', 'Swim', 30), plan('3', '2026-12-11', 'Ride', 60), plan('4', '2026-12-08', 'Yoga', 30)],
    [act('a', '2026-12-08', 'Run', 60), act('b', '2026-12-08', 'Hike', 60)], '2026-12-10');
  const by = Object.fromEntries(c.results.map(r => [r.plan.id, r]));
  assert.equal(by[1].moved, true);
  assert.equal(by[1].status, 'over');
  assert.equal(by[2].status, 'missed');
  assert.equal(by[3].status, 'upcoming');
  assert.equal(by[4].status, 'missed');
  assert.equal(c.score, 1 / 3); // extra volume never exceeds 100% credit
  assert.deepEqual(c.unplanned.map(a => a.id), ['b']);
});
test('distance-only plans and no plans', () => {
  assert.equal(L.compliance([plan('p', '2026-12-07', 'Run', 0, 10)], [act('a', '2026-12-07', 'Run', 40, 5)], '2026-12-09').score, 0.5);
  assert.equal(L.compliance([], [], '2026-12-09').score, null);
});
test('group goals and overrides', () => {
  const goal = { sports: ['group:running', 'Swim'], metric: 'time', target: 3600, overrides: { '2026-12-07': 7200 } };
  const p = L.goalProgress(goal, '2026-12-07', [act('a', '2026-12-07', 'Run', 30), act('b', '2026-12-07', 'Swim', 30), act('c', '2026-12-07', 'Ride', 30)], [plan('p', '2026-12-08', 'TrailRun', 45)]);
  assert.deepEqual([p.done, p.target, p.planned, p.ratio], [3600, 7200, 2700, 0.5]);
});
test('HR bins, custom zones and pauses', () => {
  const bins = L.hrBins([0, 10, 20, 500, 510], [100, 120, 140, 150, 180]);
  assert.deepEqual(bins, { 120: 10, 140: 10, 180: 10 });
  const z = L.zoneTotals([act('a', '2026-12-07', 'Run', 1), act('b', '2026-12-07', 'Run', 1)], { a: { bins } }, [120, 130, 150, 170]);
  assert.deepEqual([z.total, z.pending], [[0, 10, 10, 0, 10], 1]);
});
test('minimum HR and weeks without a target', () => {
  const goal = { sports: ['group:cardio'], metric: 'time', target: null, overrides: { '2026-12-14': 3600 }, minHr: 130 };
  assert.equal(L.goalTarget(goal, '2026-12-07'), null);
  assert.equal(L.goalTarget(goal, '2026-12-14'), 3600);
  const acts = [act('a', '2026-12-14', 'Run', 30), { ...act('b', '2026-12-14', 'Ride', 20), has_heartrate: false }, act('c', '2026-12-14', 'Swim', 10)];
  const hr = { a: { bins: { 120: 600, 130: 900, 160: 300 } } };
  const p = L.goalProgress(goal, '2026-12-14', acts, [], hr);
  assert.deepEqual([p.done, p.pending], [2400, 1]);
  assert.equal(L.goalProgress({ ...goal, countNoHr: false }, '2026-12-14', acts, [], hr).done, 1200);
  const dist = { sports: ['Run'], metric: 'distance', target: 1000, minHr: 130 };
  assert.equal(L.goalProgress(dist, '2026-12-14', [{ ...act('d', '2026-12-14', 'Run', 30, 5), average_heartrate: 125 }], []).done, 0);
});
test('custom groups', () => {
  L.setCustomGroups([{ id: 'x', name: 'Mine', sports: ['Run', 'Swim'] }]);
  assert.equal(L.matchesSport(['custom:x'], act('a', '2026-12-07', 'Swim', 1)), true);
  L.setCustomGroups([]);
  assert.equal(L.GROUPS['custom:x'], undefined);
});
test('cache older than 7 days is removed', () => {
  const now = Date.now();
  const c = pruned({ v: 2, weeks: { old: { fetchedAt: now - 7 * 86400000 }, fresh: { fetchedAt: now } }, hr: {} }, now);
  assert.deepEqual(Object.keys(c.weeks), ['fresh']);
});
