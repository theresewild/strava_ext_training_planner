// Pure functions: dates, sports, goals, compliance, HR zones. No browser APIs.
const DAY = 86400000;
export const toDate = key => new Date(key + 'T00:00:00Z');
export const toKey = date => date.toISOString().slice(0, 10);
export const addDays = (key, n) => toKey(new Date(toDate(key).getTime() + n * DAY));
export const localToday = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
/** weekStartsOn: 1 = Monday, 0 = Sunday */
export const weekStart = (key, weekStartsOn = 1) => addDays(key, -((toDate(key).getUTCDay() - weekStartsOn + 7) % 7));
export const weekDays = start => Array.from({ length: 7 }, (_, i) => addDays(start, i));
export const recentWeeks = (endWeek, n) => Array.from({ length: n }, (_, i) => addDays(endWeek, -7 * (n - 1 - i)));
export const activityDay = a => a.start_date_local.slice(0, 10);

export const GROUPS = {
  'group:running': { label: 'Any run', sports: ['Run', 'TrailRun', 'VirtualRun'] },
  'group:cycling': { label: 'Any ride', sports: ['Ride', 'VirtualRide', 'MountainBikeRide', 'GravelRide', 'EBikeRide', 'EMountainBikeRide', 'Velomobile', 'Handcycle'] },
  'group:swimming': { label: 'Any swim', sports: ['Swim'] },
  'group:strength': { label: 'Any strength / gym', sports: ['WeightTraining', 'Workout', 'Crossfit', 'HighIntensityIntervalTraining'] },
  'group:foot': { label: 'Any walk / hike', sports: ['Walk', 'Hike'] },
  'group:mobility': { label: 'Any yoga / pilates', sports: ['Yoga', 'Pilates'] },
};
GROUPS['group:cardio'] = { label: 'All cardio', sports: [
  ...['group:running', 'group:cycling', 'group:swimming', 'group:foot'].flatMap(k => GROUPS[k].sports),
  'Rowing', 'VirtualRow', 'Elliptical', 'StairStepper', 'NordicSki', 'BackcountrySki', 'Snowshoe'] };

/** User-defined groups: [{ id, name, sports }]. */
export function setCustomGroups(list = []) {
  Object.keys(GROUPS).filter(k => k.startsWith('custom:')).forEach(k => delete GROUPS[k]);
  list.forEach(g => { GROUPS[`custom:${g.id}`] = { label: g.name, sports: g.sports }; });
}

export const SPORTS = [...new Set([...Object.values(GROUPS).flatMap(g => g.sports),
  'Rowing', 'VirtualRow', 'Elliptical', 'StairStepper', 'RockClimbing', 'AlpineSki', 'BackcountrySki', 'NordicSki',
  'Snowboard', 'Snowshoe', 'Kayaking', 'Canoeing', 'StandUpPaddling', 'Surfing', 'Soccer', 'Tennis', 'Pickleball'])];

export const sportLabel = key => GROUPS[key]?.label ?? key.replace(/([a-z])([A-Z])/g, '$1 $2');
export const sportOf = a => a.sport_type || a.type;
export const matchesSport = (selectors, activity) =>
  selectors.some(s => (GROUPS[s] ? GROUPS[s].sports.includes(sportOf(activity)) : s === sportOf(activity)));

const seconds = a => a.moving_time || a.elapsed_time || 0;
export function totals(activities) {
  return activities.reduce((t, a) => ({ seconds: t.seconds + seconds(a), meters: t.meters + (a.distance || 0), count: t.count + 1 }),
    { seconds: 0, meters: 0, count: 0 });
}

/** This week's target, or null if the goal does not apply that week (blank with no default, or 0). */
export function goalTarget(goal, week) {
  const v = goal.overrides?.[week] ?? goal.target;
  return v > 0 ? v : null;
}

/**
 * Targets are stored in seconds (time goals) or meters (distance goals).
 * With goal.minHr set: time goals count only seconds at or above it;
 * distance goals count an activity only if its average HR reaches it.
 */
export function goalProgress(goal, week, activities, plans, hrById = {}) {
  const target = goalTarget(goal, week);
  const field = goal.metric === 'time' ? 'seconds' : 'meters';
  const matched = activities.filter(a => matchesSport(goal.sports, a));
  const noHr = a => (goal.countNoHr === false ? 0 : totals([a])[field]);
  let done = 0, pending = 0;
  for (const a of matched) {
    if (!goal.minHr) done += totals([a])[field];
    else if (goal.metric === 'distance') done += !a.average_heartrate ? noHr(a) : a.average_heartrate >= goal.minHr ? a.distance || 0 : 0;
    else if (!a.has_heartrate) done += noHr(a);
    else if (!hrById[a.id]) pending++;
    else {
      const bins = Object.entries(hrById[a.id].bins);
      done += !bins.length ? noHr(a)
        : Math.min(seconds(a), bins.reduce((s, [bpm, t]) => s + (Number(bpm) >= goal.minHr ? t : 0), 0));
    }
  }
  // A planned session counts toward a goal only if every sport it allows is in the goal.
  const covered = new Set(goal.sports.flatMap(s => GROUPS[s]?.sports ?? [s]));
  const planned = plans.filter(p => (GROUPS[p.sport]?.sports ?? [p.sport]).every(s => covered.has(s)))
    .reduce((sum, p) => sum + (p[field] || 0), 0);
  return { target, done, planned, pending, ratio: target ? done / target : 0, overridden: goal.overrides?.[week] != null };
}

