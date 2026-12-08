import * as L from './logic.js';
import * as store from './store.js';
import * as strava from './strava.js';
import { loadCache, ensureWeeks, ensureHr } from './sync.js';
import { demoData } from './demo.js';

const $ = sel => document.querySelector(sel);
// All text goes in via text nodes, so activity names and notes are never parsed as HTML.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}
const uid = () => crypto.randomUUID();
const today = L.localToday();
const PALETTES = {
  Classic: ['#9aa8bd', '#3d8bd4', '#3aa66a', '#e09b22', '#d1453b'],
  Heat: ['#ffe08a', '#ffb347', '#f77f3a', '#d9432f', '#8f1d2c'],
  Blues: ['#c6dbef', '#93c1e0', '#5a9ecb', '#2c73b3', '#0b4584'],
  'Colorblind-friendly': ['#999999', '#56b4e9', '#009e73', '#e69f00', '#d55e00'],
};
const DEFAULTS = { unit: 'km', weekStartsOn: 1, demo: false, zones: L.DEFAULT_ZONES, zonesSet: false, colors: PALETTES.Classic, groups: [], chartFilter: 'all' };
const state = { tab: 'calendar', week: null, range: 8, goalStart: null, settings: DEFAULTS, connected: false, goals: [], plans: [], cache: store.emptyCache() };

const planKey = () => (state.settings.demo ? 'demo-plans' : 'plans');
const goalKey = () => (state.settings.demo ? 'demo-goals' : 'goals');
const savePlans = () => store.set(planKey(), state.plans);
const saveGoals = () => store.set(goalKey(), state.goals);
const dayName = (key, opts) => L.toDate(key).toLocaleDateString(undefined, { timeZone: 'UTC', ...opts });
const shortDate = key => dayName(key, { month: 'short', day: 'numeric' });
const plansIn = week => state.plans.filter(p => p.date >= week && p.date < L.addDays(week, 7));
const activitiesIn = week => state.cache.weeks[week]?.items ?? [];
const loaded = week => !!state.cache.weeks[week] || week > today;
const pct = x => `${Math.round(x * 100)}%`;
const amount = (metric, v) => (metric === 'time' ? L.fmtTime(v) : L.fmtDist(v, state.settings.unit));
const describe = (seconds, meters) => [seconds ? L.fmtTime(seconds) : null, meters ? L.fmtDist(meters, state.settings.unit) : null].filter(Boolean).join(' · ');

function banner(text = '', error = false) { $('#banner').textContent = text; $('#banner').className = error ? 'error' : ''; }

async function loadData() {
  state.settings = { ...state.settings, ...(await store.get('settings', {})) };
  state.connected = !!(await store.get('tokens'));
  L.setCustomGroups(state.settings.groups);
  state.settings.colors.forEach((c, i) => document.documentElement.style.setProperty(`--z${i + 1}`, c));
  state.week = L.weekStart(state.week ?? today, state.settings.weekStartsOn);
  if (state.settings.demo) {
    const demo = demoData(today, state.settings.weekStartsOn);
    state.cache = demo.cache;
    state.plans = await store.get('demo-plans', demo.plans);
    state.goals = await store.get('demo-goals', demo.goals);
  } else {
    state.cache = await loadCache();
    state.plans = await store.get('plans', []);
    state.goals = await store.get('goals', []);
  }
}

let syncing = false, again = false;
// Goals and settings hold half-typed input, so background syncs don't redraw them.
const refresh = () => { if (!['goals', 'settings'].includes(state.tab)) render(); };
async function sync(force = false) {
  if (state.settings.demo || !state.connected || ['goals', 'settings'].includes(state.tab)) return;
  if (syncing) { again = true; return; }
  syncing = true;
  try {
    const weeks = state.tab === 'charts' ? L.recentWeeks(state.week, state.range) : [state.week];
    banner('Syncing with Strava…');
    await ensureWeeks(state.cache, weeks, today, force);
    refresh();
    // HR data costs one request per activity, so only fetch what is shown or needed by a goal.
    const filter = state.settings.chartFilter;
    const hrGoals = state.goals.filter(g => g.minHr && g.metric === 'time' && L.goalTarget(g, state.week));
    const wanted = weeks.flatMap(activitiesIn).filter(a => (state.tab === 'charts'
      ? filter === 'all' || L.matchesSport([filter], a)
      : hrGoals.some(g => L.matchesSport(g.sports, a))));
    await ensureHr(state.cache, wanted, (n, total) => banner(`Loading heart-rate data ${n}/${total}…`));
    banner();
    refresh();
  } catch (e) {
    banner(e.message, true);
    if (e.status === 401 || e.status === 400) await loadData();
    refresh();
  } finally {
    syncing = false;
    if (again) { again = false; sync(); }
  }
}

