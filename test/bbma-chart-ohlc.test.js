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

const extra=vm.runInNewContext(highwaySource+'\n({scalp:highwayScalp,harm:highwayHarmonic,conf:highwayConfluence})');
function extraChecks(scalp,harm,conf,reg){
  var count=0;function ok(c,m){if(!c)throw Error(m);count++;}
  function mk(values){return values.map((c,i)=>({time:i+1,open:c,high:c+0.1,low:c-0.1,close:c,_highwayFeed:'spot',_highwayClosed:true}));}
  var lin=mk(Array.from({length:41},(_,i)=>2000+i*2)),r=scalp(lin);
  ok(r.points.length===41,'scalp window');ok(r.points.every((p,i)=>Math.abs(p.scalpMid-lin[i].close)<1e-9),'linear fit');
  var noisy=mk(Array.from({length:41},(_,i)=>2000+Math.sin(i)*5)),s=scalp(noisy);
  ok(s.points.every((p,i)=>p.scalpLower<=noisy[i].close+1e-9&&p.scalpUpper>=noisy[i].close-1e-9),'max residual bounds');
  ok(s.points.every(p=>Math.abs((p.scalp90-p.scalpLower)/(p.scalpUpper-p.scalpLower)-0.9)<1e-9),'90%');
  ok(s.points.every(p=>Math.abs((p.scalp10-p.scalpLower)/(p.scalpUpper-p.scalpLower)-0.1)<1e-9),'10%');
  ok(scalp(lin.slice(1)).points.length===0,'warmup');
  var bad=lin.map(b=>({...b}));bad[3]._highwayFeed=null;ok(!scalp(bad).points.length,'unverified');
  ok(JSON.stringify(scalp(lin.concat({...lin[40],time:42,_highwayClosed:false,close:9000})))===JSON.stringify(r),'open bar excluded');
  var fixture=mk([105,103,100,104,108,112,110,107,105,107,109,110,108,107,106]);
  var h=harm(fixture,2);
  ok(h.reason==='XABC_CANDIDATE','bull XABC: '+h.reason);
  ok(h.confirmedAt===14&&h.asOf===15,'right confirmation timestamp');
  ok(h.target<h.points[2].value,'D below B');
  ok(harm(fixture.slice(0,13),2).reason!=='XABC_CANDIDATE','no early confirmation');
  var mirrored=mk(fixture.map(b=>300-b.close)),m=harm(mirrored,2);ok(m.reason==='XABC_CANDIDATE'&&m.target>m.points[2].value,'bear mirror');
  var invalid=fixture.concat(mk([111]).map(b=>({...b,time:16})));ok(harm(invalid,2).reason==='INVALIDATED','invalidation');
  var unverified=fixture.map(b=>({...b}));unverified[0]._highwayFeed=null;ok(!harm(unverified,2).points.length,'harmonic provenance');
  ok(harm(fixture,0).reason==='INVALID_DEPTH','depth validation');
  var long=mk(Array.from({length:158},(_,i)=>2000+i+Math.sin(i)*2));ok(['ABOVE_BOTH','BELOW_BOTH','MIXED_OR_FLAT'].includes(conf(long,reg(long,'H1'))),'confluence');
  ok(conf(long,{points:[]})==='UNAVAILABLE','confluence gate');
  return count;
}
assert.strictEqual(extraChecks(extra.scalp,extra.harm,extra.conf,highway),18);
console.log('Highway scalp/harmonic: 18 checks passed');

// M5 history capacity across all layers; no futures splice into spot snapshot.
const builder=fs.readFileSync('build-candles.js','utf8'), worker=fs.readFileSync('worker/index.mjs','utf8'), runtime=fs.readFileSync('bbma-runtime.js','utf8');
assert(builder.includes("M5: { tf: 'm5', fromDays: 7, limit: 300 }"));
assert(!builder.includes('fetchYahooBars'),'spot builder cannot append futures');
assert(!builder.includes('prev.bars'),'cannot reuse old mixed snapshot as spot');
assert(worker.includes('const TF_LIMIT = { M5: 300,'));
assert(runtime.includes('max=300,realTfs={}'));

