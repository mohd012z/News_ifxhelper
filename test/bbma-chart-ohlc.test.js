'use strict';
const fs=require('fs'),assert=require('assert');
const s=fs.readFileSync('bbma-dashboard-ui.js','utf8');
const lwc=fs.readFileSync('bbma-chart-lwc.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const vendor=fs.readFileSync('vendor/lightweight-charts.standalone.production.js','utf8');

// --- dashboard contract (kept + extended) ---
['ohlc','candles','open','high','low','close','BBMA_CHART_NO_DATA','data-tf','renderChart(document.getElementById(\'bbma-chart\'),x,tf)','function chart(x,f)'].forEach(x=>assert(s.includes(x),'missing '+x));
assert(!s.includes('Math.sin(i/3)'),'synthetic candle generator must be removed');
// legacy SVG stays as fail-closed fallback
assert(s.includes('<svg'),'legacy SVG fallback must remain for offline / CDN failure');

// --- lightweight-charts vendor + wiring ---
assert(vendor.includes('TradingView Lightweight Charts™ v5.2.1'),'vendored LWC must be v5.2.1');
assert(html.includes('./vendor/lightweight-charts.standalone.production.js'),'index.html must load the vendored LWC build');
assert(html.includes('./bbma-chart-lwc.js'),'index.html must load bbma-chart-lwc.js');
// script order: runtime -> vendor LWC -> chart bridge -> dashboard UI
const iRuntime=html.indexOf('./bbma-runtime.js'),iVendor=html.indexOf('./vendor/lightweight-charts.standalone.production.js'),iBridge=html.indexOf('./bbma-chart-lwc.js'),iUi=html.indexOf('./bbma-dashboard-ui.js');
assert(iRuntime>-1&&iVendor>iRuntime&&iBridge>iVendor&&iUi>iBridge,'script order wrong (need runtime -> vendor -> bridge -> ui): '+[iRuntime,iVendor,iBridge,iUi]);

// --- pinch-zoom / pan options (the "like tradingview" behaviour) ---
assert(lwc.includes('handleScale: true'),'LWC must enable pinch/ctrl-wheel zoom (handleScale)');
assert(lwc.includes('handleScroll: true'),'LWC must enable wheel/drag pan (handleScroll)');
assert(lwc.includes('minBarSpacing'),'LWC must set a zoom-in floor (minBarSpacing) for fast pinch');
assert(lwc.includes('maxBarSpacing'),'LWC must set a zoom-out cap (maxBarSpacing)');
// v5 API shape (not v4)
assert(lwc.includes('addSeries(L.CandlestickSeries'),'LWC must use v5 addSeries(CandlestickSeries)');
assert(!lwc.includes('addCandlestickSeries'),'v4 addCandlestickSeries must not be used');
assert(lwc.includes('/ 1000'),'timestamps must be converted ms->seconds');
// live path: update() in place (no per-tick setData -> no range snap)
assert(lwc.includes('candles.update'),'live bar must use series.update() in place');
assert(lwc.includes('attributionLogo: true'),'Apache-2.0 attribution badge must be on');
// fail-closed: hasLwc gate + SVG fallback in the dashboard
assert(s.includes('hasLwc'),'dashboard must gate on hasLwc() and fall back to SVG');

console.log('BBMA LWC pinch-zoom chart contract passed');

// Highway: exercise the exact math embedded in the browser source without DOM.
const vm=require('vm');
const full=fs.readFileSync('bbma-fullview.js','utf8');
const highwaySource=full.split('// HIGHWAY_MATH_START')[1].split('// HIGHWAY_MATH_END')[0];
const highway=vm.runInNewContext(highwaySource+'\nhighwayChannel');
function checks(fn){
 const ok=(x,m)=>{if(!x)throw Error(m);};
 const mk=(n,fn)=>Array.from({length:n},(_,i)=>{let c=fn(i);return {time:i+1,open:c,high:c+1,low:c-1,close:c,_highwayFeed:"broker|spot|mid",_highwayClosed:true};});
 const a=mk(158,i=>2000+0.05*i+0.0002*i*i);let r=fn(a,"H1");
 ok(r.points.length===158,"H1 window");ok(r.points.every((p,i)=>Math.abs(p.highwayMid-a[i].close)<1e-7),"polynomial exact");
 let flat=fn(mk(158,()=>2000),"H1");ok(flat.points.every(p=>Math.abs(p.highwayU3-p.highwayL3)<1e-8),"flat");
 let noisy=fn(mk(158,i=>2000+Math.sin(i)*3),"H1");ok(noisy.points.every(p=>p.highwayU3>p.highwayU2&&p.highwayU2>p.highwayU1&&p.highwayU1>p.highwayMid&&p.highwayMid>p.highwayL1&&p.highwayL1>p.highwayL2&&p.highwayL2>p.highwayL3),"band order");
 ok(fn(a.slice(1),"H1").points.length===0,"warmup");ok(fn(a,"M5").points.length===0,"M5 no shortening");
 ok(fn(a,"M2").reason==="UNSUPPORTED_TF","unknown TF");
 let bad=a.map(b=>({...b}));bad[20]._highwayFeed=null;ok(fn(bad,"H1").points.length===0,"unverified");
 bad=a.map(b=>({...b}));bad[20]._highwayFeed="other";ok(fn(bad,"H1").points.length===0,"mixed feed");
 bad=a.map(b=>({...b}));bad[20].close=NaN;ok(fn(bad,"H1").points.length===0,"NaN");
 bad=a.map(b=>({...b}));bad[20].time=bad[19].time;ok(fn(bad,"H1").points.length===0,"duplicates");
 const open={...a[157],time:159,close:9999,_highwayClosed:false};ok(JSON.stringify(fn(a.concat(open),"H1"))===JSON.stringify(r),"open bar excluded");
 return 11;
}
assert.strictEqual(checks(highway),11);
assert(full.includes("['highway', 'Highway · regression']"),'Highway toggle missing');
assert(full.includes("c.provenance === 'VERIFIED'"),'missing provenance gate');
console.log('Highway math: 11 checks passed');