/* ---------- dialogs ---------- */
function openDialog(title, body, onSave, extra = []) {
  const d = $('#dialog');
  const form = h('form', { onsubmit: async e => { e.preventDefault(); if ((await onSave(new FormData(form))) !== false) { d.close(); render(); sync(); } } },
    h('h2', {}, title), body,
    h('div', { class: 'toolbar' }, h('button', { class: 'primary', type: 'submit' }, 'Save'), h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), extra));
  d.replaceChildren(form);
  d.showModal();
}
const sportSelect = value => h('select', { name: 'sport' },
  h('optgroup', { label: 'Groups' }, Object.keys(L.GROUPS).map(k => h('option', { value: k, selected: k === value }, L.sportLabel(k)))),
  h('optgroup', { label: 'Single sport' }, L.SPORTS.map(k => h('option', { value: k, selected: k === value }, L.sportLabel(k)))));
const num = (name, value, step = 'any') => h('input', { name, type: 'number', min: 0, step, value: value || '' });

function planDialog(date, plan) {
  const unit = state.settings.unit;
  openDialog(plan ? 'Edit planned session' : 'Plan a session', [
    h('label', {}, 'Date', h('input', { name: 'date', type: 'date', required: true, value: plan?.date ?? date })),
    h('label', {}, 'Sport', sportSelect(plan?.sport ?? 'Run')),
    h('label', {}, 'Duration (minutes)', num('minutes', plan?.seconds && plan.seconds / 60)),
    h('label', {}, `Distance (${unit})`, num('distance', plan?.meters && +(plan.meters / L.METERS[unit]).toFixed(2))),
    h('label', {}, 'Note', h('input', { name: 'note', value: plan?.note ?? '', placeholder: 'e.g. 5 × 1 km at threshold' })),
    h('p', { class: 'muted' }, 'Compliance uses duration if you enter it, otherwise distance.'),
  ], async f => {
    const next = { id: plan?.id ?? uid(), date: f.get('date'), sport: f.get('sport'), seconds: Math.round(Number(f.get('minutes')) * 60),
      meters: Number(f.get('distance')) * L.METERS[unit], note: f.get('note').trim() };
    state.plans = [...state.plans.filter(p => p.id !== next.id), next];
    await savePlans();
  }, plan ? [h('button', { type: 'button', onclick: async () => { state.plans = state.plans.filter(p => p.id !== plan.id); await savePlans(); $('#dialog').close(); render(); } }, 'Delete')] : []);
}

const goalFactor = metric => (metric === 'time' ? 3600 : L.METERS[state.settings.unit]);
const toInput = (metric, v) => (v == null ? '' : +(v / goalFactor(metric)).toFixed(2));
const sportChecks = (keys, chosen) => h('div', { class: 'checks' }, keys.map(k => h('label', {}, h('input', { type: 'checkbox', name: 'sports', value: k, checked: chosen.has(k) }), ' ', L.sportLabel(k))));