// Dedicated Highway navigation, profile isolation and fail-closed chart lifecycle.
const profileSource=full.split('// FV_PROFILE_START')[1].split('// FV_PROFILE_END')[0];
const profile=vm.runInNewContext(profileSource+'\n({make:fvProfile,select:fvSelectProfile})');
function profileChecks(make,select) {
  let count=0;const ok=(x,m)=>{if(!x)throw Error(m);count++;};
  const chart=make('charts'),highway=make('highway'),profiles={charts:chart,highway:highway};
  ok(Object.values(chart.ind).every(v=>!v),'clean Charts');
  ok(highway.ind.highway&&Object.values(highway.ind).filter(Boolean).length===1,'Highway default');
  chart.tf='M15';chart.ind.bb=true;chart.drawings.M15=[{type:'line'}];
  const h=select(profiles,'charts','highway',chart);
  ok(h.tf==='H1'&&h.ind.highway&&!h.ind.bb,'independent TF/indicators');
  ok(!h.drawings.M15,'independent drawing collection');
  h.tf='H4';h.ind.highwayScalp=true;h.drawings.H4=[{type:'text'}];
  const back=select(profiles,'highway','charts',h);
  ok(back.tf==='M15'&&back.ind.bb&&!back.ind.highway,'restore Charts');
  ok(back.drawings.M15.length===1&&!back.drawings.H4,'restore drawings');
  const next=select(profiles,'charts','highway',back);
  ok(next.tf==='H4'&&next.ind.highwayScalp&&next.drawings.H4.length===1,'restore Highway');
  next.ind.bb=true;ok(!profiles.highway.ind.bb,'no mutable toggle alias');
  ok(select(profiles,'highway','highway',next)===next,'duplicate route idempotence');
  return count;
}
assert.strictEqual(profileChecks(profile.make,profile.select),9);
assert(html.includes('data-filter="highway"'));
assert(html.includes('data-sec="charts highway"'));
assert.strictEqual((html.match(/id="fv-chart"/g)||[]).length,1,'shared canvas must have unique ID');
assert(full.includes('switchChartRoute(r)'));
assert(full.includes("STORE_KEY+'-highway'"));
assert(full.includes("if(!state.chart){if(barsFor(state.tf).length)render();return;}"));
console.log('Highway tab profile: 9 checks passed');

const liveSource=runtime.split('// LIVE_CONTRACT_START')[1].split('// LIVE_CONTRACT_END')[0];
const live=vm.runInNewContext(liveSource+'\n({norm:normalizeHistory,quote:quoteStatus})');
function liveChecks(norm,quote){
 const now=Date.parse("2026-12-02T12:00:00Z"), bar={t:now-300000,o:4000,h:4010,l:3990,c:4005}, doc={ok:true,tf:"M5",symbol:"XAU/USD",source:"fixture",bars:[bar]};
 let c=0;function ok(v,m){if(!v)throw Error(m);c++;}
 ok(norm("M5",doc,now).rows[0].source==="UNVERIFIED_HISTORY","no provenance promotion");
 ok(!norm("H1",doc,now),"wrong TF");
 ok(!norm("M5",{...doc,bars:[bar,bar]},now),"duplicate");
 ok(!norm("M5",{...doc,bars:[{...bar,t:now+1}]},now),"future");
 ok(!norm("M5",{...doc,bars:[{...bar,c:4020}]},now),"OHLC geometry");
 ok(!norm("M5",{...doc,bars:[{...bar,o:null}]},now),"null");
 ok(quote(4005,new Date(now-5000).toISOString(),"fixture",now).includes("RECENT"),"recent");
 ok(quote(4005,new Date(now-120000).toISOString(),"fixture",now).includes("STALE"),"stale");
 ok(quote(4005,new Date(now+1000).toISOString(),"fixture",now)==="Quote unavailable","future quote");
 ok(quote(null,null,"fixture",now)==="Quote unavailable","no quote");
 return c;
}
assert.strictEqual(liveChecks(live.norm,live.quote),10);
assert(html.includes('--market-chart-height:460px')&&html.includes('--market-chart-height:760px'));
assert(s.includes('height:var(--market-chart-height,460px)'));
assert(runtime.includes('setInterval(refreshActiveHistory,60000)'));
console.log('Shared chart dimensions and live source contract checks passed');

