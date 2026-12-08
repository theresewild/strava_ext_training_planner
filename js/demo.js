// Invented sample data so the planner can be tried without a Strava connection.
import { addDays, recentWeeks, weekStart } from './logic.js';

export function demoData(today, weekStartsOn) {
  const weeks = recentWeeks(weekStart(today, weekStartsOn), 12);
  const cache = { v: 2, weeks: {}, hr: {} };
  const plans = [];
  const template = [ // day offset, sport, minutes, km, zone mix
    [0, 'WeightTraining', 40, 0, [50, 35, 12, 3, 0]],
    [1, 'Run', 45, 8, [10, 55, 20, 12, 3]],
    [2, 'Ride', 60, 25, [20, 55, 18, 6, 1]],
    [3, 'Run', 35, 6, [5, 30, 25, 30, 10]],
    [4, 'Swim', 40, 1.8, [25, 45, 22, 8, 0]],
    [5, 'Ride', 120, 52, [15, 65, 14, 5, 1]],
    [6, 'Run', 75, 13, [12, 70, 14, 4, 0]],
  ];
  weeks.forEach((w, wi) => {
    const items = [];
    template.forEach(([offset, sport, min, km, mix], i) => {
      const date = addDays(w, offset);
      plans.push({ id: `p${wi}-${i}`, date, sport, seconds: min * 60, meters: km * 1000, note: '' });
      if (date >= today || (wi * 7 + i) % 9 === 4) return; // some sessions get missed
      const factor = [1, 1.05, 0.92, 1.1, 0.65, 1, 1.3][(wi + i * 3) % 7];
      const id = `d${wi}-${i}`;
      items.push({ id, name: `Sample ${sport === 'WeightTraining' ? 'strength' : sport.toLowerCase()}`, sport_type: sport,
        start_date_local: `${date}T07:00:00Z`, moving_time: Math.round(min * 60 * factor), distance: km * 1000 * factor, has_heartrate: true,
        average_heartrate: Math.round(mix.reduce((s, p, z) => s + p * [105, 124, 142, 161, 178][z], 0) / 100) });
      cache.hr[id] = { fetchedAt: Date.now(), bins: Object.fromEntries(mix.map((pct, z) => [[105, 124, 142, 161, 178][z], Math.round(min * 60 * factor * pct / 100)])) };
    });
    cache.weeks[w] = { fetchedAt: Date.now(), items };
  });
  const goals = [
    { id: 'g1', name: 'Total endurance', sports: ['group:running', 'group:cycling', 'group:swimming'], metric: 'time', target: 7 * 3600, overrides: {} },
    { id: 'g2', name: 'Run distance', sports: ['group:running'], metric: 'distance', target: 30000, overrides: {} },
    { id: 'g3', name: 'Strength', sports: ['group:strength'], metric: 'time', target: 3600, overrides: {} },
  ];
  return { cache, plans, goals };
}