function goalDialog(goal) {
  const unit = state.settings.unit;
  const chosen = new Set(goal?.sports ?? []);
  const override = goal?.overrides?.[state.week];
  openDialog(goal ? 'Edit goal' : 'New goal', [
    h('label', {}, 'Name', h('input', { name: 'name', required: true, value: goal?.name ?? '' })),
    h('label', {}, 'Measure', h('select', { name: 'metric' }, h('option', { value: 'time', selected: goal?.metric !== 'distance' }, 'Time (hours)'), h('option', { value: 'distance', selected: goal?.metric === 'distance' }, `Distance (${unit})`))),
    h('label', {}, 'Default weekly target (leave blank to set each week yourself)', num('target', goal ? toInput(goal.metric, goal.target) : '')),
    h('label', {}, `Target for the week of ${shortDate(state.week)} only (optional)`, num('override', goal ? toInput(goal.metric, override) : '')),
    h('label', {}, 'Minimum heart rate, bpm (optional)', num('minHr', goal?.minHr, 1)),
    h('p', { class: 'muted' }, 'Time goals count only the minutes at or above it. Distance goals count an activity only if its average HR reaches it.'),
    h('label', {}, h('input', { type: 'checkbox', name: 'countNoHr', checked: goal?.countNoHr !== false }), ' With a minimum set, still count activities that have no HR data'),
    h('p', {}, 'Sport groups'), sportChecks(Object.keys(L.GROUPS), chosen),
    h('details', {}, h('summary', {}, 'Individual sports'), sportChecks(L.SPORTS, chosen)),
  ], async f => {
    const sports = f.getAll('sports');
    if (!sports.length) { alert('Pick at least one sport or group.'); return false; }
    const metric = f.get('metric'), factor = goalFactor(metric);
    // Per-week targets are in the old measure's units, so drop them if the measure changes.
    const overrides = goal && goal.metric === metric ? { ...goal.overrides } : {};
    if (f.get('override') !== '') overrides[state.week] = Number(f.get('override')) * factor; else delete overrides[state.week];
    const next = { id: goal?.id ?? uid(), name: f.get('name').trim(), metric, sports, overrides,
      target: Number(f.get('target')) > 0 ? Number(f.get('target')) * factor : null,
      minHr: Number(f.get('minHr')) || null, countNoHr: f.has('countNoHr') };
    state.goals = goal ? state.goals.map(g => (g.id === goal.id ? next : g)) : [...state.goals, next];
    await saveGoals();
  });
}

/* ---------- calendar ---------- */
function weekNav() {
  const go = w => { state.week = w; render(); sync(); };
  return [
    h('button', { onclick: () => go(L.addDays(state.week, -7)), 'aria-label': 'Previous week' }, '‹'),
    h('button', { onclick: () => go(L.weekStart(today, state.settings.weekStartsOn)) }, 'This week'),
    h('button', { onclick: () => go(L.addDays(state.week, 7)), 'aria-label': 'Next week' }, '›'),
    h('h2', {}, `${shortDate(state.week)} – ${shortDate(L.addDays(state.week, 6))}, ${state.week.slice(0, 4)}`),
  ];
}

function goalCards(activities, plans) {
  return state.goals.filter(g => L.goalTarget(g, state.week)).map(g => {
    const p = L.goalProgress(g, state.week, activities, plans, state.cache.hr);
    return h('div', { class: 'card goal' },
      h('strong', {}, g.name), p.overridden ? h('span', { class: 'muted' }, ' (this week’s target)') : null,
      h('div', { class: 'bar' }, h('i', { class: p.ratio >= 1 ? 'met' : '', style: `width:${Math.min(100, p.ratio * 100)}%` })),
      h('div', {}, `${amount(g.metric, p.done)} of ${amount(g.metric, p.target)} (${pct(p.ratio)})`),
      h('div', { class: 'muted' }, `Planned: ${amount(g.metric, p.planned)}`),
      g.minHr ? h('div', { class: 'muted' }, `${g.metric === 'time' ? 'Counting time' : 'Counting activities averaging'} at or above ${g.minHr} bpm`) : null,
      p.pending ? h('div', { class: 'muted' }, `HR data not loaded for ${p.pending} activities`) : null);
  });
}

async function copyLastWeek() {
  const prev = plansIn(L.addDays(state.week, -7));
  if (!prev.length) return banner('Last week has no planned sessions to copy.');
  if (plansIn(state.week).length && !confirm('This week already has sessions. Add last week’s as well?')) return;
  state.plans.push(...prev.map(p => ({ ...p, id: uid(), date: L.addDays(p.date, 7) })));
  await savePlans();
  render();
}

