// Strava OAuth + API. Credentials are the user's own API app and never leave this browser except to Strava.
import * as store from './store.js';

const OAUTH = 'https://www.strava.com/oauth';
// Strava offers https://api-v3.strava.com from 4 Jan 2027; change this line to move over.
const API = 'https://www.strava.com/api/v3';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const callbackDomain = () => (globalThis.chrome?.runtime?.id ? `${chrome.runtime.id}.chromiumapp.org` : '(shown when loaded as an extension)');

// Access revoked or invalid: delete tokens and cached Strava data.
const forget = () => store.remove('tokens', 'cache');

async function tokenRequest(params) {
  const res = await fetch(`${OAUTH}/token`, { method: 'POST', body: new URLSearchParams(params) });
  if (params.grant_type === 'refresh_token' && (res.status === 400 || res.status === 401)) await forget();
  if (!res.ok) throw new ApiError(res.status, `Strava sign-in failed (${res.status}). Check the Client ID and Secret.`);
  const t = await res.json();
  await store.set('tokens', { access: t.access_token, refresh: t.refresh_token, expiresAt: t.expires_at });
  return t.access_token;
}

export async function connect(clientId, clientSecret) {
  const state = crypto.randomUUID();
  const url = `${OAUTH}/authorize?` + new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: chrome.identity.getRedirectURL(),
    approval_prompt: 'auto', scope: 'activity:read_all', state,
  });
  const back = new URL(await chrome.identity.launchWebAuthFlow({ url, interactive: true }));
  if (back.searchParams.get('state') !== state) throw new Error('Sign-in response did not match the request.');
  if (back.searchParams.get('error')) throw new Error('Access was not granted.');
  if (!(back.searchParams.get('scope') || '').includes('activity:read')) throw new Error('Activity access is required. Try again and leave it ticked.');
  await tokenRequest({ client_id: clientId, client_secret: clientSecret, code: back.searchParams.get('code'), grant_type: 'authorization_code' });
  await store.set('credentials', { clientId, clientSecret });
}

let refreshing = null; // refresh tokens rotate, so never refresh twice at once
async function accessToken() {
  const tokens = await store.get('tokens');
  if (!tokens) throw new ApiError(401, 'Not connected to Strava.');
  if (tokens.expiresAt * 1000 > Date.now() + 120000) return tokens.access;
  const c = await store.get('credentials');
  refreshing ??= tokenRequest({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: tokens.refresh, grant_type: 'refresh_token' })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function apiGet(path) {
  const res = await fetch(API + path, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (res.status === 401) {
    await forget();
    throw new ApiError(401, 'Strava access has ended. Cached data was deleted. Reconnect in Settings.');
  }
  if (res.status === 429) throw new ApiError(429, 'Strava rate limit reached. Wait 15 minutes (or until tomorrow for the daily limit), then reload.');
  if (!res.ok) throw new ApiError(res.status, `Strava request failed (${res.status}).${res.status === 403 ? ' Check that your API app and subscription are active.' : ''}`);
  return res.json();
}

/** after/before are epoch seconds. Only the fields the planner uses are kept. */
export async function listActivities(after, before) {
  const out = [];
  for (let page = 1; ; page++) {
    const batch = await apiGet(`/athlete/activities?after=${after}&before=${before}&per_page=200&page=${page}`);
    out.push(...batch.map(a => ({
      id: a.id_str ?? String(a.id), name: a.name, sport_type: a.sport_type, type: a.type,
      start_date_local: a.start_date_local, moving_time: a.moving_time, elapsed_time: a.elapsed_time,
      distance: a.distance, has_heartrate: a.has_heartrate, average_heartrate: a.average_heartrate, device_name: a.device_name,
    })));
    if (batch.length < 200) return out;
  }
}

export async function hrStream(id) {
  const s = await apiGet(`/activities/${id}/streams?keys=time,heartrate&key_by_type=true`);
  return { time: s.time?.data ?? [], heartrate: s.heartrate?.data ?? [] };
}

export async function disconnect() {
  const [tokens, c] = [await store.get('tokens'), await store.get('credentials')];
  let revoked = false;
  if (tokens && c) {
    try {
      const res = await fetch(`${OAUTH}/revoke`, {
        method: 'POST',
        headers: { Authorization: 'Basic ' + btoa(`${c.clientId}:${c.clientSecret}`) },
        body: new URLSearchParams({ token: tokens.refresh, token_type_hint: 'refresh_token' }),
      });
      revoked = res.ok;
    } catch { /* local deletion below still happens */ }
  }
  await store.remove('tokens', 'credentials', 'cache');
  return revoked;
}