// Which measure a planned session is judged on: time if given, else distance.
const basis = p => (p.seconds > 0 ? 'seconds' : p.meters > 0 ? 'meters' : null);

/**
 * Match planned sessions to activities within one week.
 *  1. Same day + sport: every such activity is attached (so a split recording adds up).
 *  2. Plans still empty take one unused activity of that sport from elsewhere in the week ("moved").
 * Each activity is used at most once.
 */
export function compliance(plans, activities, today) {
  const results = plans.map(plan => ({ plan, matched: [], moved: false }));
  const used = new Set();
  const measure = (list, field) => totals(list)[field];
  const need = r => {
    const f = basis(r.plan);
    return f ? 1 - measure(r.matched, f) / r.plan[f] : (r.matched.length ? 0 : 1);
  };
  const ordered = [...activities].sort((a, b) => seconds(b) - seconds(a));

  for (const a of ordered) {
    const same = results.filter(r => r.plan.date === activityDay(a) && matchesSport([r.plan.sport], a));
    if (!same.length) continue;
    // Exact sport plans win over group plans, then whichever is furthest from done.
    same.sort((x, y) => Number(!!GROUPS[x.plan.sport]) - Number(!!GROUPS[y.plan.sport]) || need(y) - need(x));
    same[0].matched.push(a);
    used.add(a.id);
  }
  for (const r of [...results].sort((a, b) => a.plan.date.localeCompare(b.plan.date))) {
    if (r.matched.length) continue;
    const f = basis(r.plan);
    const free = ordered.filter(a => !used.has(a.id) && matchesSport([r.plan.sport], a));
    if (!free.length) continue;
    if (f) free.sort((a, b) => Math.abs(measure([a], f) - r.plan[f]) - Math.abs(measure([b], f) - r.plan[f]));
    r.matched = [free[0]];
    r.moved = true;
    used.add(free[0].id);
  }

  for (const r of results) {
    const f = basis(r.plan);
    r.ratio = !r.matched.length ? 0 : f ? measure(r.matched, f) / r.plan[f] : 1;
    r.credit = Math.min(1, r.ratio);
    r.due = r.matched.length > 0 || r.plan.date < today;
    if (!r.matched.length) r.status = r.due ? 'missed' : 'upcoming';
    else if (r.ratio >= 0.8 && r.ratio <= 1.2) r.status = 'on-target';
    else r.status = r.ratio > 1.2 ? 'over' : 'under';
  }
  const due = results.filter(r => r.due);
  return {
    results,
    unplanned: activities.filter(a => !used.has(a.id)),
    score: due.length ? due.reduce((s, r) => s + r.credit, 0) / due.length : null,
    due: due.length,
    onTarget: due.filter(r => r.status === 'on-target').length,
  };
}

/** Lower bounds of zones 2-5 in bpm. Placeholders until the user sets their own. */
export const DEFAULT_ZONES = [115, 133, 152, 171];
export const zonesFromMax = max => [0.6, 0.7, 0.8, 0.9].map(p => Math.round(max * p));
export const validZones = z => z.length === 4 && z.every((v, i) => Number.isInteger(v) && v > (i ? z[i - 1] : 0));

/** Seconds spent at each bpm. Gaps over 30 s are treated as pauses. */
export function hrBins(time = [], heartrate = []) {
  const bins = {};
  for (let i = 1; i < Math.min(time.length, heartrate.length); i++) {
    const dt = time[i] - time[i - 1], bpm = Math.round(heartrate[i]);
    if (dt > 0 && dt <= 30 && bpm > 0) bins[bpm] = (bins[bpm] || 0) + dt;
  }
  return bins;
}

export function zoneTotals(activities, hrById, bounds = DEFAULT_ZONES) {
  const total = [0, 0, 0, 0, 0];
  let pending = 0, noHr = 0;
  for (const a of activities) {
    if (!a.has_heartrate) { noHr++; continue; }
    if (!hrById[a.id]) { pending++; continue; }
    const bins = Object.entries(hrById[a.id].bins);
    if (!bins.length) noHr++;
    for (const [bpm, t] of bins) total[bounds.filter(b => Number(bpm) >= b).length] += t;
  }
  return { total, pending, noHr };
}

export const METERS = { km: 1000, mi: 1609.344 };
export const fmtTime = s => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
export const fmtDist = (meters, unit) => `${(meters / METERS[unit]).toFixed(1)} ${unit}`;
