import Contract from "../lib/spot-candle-contract.cjs";
import {getOandaCandles} from "../lib/oanda-candle-feed.mjs";
const RAW_BASE = "https://raw.githubusercontent.com/mohd012z/News_ifxhelper/main/";
const FF_WEEK = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const WORKER_VERSION = "2026-12-05-candles-v19";
const YAHOO_BASE = "https://query1.finance.yahoo.com/v8/finance/chart/";
const YAHOO_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8"
};

const VOLATILE = new Set([
  "index.html", "pwa.js", "app.js", "news-auto.js", "data-manifest.json",
  "xauusd-data.js", "macro-auto.js", "atr.js", "sw.js",
  "bbma-fullview.js", "bbma-camarilla-ui.js", "pivots.js", "lib/bbma-supply-demand.js", "lib/bbma-indicators.js", "candles-auto.json",
  "lib/elliott-wave.js",
  "bbma-runtime.js", "bbma-chart-lwc.js", "bbma-dashboard-ui.js",
  "lib/bbma-news-symbol-advisor.js", "bbma-news-symbol-advisor-ui.js",
  "bbma-router-fix.js", "bbma-link.js"
]);

function ext(path) {
  const m = /\.[A-Za-z0-9]+$/.exec(path);
  return m ? m[0].toLowerCase() : "";
}

function cleanPath(pathname) {
  let p = decodeURIComponent(pathname || "/").replace(/^\/+/, "");
  if (!p) return "index.html";
  if (p.includes("..") || p.includes("\\") || p.includes("\0")) return null;
  return p;
}

function headersFor(path, upstream) {
  // GitHub raw (and the jsDelivr mirror) stamp every object with
  //   content-security-policy: default-src 'none'; style-src 'unsafe-inline'; sandbox
  // For an app that loads external <script> files, default-src 'none' (no
  // script-src) BLOCKS every external script -> the dashboard renders empty.
  // So never forward upstream CSP / encoding / GH-meta headers: the body is
  // already decoded by fetch(), and our own headers below are authoritative.
  const h = new Headers();
  for (const [k, v] of upstream.headers) {
    const lk = k.toLowerCase();
    if (lk === "content-security-policy" ||
        lk === "content-security-policy-report-only" ||
        lk === "content-encoding" ||
        lk === "content-length" ||
        lk === "etag" ||
        lk === "age" ||
        lk === "report-to" ||
        lk === "x-content-type-options") continue;
    h.set(k, v);
  }
  const type = MIME[ext(path)];
  if (type) h.set("Content-Type", type);
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-IFXHelper-Worker-Version", WORKER_VERSION);
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Vary", "Origin");
  if (VOLATILE.has(path) || path.startsWith("data/")) {
    h.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    h.set("Pragma", "no-cache");
    h.set("Expires", "0");
  } else {
    h.set("Cache-Control", "public, max-age=300, s-maxage=300");
  }
  return h;
}

async function fetchRaw(path) {
  const volatile = VOLATILE.has(path) || path.startsWith("data/");
  const refresh = volatile ? "?cf_refresh=" + Math.floor(Date.now() / 60000) : "";
  // Primary: raw.githubusercontent (fast, cache-busted for volatile files).
  const target = RAW_BASE + path.split("/").map(encodeURIComponent).join("/") + refresh;
  let upstream = await fetch(target, {
    cache: "no-store"
  });
  // 404 = genuinely missing -> keep it (the caller maps extensionless 404 to index.html).
  if (upstream.status !== 404 && !upstream.ok) {
    // 5xx (e.g. CF edge 1101 resolving raw.githubusercontent) or 429: fall back to
    // the jsDelivr GitHub mirror (Cloudflare-hosted, resilient to the same DNS issue).
    try {
      const fb = await fetch(
        "https://cdn.jsdelivr.net/gh/mohd012z/News_ifxhelper@main/" + path.split("/").map(encodeURIComponent).join("/") + refresh,
        { cache: "no-store" }
      );
      if (fb.ok) {
        upstream = fb;
      } else if (fb.status !== 404) {
        upstream = fb; // prefer the freshest upstream signal
      }
    } catch (e) { /* keep the primary upstream as best-effort */ }
  }
  return upstream;
}

// Extract window.NEWS_AUTO.calendarAll from a news-auto.js bundle via
// string-aware brace matching (the file has JS after the JSON object, so a
// naive /{[\s\S]*}$/ regex over-reaches). Returns the row array or null.
function extractCalendarAll(text) {
  const marker = "window.NEWS_AUTO = {";
  const i = text.indexOf(marker);
  if (i < 0) return null;
  const start = text.indexOf("{", i);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false, q = "";
  for (let j = start; j < text.length; j++) {
    const c = text[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === q) inStr = false;
      continue;
    }
    if (c === '"' || c === "'") { inStr = true; q = c; }
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try {
          const data = JSON.parse(text.slice(start, j + 1));
          return Array.isArray(data.calendarAll) ? data.calendarAll : null;
        } catch (e) { return null; }
      }
    }
  }
  return null;
}