function calendarView() {
  const activities = activitiesIn(state.week), plans = plansIn(state.week), known = loaded(state.week);
  // Without activity data nothing can be called "missed".
  const c = L.compliance(plans, activities, known ? today : '0000-00-00');
  const planned = plans.reduce((t, p) => ({ s: t.s + p.seconds, m: t.m + p.meters }), { s: 0, m: 0 });
  const done = L.totals(activities);
  const matchedIds = new Map(c.results.flatMap(r => r.matched.map(a => [a.id, r])));
  const labels = { 'on-target': 'On target', under: 'Under', over: 'Over', missed: 'Missed', upcoming: 'Planned' };
  return [
    h('div', { class: 'toolbar' }, weekNav(),
      h('button', { onclick: copyLastWeek }, 'Copy last week’s plan'),
      state.connected && !state.settings.demo ? h('button', { onclick: () => sync(true) }, 'Refresh') : null),
    h('div', { class: 'cards' },
      h('div', { class: 'card' }, h('strong', {}, 'Compliance'),
        h('div', { class: 'big', id: 'score' }, known && c.score != null ? pct(c.score) : '–'),
        h('div', { class: 'muted' }, !known ? 'Activities not loaded' : c.due ? `${c.onTarget} of ${c.due} due sessions on target` : 'Nothing due yet'),
        h('div', { class: 'muted' }, `${c.unplanned.length} unplanned activities`)),
      h('div', { class: 'card' }, h('strong', {}, 'Planned vs. completed'),
        h('div', {}, `Time: ${L.fmtTime(done.seconds)} of ${L.fmtTime(planned.s)} planned`),
        h('div', {}, `Distance: ${L.fmtDist(done.meters, state.settings.unit)} of ${L.fmtDist(planned.m, state.settings.unit)} planned`),
        h('div', { class: 'muted' }, 'Totals include unplanned activities')),
      goalCards(activities, plans)),
    h('div', { class: 'week' }, L.weekDays(state.week).map(day => h('div', { class: `day${day === today ? ' today' : ''}` },
      h('strong', {}, dayName(day, { weekday: 'short', day: 'numeric' })),
      c.results.filter(r => r.plan.date === day).map(r => h('button', { class: `item ${r.status}`, onclick: () => planDialog(day, r.plan) },
        h('div', {}, L.sportLabel(r.plan.sport)),
        h('div', { class: 'muted' }, describe(r.plan.seconds, r.plan.meters)),
        r.plan.note ? h('div', { class: 'muted' }, r.plan.note) : null,
        h('div', {}, `${labels[r.status]}${r.matched.length ? ` ${pct(r.ratio)}` : ''}${r.moved ? ` (done ${r.matched.map(a => dayName(L.activityDay(a), { weekday: 'short' })).join()})` : ''}`))),
      activities.filter(a => L.activityDay(a) === day).map(a => h('a', { class: 'item activity', href: state.settings.demo ? null : `https://www.strava.com/activities/${a.id}`, target: '_blank', rel: 'noopener' },
        h('div', {}, `✓ ${a.name}`),
        h('div', { class: 'muted' }, describe(a.moving_time || a.elapsed_time, a.distance)),
        h('div', { class: 'muted' }, matchedIds.has(a.id) ? L.sportLabel(L.sportOf(a)) : `${L.sportLabel(L.sportOf(a))} · unplanned`))),
      h('button', { class: 'add', onclick: () => planDialog(day) }, '+ Plan')))),
  ];
}

/* ---------- charts ---------- */
const ZONES = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5'];
const sumOf = list => list.reduce((a, b) => a + b, 0);
const zoneRanges = () => { const z = state.settings.zones; return [`<${z[0]}`, `${z[0]}–${z[1] - 1}`, `${z[1]}–${z[2] - 1}`, `${z[2]}–${z[3] - 1}`, `${z[3]}+`]; };
const legend = () => h('div', { class: 'legend' }, ZONES.map((z, i) => h('span', { style: `--c:var(--z${i + 1})` }, `${z} ${zoneRanges()[i]} bpm`)));
const zoneTable = rows => h('div', { class: 'scroll' }, h('table', {},
  h('tr', {}, h('th', {}, ''), ZONES.map(z => h('th', {}, z))),
  rows.map(([label, total]) => h('tr', {}, h('td', {}, label), total.map(s => h('td', {}, s ? L.fmtTime(s) : '–'))))));

