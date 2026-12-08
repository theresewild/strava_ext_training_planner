# Weekly Training Planner (Chrome / Edge / Brave extension)

Weekly goals, a planning calendar, planned-vs-completed compliance and HR zone charts. No build step, no server.

## Install
1. Unzip. Keep the folder somewhere permanent (moving it changes the extension ID).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, pick the `training-planner` folder.
3. Click the extension icon. Try **demo mode** first: it needs no Strava account.

## Connect Strava
You need an active Strava subscription (required for API access since June 2026).
1. Create an API application at https://www.strava.com/settings/api.
2. Set **Authorization Callback Domain** to the value shown in the planner's Settings tab (`<extension id>.chromiumapp.org`).
3. Paste the Client ID and Secret into Settings and click **Connect with Strava**.

Do not publish or share your Client Secret. It is stored unencrypted in this browser profile.

## How compliance works
- A planned session matches activities of the same sport on the same day (several recordings add up).
- If none, it takes one unused activity of that sport from the same week and is marked "done <day>".
- Ratio = actual ÷ planned time (distance if no time was entered). On target: 80–120%.
- Weekly score = average of each due session's ratio, capped at 100%. Every session weighs the same.
- A session is due once its date has passed or it has a matching activity.

## Goals, zones and groups
- Targets can be set per week in the Goals tab. Blank uses the default; 0 turns the goal off that week.
- Zones are set in Settings and computed from each activity's HR recording, so they can differ slightly from Strava's. Gaps over 30 s count as pauses.
- Minimum HR on a goal: time goals count minutes at or above it; distance goals use the activity's average HR. It does not affect compliance.

## Updating
Replace the files in the same folder, then press reload on the extension's card. Do not press Remove: that deletes your plans.

## Strava rules that shape the design
See https://www.strava.com/legal/api_policy
- Cached Strava data expires within 7 days, so older weeks are re-fetched when viewed. Plans and goals are kept.
- Rate limits (new single-athlete app): 100 reads per 15 min, 1,000 per day. HR data costs one request per activity.
- Sections 5.2 (competing apps) and 5.4 (analytics) are broadly worded. Read them before relying on or sharing this.
- Section 5.3 bans putting Strava data into AI tools. Don't paste real API responses into one when debugging.
- Distributing to others would need a privacy policy, a support contact, and a server to hold the secret.

## Development
`node --test tests/logic.test.mjs`
Sport groups are in `js/logic.js`; the API base URL is in `js/strava.js`.
