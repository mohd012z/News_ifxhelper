'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');

const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const pwa = fs.readFileSync(path.join(root, 'pwa.js'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'worker', 'index.mjs'), 'utf8');
const wrangler = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
const deploy = fs.readFileSync(path.join(root, '.github', 'workflows', 'deploy-worker.yml'), 'utf8');

assert(app.includes('LIVE_CALENDAR_URLS = ['), 'live calendar source chain missing');
assert(app.includes('https://gentle-violet-4a79.ifxhelper.workers.dev/api/ff-calendar'), 'live Worker calendar endpoint missing');
assert(app.includes('https://nfs.faireconomy.media/ff_calendar_thisweek.json'), 'direct structured-feed fallback missing');
assert(app.includes('setInterval(fetchLiveCalendar, 60000)'), 'live calendar must refresh every 60 seconds');
assert(app.includes('syncProfileVersion: 2'), 'sync profile migration marker missing');
assert(app.includes('remoteMin: "5"'), 'durable remote sync default must be five minutes');
assert(app.includes('fetchLiveCalendarSource(index + 1, errors)'), 'live calendar must fail over to the next source');
assert(app.includes('LIVE_CALENDAR_SOURCE_TIMEOUT_MS = 2500'), 'each live calendar source must have a bounded timeout');
assert(app.includes('Promise.race([request, timeout])'), 'live source timeout must race the network request');
assert(app.includes('controller.abort()'), 'timed-out live source should be aborted when AbortController is available');
assert(app.includes('visibilitychange'), 'live calendar must refresh when app becomes visible');
assert(app.includes('window.addEventListener("focus", fetchLiveCalendar)'), 'live calendar must refresh on focus');
assert(app.includes('sourceClass: "LIVE_CALENDAR_PROXY"'), 'live rows must be labeled by source class');
assert(app.includes('liveGeneratedAt'), 'UI freshness must include live update timestamp');
assert(!app.includes('var today = (T.alerts || {}).today || [];'), 'assistant today alerts must not read the legacy static alert table');
assert(app.includes('var today = calendarAlertRows("today");'), 'assistant today alerts must read the live calendar');
assert(app.includes('function hardRefreshShell()'), 'Reload must use the stale-shell recovery path');
assert(app.includes('searchParams.set("_fresh"'), 'hard refresh must add a cache-busting query');
assert(app.includes('navigator.serviceWorker.getRegistration()'), 'hard refresh must ask the service worker to update before navigation');
assert(app.includes('pivotRealOHLC'), 'classic pivot must compute from the selected timeframe previous completed bar');
assert(app.includes('w1: "W1", mn1: "MN1"'), 'classic pivot must cover W1/MN1 previous completed candles');
assert(!index.includes('id="chart1"'), 'snapshot charts removed from the Charts tab');

const cacheVersion=/const CACHE = "xaudesk-v(\d+)"/.exec(sw); assert(cacheVersion && Number(cacheVersion[1])>=19,'service-worker cache must be v19 or later');
assert(sw.includes('"/lib/bbma-indicators.js"'), 'service worker must treat the indicators lib as volatile (indicator templates)');
assert(sw.includes('"/index.html"') && sw.includes('"/pwa.js"'), 'service worker must network-first the HTML/PWA bootstrap');
assert(sw.includes('"/bbma-news-symbol-advisor-ui.js"') && sw.includes('"/lib/bbma-news-symbol-advisor.js"'), 'service worker must treat the news-symbol-advisor JS as volatile (no stale cache for the recommendation card)');
assert(pwa.includes('register("./sw.js?v='+cacheVersion[1]+'", { updateViaCache: "none" })'), 'PWA registration and cache version must agree');
assert(pwa.includes('reg.update()'), 'PWA must actively check for a newer service worker');
assert(pwa.includes('controllerchange'), 'PWA must react when a newer worker takes control');
assert(sw.includes('contentTypeMismatch'), 'service worker must reject HTML returned for JS/JSON');
assert(sw.includes('Offline asset unavailable'), 'service worker must not use index.html as an asset fallback');

assert(worker.includes('/api/ff-calendar'), 'Worker live calendar route missing');
assert(worker.includes('raw.githubusercontent.com/mohd012z/News_ifxhelper/main/'), 'Worker must proxy current main assets');
assert(worker.includes('no-store, no-cache, must-revalidate'), 'volatile Worker assets must disable stale caching');
assert(worker.includes('"pwa.js"'), 'Worker must treat pwa.js as volatile');
assert(/const WORKER_VERSION = "\d{4}-\d{2}-\d{2}-(live-proxy|candles|fullview|advisor)-v\d+"/.test(worker), 'Worker freshness/version fingerprint missing');
assert(worker.includes('"bbma-fullview.js"'), 'Worker must treat bbma-fullview.js as volatile (no stale cache for the Charts-tab chart)');
assert(worker.includes('?cf_refresh='), 'Worker volatile upstream cache-buster missing');

assert(wrangler.includes('name = "gentle-violet-4a79"'), 'Wrangler worker name must target the existing Worker');
assert(deploy.includes('CLOUDFLARE_API_TOKEN'), 'Cloudflare token secret hook missing');
assert(deploy.includes('CLOUDFLARE_ACCOUNT_ID'), 'Cloudflare account secret hook missing');
assert(deploy.includes('/api/health'), 'post-deploy health verification missing');
assert(deploy.includes('live SHA differs from current main'), 'deploy verification must compare live Cloudflare assets with current main');
assert(deploy.includes("for(const view of ['today','week','month'])"), 'deploy verification must reject the stale Incoming/Past-only shell');
assert(deploy.includes('calendarAlertRows("today")'), 'deploy verification must require live Today alert logic');
assert(deploy.includes('setInterval(fetchLiveCalendar, 60000)'), 'deploy verification must require live calendar polling');
assert(deploy.includes('ref: main'), 'production Worker deploy must always checkout main');
assert(!/^\s{2}push:/m.test(deploy), 'Worker deploy must stay manual until Cloudflare Actions credentials are configured');
assert(deploy.includes('workflow_dispatch: {}'), 'Worker deploy must remain manually runnable once credentials are added');

console.log('Realtime news Worker contract tests passed');