/** columns: [{ label, total: seconds per zone, note }] */
function stackedBars(columns) {
  const hours = Math.max(1, Math.ceil(Math.max(0, ...columns.map(c => sumOf(c.total))) / 3600));
  const step = Math.ceil(hours / 5), top = Math.ceil(hours / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  return h('div', { class: 'scroll' }, h('div', { class: 'vchart', style: `min-width:${columns.length * 56 + 40}px` },
    h('div', { class: 'axis' }, ticks.map(t => h('span', { style: `bottom:${t / top * 100}%` }, `${t}h`))),
    columns.map(c => {
      const sum = sumOf(c.total);
      return h('div', { class: 'col' },
        h('div', { class: 'plot' }, ticks.map(t => h('hr', { style: `bottom:${t / top * 100}%` })),
          h('div', { class: 'vstack', style: `height:${sum / (top * 3600) * 100}%` },
            c.total.map((s, i) => (s ? h('i', { style: `flex:${s} 0 0;background:var(--z${i + 1})`, title: `${c.label} ${ZONES[i]}: ${L.fmtTime(s)} (${pct(s / sum)})` }) : null)))),
        h('div', {}, c.label),
        h('div', { class: 'muted' }, c.note ?? L.fmtTime(sum)));
    })));
}

function filterSelect() {
  const opt = k => h('option', { value: k, selected: k === state.settings.chartFilter }, k === 'all' ? 'All activities' : L.sportLabel(k));
  return h('select', { 'aria-label': 'Activities shown', id: 'filter', onchange: async e => { await saveSettings({ chartFilter: e.target.value }); sync(); } },
    opt('all'), h('optgroup', { label: 'Groups' }, Object.keys(L.GROUPS).map(opt)), h('optgroup', { label: 'Single sport' }, L.SPORTS.map(opt)));
}

function chartsView() {
  const weeks = L.recentWeeks(state.week, state.range), { zones, chartFilter } = state.settings;
  const shown = w => activitiesIn(w).filter(a => chartFilter === 'all' || L.matchesSport([chartFilter], a));
  const byWeek = weeks.map(w => ({ w, ...L.zoneTotals(shown(w), state.cache.hr, zones), c: L.compliance(plansIn(w), activitiesIn(w), today) }));
  const pending = sumOf(byWeek.map(x => x.pending)), noHr = sumOf(byWeek.map(x => x.noHr));
  const selected = shown(state.week).sort((a, b) => a.start_date_local.localeCompare(b.start_date_local));
  const rows = selected.map(a => ({ a, ...L.zoneTotals([a], state.cache.hr, zones) }));
  const label = a => `${dayName(L.activityDay(a), { weekday: 'short' })} · ${a.name}`;
  const maxAct = Math.max(1, ...rows.map(r => sumOf(r.total)));
  return [
    h('div', { class: 'toolbar' }, weekNav(), filterSelect(),
      h('select', { 'aria-label': 'Weeks shown', onchange: e => { state.range = Number(e.target.value); render(); sync(); } },
        [4, 8, 12].map(n => h('option', { value: n, selected: n === state.range }, `Last ${n} weeks`)))),
    state.settings.zonesSet ? null : h('div', { class: 'card' }, 'These charts use placeholder zones. Set your own in Settings.'),
    h('div', { class: 'card' }, h('h2', {}, 'Time in HR zone by week'), legend(),
      stackedBars(byWeek.map(x => ({ label: shortDate(x.w), total: x.total, note: loaded(x.w) ? undefined : 'not loaded' }))),
      h('p', { class: 'muted' }, `${noHr} activities have no heart-rate data and are left out.${pending ? ` HR data for ${pending} activities is not loaded yet.` : ''}`),
      h('details', {}, h('summary', {}, 'Show numbers'), zoneTable(byWeek.map(x => [shortDate(x.w), x.total])))),
    h('div', { class: 'card' }, h('h2', {}, `By activity, week of ${shortDate(state.week)}`), legend(),
      rows.length ? rows.map(r => h('div', { class: 'chart-row' }, h('span', {}, label(r.a)),
        h('div', { class: 'stack' }, r.total.map((s, i) => h('i', { style: `width:${s / maxAct * 100}%;background:var(--z${i + 1})`, title: `${ZONES[i]}: ${L.fmtTime(s)}` }))),
        h('span', { class: 'muted' }, r.noHr ? 'no HR' : r.pending ? 'not loaded' : L.fmtTime(sumOf(r.total)))))
        : h('p', { class: 'muted' }, 'No matching activities this week.'),
      rows.length ? h('details', {}, h('summary', {}, 'Show numbers'), zoneTable(rows.map(r => [label(r.a), r.total]))) : null),
    h('div', { class: 'card' }, h('h2', {}, 'Compliance by week (all activities)'),
      byWeek.map(x => {
        const ok = loaded(x.w) && x.c.score != null;
        return h('div', { class: 'chart-row' }, h('span', {}, shortDate(x.w)),
          h('div', { class: 'bar' }, h('i', { class: ok && Math.round(x.c.score * 100) >= 80 ? 'met' : '', style: `width:${ok ? x.c.score * 100 : 0}%` })),
          h('span', { class: 'muted' }, ok ? pct(x.c.score) : 'no data'));
      })),
  ];
}

/* ---------- goals & settings ---------- */
function weeklyTargets() {
  const start = state.goalStart ?? L.weekStart(today, state.settings.weekStartsOn);
  const weeks = Array.from({ length: 12 }, (_, i) => L.addDays(start, i * 7));
  const move = n => { state.goalStart = L.addDays(start, n * 7); render(); };
  const cell = (g, w) => h('td', {}, h('input', { type: 'number', min: 0, step: 'any', class: 'target', 'data-goal': g.id, 'data-week': w,
    'aria-label': `${g.name}, week of ${shortDate(w)}`, value: toInput(g.metric, g.overrides?.[w]), placeholder: g.target ? toInput(g.metric, g.target) : '–',
    onchange: async e => {
      g.overrides ??= {};
      if (e.target.value === '') delete g.overrides[w]; else g.overrides[w] = Math.max(0, Number(e.target.value)) * goalFactor(g.metric);
      await saveGoals();
      banner(`Saved ${g.name} for the week of ${shortDate(w)}.`);
    } }));
  return h('div', { class: 'card' }, h('h2', {}, 'Targets by week'),
    h('p', { class: 'muted' }, 'Type a target for any week. Blank uses the default (shown in grey); 0 turns the goal off that week.'),
    h('div', { class: 'toolbar' }, h('button', { onclick: () => move(-4) }, '‹ Earlier'),
      h('button', { onclick: () => { state.goalStart = null; render(); } }, 'From this week'), h('button', { onclick: () => move(4) }, 'Later ›')),
    h('div', { class: 'scroll' }, h('table', {},
      h('tr', {}, h('th', {}, 'Week of'), state.goals.map(g => h('th', {}, `${g.name} (${g.metric === 'time' ? 'hours' : state.settings.unit})`))),
      weeks.map(w => h('tr', {}, h('td', {}, `${shortDate(w)}, ${w.slice(0, 4)}`), state.goals.map(g => cell(g, w)))))));
}

function goalsView() {
  return [
    h('div', { class: 'toolbar' }, h('button', { class: 'primary', onclick: () => goalDialog() }, 'New goal')),
    state.goals.length ? weeklyTargets() : h('p', {}, 'No goals yet. A goal can cover one sport or any mix of sports, measured in time or distance.'),
    state.goals.map(g => h('div', { class: 'card' },
      h('strong', {}, g.name), h('div', {}, g.target ? `${amount(g.metric, g.target)} per week by default` : 'Set week by week'),
      h('div', { class: 'muted' }, g.sports.map(L.sportLabel).join(', ') + (g.minHr ? ` · minimum ${g.minHr} bpm` : '')),
      h('div', { class: 'toolbar' }, h('button', { onclick: () => goalDialog(g) }, 'Edit'),
        h('button', { onclick: async () => { if (!confirm(`Delete “${g.name}”?`)) return; state.goals = state.goals.filter(x => x.id !== g.id); await saveGoals(); render(); } }, 'Delete')))),
  ];
}

function zoneSettings() {
  const inputs = state.settings.zones.map((v, i) => h('input', { name: `z${i}`, type: 'number', min: 1, step: 1, required: true, value: v }));
  const max = h('input', { type: 'number', min: 100, max: 250, id: 'maxhr' });
  return h('form', { class: 'card', id: 'zones', onsubmit: async e => {
    e.preventDefault();
    const zones = inputs.map(i => Number(i.value));
    if (!L.validZones(zones)) return banner('Each zone must start higher than the one before it.', true);
    await saveSettings({ zones, zonesSet: true });
    banner('Heart-rate zones saved.');
  } },
    h('h2', {}, 'Heart-rate zones'),
    h('p', { class: 'muted' }, 'Enter the lowest bpm of each zone. Zone 1 is everything below zone 2.'),
    inputs.map((input, i) => h('label', {}, `Zone ${i + 2} starts at`, input)),
    h('label', {}, 'Or fill from max HR (60/70/80/90%), then save', max),
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', onclick: () => { if (max.value) L.zonesFromMax(Number(max.value)).forEach((v, i) => { inputs[i].value = v; }); } }, 'Fill'),
      h('button', { class: 'primary', type: 'submit' }, 'Save zones')));
}

