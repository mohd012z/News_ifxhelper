/* build-candles.js - real OHLC history for the BBMA chart, from Dukascopy (spot).
 *
 * Why: the BBMA chart previously showed a synthetic sine baseline re-anchored to
 * the live price, so candle SHAPES never matched TradingView. Dukascopy is the
 * same free spot feed TradingView-style platforms use (XAU/USD listed since
 * 2003, ~24k ticks/hour), and dukascopy-node downloads it without any API key.
 *
 * This script builds candles-auto.json (committed + pushed every 30 min by the
 * local poller, GH cron as backup). The CF worker serves it at /api/candles?tf=…
 * (single source of truth, CDN-hosted, no rate limit), so the dashboard charts
 * real bars on every TF.
 *
 * Output shape (worker contract):
 *   { generatedAt, source, instrument, bars: { M5: [{t,o,h,l,c}…], … } }
 *   t = UTC epoch ms, o/h/l/c = bid-based prices (Dukascopy default 'bid').
 *
 * Run: node build-candles.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Contract = require('./lib/spot-candle-contract.cjs');
const { getHistoricalRates, getRealTimeRates } = require('dukascopy-node');

const OUT = path.join(__dirname, 'candles-auto.json');
const INSTRUMENT = 'xauusd';

// Per-TF windows sized for 240 bars + headroom (gold trades ~23h/day, so
// calendar days > needed bars; 2y W1 ≈ 105 bars ≈ a decade of MN1 needs its own).
const RANGES = {
  M1: { tf: 'm1', fromDays: 7, limit: 300 },
  M5: { tf: 'm5', fromDays: 7, limit: 300 },
  M15: { tf: 'm15', fromDays: 8, limit: 240 },
  M30: { tf: 'm30', fromDays: 14, limit: 240 },
  H1: { tf: 'h1', fromDays: 13, limit: 240 },
  H4: { tf: 'h4', fromDays: 45, limit: 240 },
  D1: { tf: 'd1', fromDays: 270, limit: 240 },
  // dukascopy-node v1.51 has no 'w1' timeframe -> resample from d1 (ISO weeks).
  W1: { tf: 'd1', fromDays: 365 * 5, limit: 240, resample: 'w1' },
  MN1: { tf: 'mn1', fromDays: 4380, limit: 240 }
};

function isoDaysAgo(n) {
  return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
}
function isoToday() {
  return new Date(Date.now() + 3600000).toISOString().slice(0, 10); // +1h: `to` is exclusive
}

// Do not splice futures candles into spot history. Source gaps remain explicit.
// ISO-8601 week bucketing (weeks start Monday 00:00 UTC) — same boundaries
// TradingView uses for its W1 chart.
function isoWeekStartMs(ms) {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7; // Mon=0
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - day);
  return d.getTime();
}
function resampleWeekly(bars) {
  const out = [];
  for (const b of bars) {
    const wk = isoWeekStartMs(b.t);
    const last = out[out.length - 1];
    if (last && last.t === wk) {
      if (b.h > last.h) last.h = b.h;
      if (b.l < last.l) last.l = b.l;
      last.c = b.c;
    } else {
      out.push({ t: wk, o: b.o, h: b.h, l: b.l, c: b.c });
    }
  }
  return out;
}

// SPOT_MERGE_START
function mergeProviderBars(history,recent,now,period){
 const all=new Map();
 for(const list of [history,recent]){
  let prior=-Infinity;
  for(const v of list){
   if(!v||![v.t,v.o,v.h,v.l,v.c].every(Number.isFinite)||v.t<=prior||v.t>now||v.t%period!==0||v.l<=0||v.h<v.l||v.o<v.l||v.o>v.h||v.c<v.l||v.c>v.h)throw Error('INVALID_PROVIDER_BAR');
   prior=v.t;all.set(v.t,v);
  }
 }
 const sorted=Array.from(all.values()).sort((x,y)=>x.t-y.t);
 // A later provider candle must exist to infer closure conservatively; never
 // turn the newest potentially forming candle into a closed signal.
 return sorted.map((v,i)=>({...v,closed:i<sorted.length-1&&v.t+period<=now}));
}
// SPOT_MERGE_END
const INTRADAY_MS={m1:60000,m5:300000,m15:900000,m30:1800000,h1:3600000,h4:14400000};
async function fetchTf(tf, fromDays, limit, resample) {
  const rows = await getHistoricalRates({
    instrument: INSTRUMENT,
    dates: { from: isoDaysAgo(fromDays), to: new Date() },
    timeframe: tf,
    priceType: 'bid',
    format: 'array',
    batchSize: 10,
    pauseBetweenBatchesMs: 500,
    retryCount: 4,
    pauseBetweenRetriesMs: 1000,
    failAfterRetryCount: true
  });
  // dukascopy-node candles: [timeMs, open, high, low, close, volume]
  const bars = rows
    .filter((r) => Array.isArray(r) && r.length >= 5 &&
      Number.isFinite(r[0]) && Number.isFinite(r[1]) &&
      Number.isFinite(r[2]) && Number.isFinite(r[3]) && Number.isFinite(r[4]))
    .map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4] }));
  // Strictly-ascending dedupe (Yahoo-style guards apply to the client too).
  const out = [];
  for (const b of bars) {
    const last = out[out.length - 1];
    if (last && b.t <= last.t) continue;
    out.push(b);
  }
  if(INTRADAY_MS[tf]&&!resample){
    let recent=[];
    if(typeof getRealTimeRates==='function'){
      try{const tail=await getRealTimeRates({instrument:INSTRUMENT,timeframe:tf,priceType:'bid',format:'array',last:12});
        if(!Array.isArray(tail))throw Error('INVALID_RECENT_ROWS');
        recent=tail.map(r=>({t:r[0],o:r[1],h:r[2],l:r[3],c:r[4]}));
      }catch(e){console.warn(tf+': recent provider fetch unavailable; historical only');}
    }
    try{return mergeProviderBars(out,recent,Date.now(),INTRADAY_MS[tf]).slice(-limit);}
    catch(e){if(!recent.length)throw e;console.warn(tf+': invalid recent rows; retaining validated historical response');return mergeProviderBars(out,[],Date.now(),INTRADAY_MS[tf]).slice(-limit);}
  }
  const res = resample ? resampleWeekly(out) : out;
  const frame=resample?'W1':tf.toUpperCase();
  return Contract.merge(frame,[],res,Date.now()).slice(-limit);
}

(async () => {
  const started = Date.now();
  const bars = {};
  let failures = 0;
  const frameFetchedAt={},frameErrors={};
  let previous={};try{previous=JSON.parse(fs.readFileSync(OUT,'utf8'));}catch{}
  for (const [key, cfg] of Object.entries(RANGES)) {
    try {
      const got = await fetchTf(cfg.tf, cfg.fromDays, cfg.limit, cfg.resample);
      const now=Date.now();
      const rows=Contract.merge(key,[],got,now);
      if(rows.filter(b=>b.closed).length<Contract.PERIOD[key]+1)throw Error('insufficient closed history');
      bars[key] = rows;
      frameFetchedAt[key]=new Date(now).toISOString();
      console.log(`${key}: ${got.length} bars (last close ${got[got.length - 1].c})`);
    } catch (e) {
      failures++;
      frameErrors[key]=String(e.message);
      try{const prior=Contract.validate(previous,key,Date.now());bars[key]=prior.rows;frameFetchedAt[key]=previous.frameFetchedAt[key];}catch{}
      console.error(`${key}: FAILED — ${e.message}`);
    }
  }
  if (failures===Object.keys(RANGES).length) {
    console.error('all TFs failed; keeping the previous snapshot');
    process.exit(1);
  }
  // Failed TFs remain absent; old mixed-source snapshots are never relabelled.
  const doc = {
    generatedAt: new Date().toISOString(),
    source: 'dukascopy xauusd (bid, spot)',
    schemaVersion: 3,
    provider: 'DUKASCOPY', feedId: 'dukascopy:xauusd:bid', priceBasis: 'BID', instrumentType: 'SPOT',
    instrument: INSTRUMENT,
    note: 'Spot-only; intraday native bars include conservative closed flags; latest available provider candle may be partial or delayed. Session gap completeness not certified.',
    frameFetchedAt, frameErrors, bars
  };
  fs.writeFileSync(OUT+'.tmp', JSON.stringify(doc));
  fs.renameSync(OUT+'.tmp',OUT);
  if(failures)process.exitCode=2;
  console.log(`candles-auto.json written: ${Object.keys(bars).length} TFs, ${fs.statSync(OUT).size} bytes, ${((Date.now() - started) / 1000).toFixed(1)}s, ${failures} failures`);
})().catch((e) => { console.error('build-candles fatal:', e); process.exit(1); });