const mergeSource=builder.split('// SPOT_MERGE_START')[1].split('// SPOT_MERGE_END')[0];
const mergeProvider=vm.runInNewContext(mergeSource+'\nmergeProviderBars');
function mergeChecks(fn){
 let n=0;function ok(x,m){if(!x)throw Error(m);n++;}
 const p=300000, now=4*p, bar=(t,c)=>({t,o:c,h:c+1,l:c-1,c});
 const rows=fn([bar(p,100),bar(2*p,102)],[bar(2*p,103),bar(3*p,104),bar(4*p,105)],now,p);
 ok(rows.length===4,'merge unique');ok(rows[1].c===103,'same provider correction');ok(rows[2].closed===true&&!rows[3].closed,'latest open');ok(rows.every((r,i)=>!i||r.t>rows[i-1].t),'ordered');
 let rejected=false;try{fn([bar(p,100)],[bar(5*p,100)],now,p);}catch(e){rejected=true;}ok(rejected,'future rejected');
 rejected=false;try{fn([bar(p,100),bar(p,100)],[],now,p);}catch(e){rejected=true;}ok(rejected,'duplicate rejected');return n;
}
function sourceChecks(norm){
 const now=Date.parse('2026-12-02T12:00:00Z'),p=300000,bar=(t,closed)=>({t,o:4000,h:4010,l:3990,c:4005,closed});
 const doc={ok:true,tf:'M5',symbol:'XAU/USD',schemaVersion:3,provider:'DUKASCOPY',feedId:'dukascopy:xauusd:bid',priceBasis:'BID',instrumentType:'SPOT',source:'dukascopy xauusd (bid, spot) @ fixture',generatedAt:new Date(now).toISOString(),bars:[bar(now-p,true),bar(now,false)]};
 let n=0;function ok(x,m){if(!x)throw Error(m);n++;}
 let res=norm('M5',doc,now);ok(res.sourceValidated&&res.rows[0].closed===true&&res.rows[1].closed===false,'validated source/closed');
 ok(!norm('M5',{...doc,symbol:'GC=F'},now).sourceValidated,'futures denied');ok(!norm('M5',{...doc,schemaVersion:2},now).sourceValidated,'legacy denied');
 ok(!norm('M5',{...doc,bars:[bar(now-p,true),bar(now,true)]},now).sourceValidated,'newest closed denied');
 ok(!norm('M5',{...doc,priceBasis:'MID'},now).sourceValidated,'basis denied');
 return n;
}
assert.strictEqual(mergeChecks(mergeProvider),6);
assert.strictEqual(sourceChecks(live.norm),5);
assert(runtime.includes('setInterval(pollQuote,30000)'));

{const cloud=vm.runInNewContext(highwaySource+'\nhighwayCloud');const rows=Array.from({length:70},(_,i)=>({time:i+1,open:100+i,close:100+i,high:102+i,low:98+i,_highwayClosed:true,_highwayFeed:'fixture'}));const v=cloud(rows);assert.equal(v.points.length,10);assert.equal(v.points[0].cloudA,142.25);assert.equal(v.points[0].cloudB,134.5);const before=JSON.stringify(cloud(rows.slice(0,65)).points);assert.equal(JSON.stringify(v.points.slice(0,5)),before);assert.equal(cloud(rows.map(b=>({...b,_highwayFeed:null}))).points.length,0);console.log('Highway Cloud: periods, prefix invariance and provenance passed');}