function colorSettings() {
  const { colors } = state.settings;
  return h('div', { class: 'card' }, h('h2', {}, 'Zone colors'),
    h('div', { class: 'toolbar' }, Object.entries(PALETTES).map(([name, set]) => h('button', { onclick: () => saveSettings({ colors: [...set] }) }, name))),
    h('div', { class: 'toolbar' }, colors.map((c, i) => h('label', {}, `Z${i + 1}`, h('input', { type: 'color', value: c,
      onchange: e => saveSettings({ colors: colors.map((old, j) => (j === i ? e.target.value : old)) }) })))));
}

function groupDialog(group) {
  openDialog(group ? 'Edit group' : 'New activity group', [
    h('label', {}, 'Name', h('input', { name: 'name', required: true, value: group?.name ?? '' })),
    sportChecks(L.SPORTS, new Set(group?.sports ?? [])),
  ], async f => {
    const sports = f.getAll('sports');
    if (!sports.length) { alert('Pick at least one sport.'); return false; }
    const next = { id: group?.id ?? uid(), name: f.get('name').trim(), sports };
    await saveSettings({ groups: [...state.settings.groups.filter(g => g.id !== next.id), next] });
  });
}

function groupSettings() {
  return h('div', { class: 'card' }, h('h2', {}, 'Activity groups'),
    h('p', { class: 'muted' }, '“All cardio” and the other built-in groups are always available. Add your own to use in charts, goals and plans.'),
    state.settings.groups.map(g => h('div', { class: 'toolbar' }, h('strong', {}, g.name), h('span', { class: 'muted' }, g.sports.map(L.sportLabel).join(', ')),
      h('button', { onclick: () => groupDialog(g) }, 'Edit'),
      h('button', { onclick: async () => {
        const key = `custom:${g.id}`;
        const keys = ['plans', 'goals', 'demo-plans', 'demo-goals'];
        const saved = await Promise.all(keys.map(k => store.get(k, [])));
        if (saved.flat().some(x => x.sport === key || x.sports?.includes(key))) return banner(`“${g.name}” is used by a goal or planned session. Change those first.`, true);
        await saveSettings({ groups: state.settings.groups.filter(x => x.id !== g.id), chartFilter: state.settings.chartFilter === key ? 'all' : state.settings.chartFilter });
      } }, 'Delete'))),
    h('button', { onclick: () => groupDialog() }, 'New group'));
}

