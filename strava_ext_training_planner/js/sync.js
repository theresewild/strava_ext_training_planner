// Keeps a short-lived cache of activities (by week) and HR zones.
import * as store from './store.js';
import * as strava from './strava.js';
import { addDays, activityDay, toDate, hrBins } from './logic.js';

const MINUTE = 60000, DAY = 86400000;
const save = async cache => { if (await store.get('tokens')) await store.set('cache', cache); };

export async function loadCache() {
  const cache = store.pruned(await store.get('cache', store.emptyCache()));
  await store.set('cache', cache);
  return cache;
}

/** Fetch any missing/stale weeks. Recent weeks refresh after 15 min, older after 24 h (so deletions show within 48 h). */
export async function ensureWeeks(cache, weeks, today, force = false) {
  const now = Date.now();
  const stale = weeks.filter(w => {
    if (w > today) return false;
    const hit = cache.weeks[w];
    const ttl = addDays(w, 14) > today ? 15 * MINUTE : DAY;
    return force || !hit || now - hit.fetchedAt > ttl;
  }).sort();
  if (!stale.length) return;
  const epoch = key => Math.floor(toDate(key).getTime() / 1000);
  // Pad by a day each side: the API filters on UTC, the calendar uses local dates.
  const all = await strava.listActivities(epoch(addDays(stale[0], -1)), epoch(addDays(stale.at(-1), 8)));
  for (const w of stale) {
    const end = addDays(w, 7);
    const items = all.filter(a => activityDay(a) >= w && activityDay(a) < end);
    cache.weeks[w] = { fetchedAt: now, items };
  }
  await save(cache);
}

/** One API call per activity, newest first. Progress is saved as it goes. */
export async function ensureHr(cache, activities, onProgress) {
  const todo = activities.filter(a => a.has_heartrate && !cache.hr[a.id])
    .sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
  let done = 0;
  try {
    for (const a of todo) {
      let bins = {};
      try {
        const stream = await strava.hrStream(a.id);
        bins = hrBins(stream.time, stream.heartrate);
      } catch (e) { if (e.status !== 404) throw e; }
      cache.hr[a.id] = { fetchedAt: Date.now(), bins };
      onProgress?.(++done, todo.length);
      if (done % 10 === 0) await save(cache);
    }
  } finally {
    if (done) await save(cache);
  }
}
