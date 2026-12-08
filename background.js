import { purgeCache } from './js/store.js';

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }));

// Enforce the 7-day cache limit even if the dashboard is never reopened.
const schedule = () => chrome.alarms.create('purge', { periodInMinutes: 60 });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(() => { schedule(); purgeCache(); });
chrome.alarms.onAlarm.addListener(() => purgeCache());