async function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  await store.set('settings', state.settings);
  const cache = state.cache;
  await loadData();
  // Keep the in-memory cache so a sync already running isn't thrown away.
  if (!('demo' in patch) && !('weekStartsOn' in patch) && !state.settings.demo) state.cache = cache;
  render();
}

function exportBackup() {
  const blob = new Blob([JSON.stringify({ plans: state.plans, goals: state.goals, groups: state.settings.groups, zones: state.settings.zones, zonesSet: state.settings.zonesSet, colors: state.settings.colors }, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `training-plan-${today}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
}
async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    const validPlan = p => p.id && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && typeof p.sport === 'string' && Number.isFinite(p.seconds) && Number.isFinite(p.meters);
    const validGoal = g => g.id && Array.isArray(g.sports) && ['time', 'distance'].includes(g.metric) && (g.target == null || g.target > 0);
    if (!data.plans.every(validPlan) || !data.goals.every(validGoal)) throw new Error();
    if (!confirm('Replace your current plans and goals with this backup?')) return;
    state.plans = data.plans; state.goals = data.goals;
    await savePlans(); await saveGoals();
    const extra = {};
    if (Array.isArray(data.groups) && data.groups.every(g => g.id && g.name && Array.isArray(g.sports))) extra.groups = data.groups;
    if (Array.isArray(data.zones) && L.validZones(data.zones)) Object.assign(extra, { zones: data.zones, zonesSet: !!data.zonesSet });
    if (Array.isArray(data.colors) && data.colors.length === 5 && data.colors.every(c => /^#[0-9a-f]{6}$/i.test(c))) extra.colors = data.colors;
    await saveSettings(extra);
    banner('Backup imported.');
  } catch { banner('That file is not a valid planner backup.', true); }
}

function settingsView() {
  const s = state.settings;
  const connectForm = h('form', { onsubmit: async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await strava.connect(f.get('id').trim(), f.get('secret').trim());
      await saveSettings({ demo: false });
      state.tab = 'calendar'; render(); sync(true);
    } catch (err) { banner(err.message, true); }
  } },
    h('ol', {},
      h('li', {}, 'Create an API application at ', h('a', { href: 'https://www.strava.com/settings/api', target: '_blank', rel: 'noopener' }, 'strava.com/settings/api'), ' (needs a Strava subscription).'),
      h('li', {}, 'Set “Authorization Callback Domain” to ', h('code', {}, strava.callbackDomain())),
      h('li', {}, 'Paste the Client ID and Client Secret below.')),
    h('label', {}, 'Client ID', h('input', { name: 'id', required: true, inputmode: 'numeric' })),
    h('label', {}, 'Client Secret', h('input', { name: 'secret', type: 'password', required: true })),
    h('p', { class: 'muted' }, 'Reads your activities (including private ones) and their heart-rate recordings. Everything stays in this browser; Strava data is cached for under 7 days. Disconnect at any time to revoke access and delete it.'),
    h('button', { class: 'primary', type: 'submit', disabled: !globalThis.chrome?.identity }, 'Connect with Strava'));
  return [
    h('div', { class: 'card' }, h('h2', {}, 'Strava connection'),
      state.connected ? [h('p', {}, 'Connected.'), h('button', { onclick: async () => {
        if (!confirm('Revoke access and delete cached Strava data? Your plans and goals are kept.')) return;
        const revoked = await strava.disconnect();
        await loadData(); render();
        banner(revoked ? 'Disconnected. Cached Strava data deleted.' : 'Cached data deleted, but revoking failed. Remove the app at strava.com/settings/apps.', !revoked);
      } }, 'Disconnect')] : connectForm),
    h('div', { class: 'card' }, h('h2', {}, 'Preferences'),
      h('label', {}, 'Distance unit', h('select', { onchange: e => saveSettings({ unit: e.target.value }) }, ['km', 'mi'].map(u => h('option', { value: u, selected: s.unit === u }, u)))),
      h('label', {}, 'Week starts on', h('select', { onchange: e => saveSettings({ weekStartsOn: Number(e.target.value) }) }, [[1, 'Monday'], [0, 'Sunday']].map(([v, n]) => h('option', { value: v, selected: s.weekStartsOn === v }, n)))),
      h('p', { class: 'muted' }, 'Changing the week start stops existing per-week goal targets from applying.'),
      h('label', {}, h('input', { type: 'checkbox', checked: s.demo, onchange: e => saveSettings({ demo: e.target.checked }) }), ' Demo mode (invented data, kept separate from yours)')),
    zoneSettings(),
    colorSettings(),
    groupSettings(),
    h('div', { class: 'card' }, h('h2', {}, 'Back up plans, goals and preferences'),
      h('div', { class: 'toolbar' }, h('button', { onclick: exportBackup }, 'Export'),
        h('label', {}, 'Import ', h('input', { type: 'file', accept: '.json,application/json', onchange: e => e.target.files[0] && importBackup(e.target.files[0]) })))),
  ];
}

/* ---------- shell ---------- */
const VIEWS = { calendar: calendarView, charts: chartsView, goals: goalsView, settings: settingsView };
function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  const intro = !state.connected && !state.settings.demo && state.tab !== 'settings'
    ? h('div', { class: 'card' }, 'Not connected to Strava. You can plan now, or ',
      h('button', { onclick: () => { state.tab = 'settings'; render(); } }, 'connect your account'), ' or ',
      h('button', { onclick: () => saveSettings({ demo: true }) }, 'try demo mode')) : null;
  const demo = state.settings.demo ? h('div', { class: 'card' }, 'Demo mode: everything shown is invented. ', h('button', { onclick: () => saveSettings({ demo: false }) }, 'Exit demo')) : null;
  $('#view').replaceChildren(...[intro, demo, VIEWS[state.tab]()].flat(2).filter(Boolean));
  const shown = state.tab === 'charts' ? L.recentWeeks(state.week, state.range) : [state.week];
  $('#attribution').textContent = shown.flatMap(activitiesIn).some(a => /garmin/i.test(a.device_name ?? '')) ? 'Includes data recorded on Garmin devices.' : '';
}

document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => { state.tab = b.dataset.tab; banner(); render(); sync(); }));
await loadData();
render();
sync();
