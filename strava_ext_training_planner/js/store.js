// chrome.storage.local when running as an extension, localStorage otherwise (demo preview).
const ext = globalThis.chrome?.storage?.local;
export const MAX_CACHE_AGE = 7 * 86400000 - 3600000; // purge an hour before Strava's 7-day limit

export async function get(key, fallback) {
  if (ext) return (await ext.get(key))[key] ?? fallback;
  const raw = localStorage.getItem(key);
  return raw ? JSON.parse(raw) : fallback;
}
export async function set(key, value) {
  if (ext) return ext.set({ [key]: value });
  localStorage.setItem(key, JSON.stringify(value));
}
export async function remove(...keys) {
  if (ext) return ext.remove(keys);
  keys.forEach(k => localStorage.removeItem(k));
}

export const emptyCache = () => ({ v: 2, weeks: {}, hr: {} });
export function pruned(cache, now = Date.now()) {
  if (cache.v !== 2) return emptyCache(); // older layout: download again
  const fresh = obj => Object.fromEntries(Object.entries(obj).filter(([, v]) => now - v.fetchedAt < MAX_CACHE_AGE));
  return { v: 2, weeks: fresh(cache.weeks), hr: fresh(cache.hr) };
}
export async function purgeCache() {
  await set('cache', pruned(await get('cache', emptyCache())));
}