async function liveCalendar() {
  const upstream = await fetch(FF_WEEK, {
    cache: "no-store"
  });
  if (!upstream.ok) {
    // ForexFactory flaky/down (429 rate-limit, 1101, 5xx): fall back to the repo's
    // freshly-generated calendar (news-auto.js calendarAll) so the route never 500s.
    try {
      const fb = await fetchRaw("news-auto.js");
      if (fb.ok) {
        const text = await fb.text();
        const rows = extractCalendarAll(text);
        if (rows) {
          return new Response(JSON.stringify({
            fetchedAt: new Date().toISOString(),
            source: "repo news-auto.js calendarAll (ForexFactory fallback)",
            upstreamStatus: upstream.status,
            events: rows
          }), {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "public, max-age=10, s-maxage=20, stale-while-revalidate=10",
              "Access-Control-Allow-Origin": "*",
              "X-Content-Type-Options": "nosniff"
            }
          });
        }
      }
    } catch (e) { /* fall through to the 502 */ }
    return new Response(JSON.stringify({ error: "calendar upstream unavailable", status: upstream.status }), {
      status: 502,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
  const events = await upstream.json();
  return new Response(JSON.stringify({
    fetchedAt: new Date().toISOString(),
    source: "ForexFactory current-week structured feed",
    events: Array.isArray(events) ? events : []
  }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=10, s-maxage=20, stale-while-revalidate=10",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

// --- /api/candles: real OHLC history for the 8 BBMA timeframes.
// Primary: the repo's candles-auto.json — Dukascopy spot XAU/USD bars (the same
// feed class TradingView charts; listed since 2003, ~24k ticks/hour), built by
// build-candles.js and committed every 30 min by the local poller. Served via
// the GitHub/jsDelivr CDN proxy = no rate limits, no 429s, ~200ms.
// Fallback: live keyless Yahoo v8 GC=F (rate-limited; last-ditch only).
// The app's live-tick merge completes the freshest bar on top of either source.
const TF_LIMIT = { M5: 300, M1: 300, M15: 240, M30: 240, H1: 240, H4: 240, D1: 240, W1: 240, MN1: 240 };
async function candlesRoute(url,env) {
 const tf=url.searchParams.get('tf')||'H1';
 const headers={'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'};
 const reply=(body,status)=>new Response(JSON.stringify(body),{status,headers});
 if(!Object.hasOwn(TF_LIMIT,tf))return reply({ok:false,error:'unknown tf'},400);
 if(env?.HELIX_CANDLE_PROVIDER==="oanda-practice"){
  try{return reply(await getOandaCandles(tf,env),200);}catch(e){return reply({ok:false,error:String(e.message)},503);}
 }
 if(env?.HELIX_CANDLE_PROVIDER && env.HELIX_CANDLE_PROVIDER!=="dukascopy")return reply({ok:false,error:"UNKNOWN_PROVIDER_MODE"},503);
 try{const r=await fetchRaw('candles-auto.json');if(!r.ok)throw Error('snapshot unavailable');
 const d=await r.json(),v=Contract.validate(d,tf,Date.now()),bars=v.rows.slice(-TF_LIMIT[tf]);
 return reply({ok:true,tf,symbol:'XAU/USD',schemaVersion:3,provider:'DUKASCOPY',feedId:d.feedId,priceBasis:'BID',instrumentType:'SPOT',source:d.source+' @ '+d.frameFetchedAt[tf],generatedAt:d.frameFetchedAt[tf],fetchedAt:new Date().toISOString(),lastBarTime:bars.at(-1).t,lastPrice:bars.at(-1).c,frameError:d.frameErrors?.[tf]||null,sessionCompleteness:'UNVERIFIED',bars},200);
 }catch(e){return reply({ok:false,error:'validated spot snapshot unavailable'},503);}
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400"
        }
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD, OPTIONS" } });
    }

    if (url.pathname === "/api/ff-calendar") return liveCalendar();

    if (url.pathname === "/api/candles") return candlesRoute(url,env);

    if (url.pathname === "/api/health") {
      return new Response(JSON.stringify({
        ok: true,
        service: "ifxhelper-news-worker",
        now: new Date().toISOString(),
        rawBase: RAW_BASE,
        workerVersion: WORKER_VERSION,
        sourceMode: "github-main-live-proxy"
      }), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
          "X-IFXHelper-Worker-Version": WORKER_VERSION
        }
      });
    }

    const path = cleanPath(url.pathname);
    if (!path) return new Response("Bad Request", { status: 400 });

    let upstream = await fetchRaw(path);

    // SPA-style route fallback only for extensionless paths. Asset requests must never receive HTML.
    if (upstream.status === 404 && !ext(path)) {
      upstream = await fetchRaw("index.html");
      if (!upstream.ok) return new Response("Upstream unavailable", { status: 502 });
      return new Response(request.method === "HEAD" ? null : upstream.body, {
        status: 200,
        headers: headersFor("index.html", upstream)
      });
    }

    if (!upstream.ok) {
      return new Response(request.method === "HEAD" ? null : upstream.body, {
        status: upstream.status,
        headers: headersFor(path, upstream)
      });
    }

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers: headersFor(path, upstream)
    });
  }
};
