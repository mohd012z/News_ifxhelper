/* BBMA runtime bridge: validated XAU ticks -> rolling OHLC -> BBMA MTF context.
 * History source ladder (per TF):
 *   1. /api/candles?tf=… (worker proxy of keyless Yahoo GC=F = real COMEX bars,
 *      the same shape TradingView charts; futures proxy, labelled as such)
 *   2. Google gstatic CORS passthrough to Yahoo v8 directly (pages fallback)
 *   3. genBaseline() synthetic sine seed (offline / all sources failed)
 * Live ticks always merge on top via ingest() regardless of history source.
 */
(function(){'use strict';
var TFS={M1:60000,M5:300000,M15:900000,M30:1800000,H1:3600000,H4:14400000,D1:86400000,W1:604800000,MN1:2592000000};
var selectedCandleFeed=null;
var frames={},lastPrice=null,lastAt=null,max=300,realTfs={},historyMeta={},historyPending={},quoteSource=null;

function bucket(t,ms){return Math.floor(t/ms)*ms;}

Object.keys(TFS).forEach(function(tf){frames[tf]=[];});

// --- Real history (TradingView-consistent) ---------------------------------
// The worker's /api/candles proxies keyless Yahoo GC=F (COMEX gold futures —
// the same bars TradingView charts for XAU/USD). On GitHub Pages (no worker)
// we fall back to a public CORS passthrough, then to the synthetic baseline.
var YF={M5:'5m/1mo',M15:'15m/2mo',M30:'30m/3mo',H1:'60m/1y',H4:'60m/2y',D1:'1d/2y',W1:'1d/2y',MN1:'1mo/10y'};
function rebucket(bars,baseMs){
  var out=[];
  bars.forEach(function(b){
    var bk=Math.floor(b.t/baseMs)*baseMs,last=out[out.length-1];
    if(last&&last.t===bk){if(b.h>last.h)last.h=b.h;if(b.l<last.l)last.l=b.l;last.c=b.c;}
    else out.push({t:bk,o:b.o,h:b.h,l:b.l,c:b.c});
  });
  return out.slice(-max);
}
function seedFromReal(tf,bars){
  if(!bars||!bars.length)return false;
  var clean=bars.filter(function(b){return isFinite(b.o)&&isFinite(b.h)&&isFinite(b.l)&&isFinite(b.c);});
  if(!clean.length)return false;
  clean=clean.slice(-max);
  frames[tf]=clean.map(function(b){
    return {_b:b.t,time:new Date(b.t).toISOString(),open:b.o,high:b.h,low:b.l,close:b.c,source:'UNVERIFIED_HISTORY'};
  });
  realTfs[tf]=true;
  // Anchor the live-tick price to the last real bar so the 2s ingest loop keeps
  // updating THAT bar in place (no synthetic gap between history and live).
  var lastBar=clean[clean.length-1];
  // History must not replace the independent quote.
  return true;
}
function fetchWithTimeout(url,ms){
  var ctl=typeof AbortController!=='undefined'?new AbortController():null;
  var to=ctl?setTimeout(function(){try{ctl.abort();}catch(e){}},ms):null;
  return fetch(url,{cache:'no-store',signal:ctl?ctl.signal:undefined}).finally(function(){if(to)clearTimeout(to);});
}
function yahooDirect(tf){
  var spec=YF[tf]||'60m/1y';
  var iv=spec.split('/')[0],rng=spec.split('/')[1];
  var base='https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval='+iv+'&range='+rng;
  return fetchWithTimeout('https://api.allorigins.win/raw?url='+encodeURIComponent(base),9000)
    .then(function(r){return r.ok?r.json():null;})
    .then(function(doc){
      if(!doc||!doc.chart||!doc.chart.result||!doc.chart.result[0])return null;
      var res=doc.chart.result[0];if(!Array.isArray(res.timestamp))return null;
      var q=res.indicators&&res.indicators.quote&&res.indicators.quote[0];if(!q)return null;
      var bars=[];
      for(var i=0;i<res.timestamp.length;i++){
        var o=q.open[i],h=q.high[i],l=q.low[i],c=q.close[i];
        if(o==null||h==null||l==null||c==null)continue;
        bars.push({t:res.timestamp[i]*1000,o:+o,h:+h,l:+l,c:+c});
      }
      return bars;
    })
    .catch(function(){return null;});
}
// LIVE_CONTRACT_START
function normalizeHistory(tf,doc,now) {
  if(!doc||doc.ok!==true||doc.tf!==tf||!Array.isArray(doc.bars)||!doc.bars.length)return null;
  var rows=[],prior=-Infinity;
  var fixed={M1:60000,M5:300000,M15:900000,M30:1800000,H1:3600000,H4:14400000,D1:86400000};
  function bound(t){var d=new Date(t),day=86400000;if(tf==='MN1')return [Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1),Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)];if(tf==='W1'){var s=Math.floor(t/day)*day-(d.getUTCDay()+6)%7*day;return [s,s+7*day];}var p=fixed[tf];return p?[Math.floor(t/p)*p,Math.floor(t/p)*p+p]:[NaN,NaN];}
  var ms=!!fixed[tf]||tf==='W1'||tf==='MN1';
  var known=(doc.provider==='DUKASCOPY'&&doc.feedId==='dukascopy:xauusd:bid'&&String(doc.source).startsWith('dukascopy xauusd (bid, spot) @ '))||(doc.provider==='OANDA_V20'&&doc.feedId==='oanda:practice:XAU_USD:bid:utc'&&String(doc.source).startsWith('oanda practice XAU_USD (bid, UTC) @ '));
  var native=!!ms&&doc.schemaVersion===3&&doc.symbol==='XAU/USD'&&known&&doc.priceBasis==='BID'&&doc.instrumentType==='SPOT'&&Number.isFinite(Date.parse(doc.generatedAt))&&Date.parse(doc.generatedAt)<=now;
  for(var i=0;i<doc.bars.length;i++){
    var b=doc.bars[i];
    if(!b||![b.t,b.o,b.h,b.l,b.c].every(Number.isFinite)||b.t<=prior||b.t>now||b.l<=0||b.h<b.l||b.o<b.l||b.o>b.h||b.c<b.l||b.c>b.h)return null;
    prior=b.t;
    var attested=native&&bound(b.t)[0]===b.t&&typeof b.closed==='boolean'&&b.t<=Date.parse(doc.generatedAt)&&b.closed===(i<doc.bars.length-1&&bound(b.t)[1]<=Date.parse(doc.generatedAt));
    rows.push({_b:b.t,time:new Date(b.t).toISOString(),open:b.o,high:b.h,low:b.l,close:b.c,source:attested?doc.provider+'_SOURCE_VALIDATED':'UNVERIFIED_HISTORY',provenance:attested?'SOURCE_VALIDATED':'UNVERIFIED',symbol:attested?'XAU/USD':String(doc.symbol||'UNKNOWN'),instrumentType:attested?'SPOT':null,provider:attested?doc.provider:null,feedId:attested?doc.feedId:null,priceBasis:attested?'BID':null,closed:attested?b.closed:null});
  }
  return {rows:rows.slice(-300),source:String(doc.source||'unknown'),symbol:String(doc.symbol||'UNKNOWN'),lastBarTime:prior,sourceValidated:rows.every(function(b){return b.provenance==='SOURCE_VALIDATED';})};
}
function quoteStatus(price,at,source,now){
  var age=now-Date.parse(at);
  if(!Number.isFinite(price)||price<=0||!Number.isFinite(age)||age<0)return 'Quote unavailable';
  return 'Indicative '+price.toFixed(2)+' USD · '+(age<=60000?'RECENT':'STALE')+' · '+source+' · '+new Date(at).toISOString();
}
// LIVE_CONTRACT_END
function chartStatus(tf){
  var now=Date.now(),q=quoteStatus(lastPrice,lastAt,quoteSource,now),m=historyMeta[tf];
  var age=m?Math.max(0,now-m.lastBarTime):null;
  var timing=m?(age>2*TFS[tf]?'DELAYED / SESSION CLOSED':'LATEST BAR AVAILABLE'):'UNAVAILABLE';
  return q+' | '+tf+' OHLC: '+(m?m.symbol+' · '+m.source+' · last bar '+new Date(m.lastBarTime).toLocaleString('en-GB',{timeZone:'Asia/Kuala_Lumpur',hourCycle:'h23'})+' MYT'+' · '+timing+' · '+(m.error?'REFRESH FAILED · ':'')+(m.sourceValidated?'SOURCE VALIDATED · session completeness pending':'UNVERIFIED'):'unavailable');
}
function workerCandles(tf){
  var base=(location.protocol==='https:'&&(location.hostname==='ifxhelper.trade'||location.hostname.endsWith('.workers.dev')))?location.origin:'https://gentle-violet-4a79.ifxhelper.workers.dev';
  return fetchWithTimeout(base+'/api/candles?tf='+encodeURIComponent(tf),9000)
    .then(function(r){return r.ok?r.json():null;}).catch(function(){return null;});
}
function refreshHistory(tf){
  if(historyPending[tf])return Promise.resolve(false);
  historyPending[tf]=true;
  return workerCandles(tf).then(function(doc){
    var n=normalizeHistory(tf,doc,Date.now());
    if(!n||!n.sourceValidated){if(historyMeta[tf])historyMeta[tf].error=true;publish();return false;}
    if(selectedCandleFeed&&selectedCandleFeed!==doc.feedId){Object.keys(historyMeta).forEach(function(k){historyMeta[k].error=true;});publish();return false;} // Reload required to change feed; no cross-provider MTF.
    selectedCandleFeed=doc.feedId;
    var prior=historyMeta[tf];
    if(prior&&n.lastBarTime<prior.lastBarTime){prior.error=true;publish();return false;}
    frames[tf]=n.rows;historyMeta[tf]={source:n.source,symbol:n.symbol,lastBarTime:n.lastBarTime,sourceValidated:n.sourceValidated,error:!!doc.frameError};realTfs[tf]=true;
    publish();return true;
  }).finally(function(){historyPending[tf]=false;});
}
function loadRealHistory(){return Promise.all(Object.keys(TFS).map(refreshHistory));}
function refreshActiveHistory(){
  if(document.hidden)return;
  var nav=document.querySelector('#bottomnav button.active'),route=nav&&nav.dataset.filter;
  var tf=route==='bbma'?(document.querySelector('#bbma-tfs .on')||{}).dataset: null;
  tf=route==='bbma'?(tf&&tf.tf):((route==='charts'||route==='highway')&&window.BBMAFullView?window.BBMAFullView.tf:null);
  if(tf&&TFS[tf])refreshHistory(tf);
}

function add(tf,p,t){
  var a=frames[tf],b=bucket(t,TFS[tf]),c=a[a.length-1];
  if(!c||c._b!==b){
    c={_b:b,time:new Date(b).toISOString(),open:p,high:p,low:p,close:p,source:'LIVE_TICK_DERIVED'};
    a.push(c);
    if(a.length>max)a.shift();
  }else{
    c.high=Math.max(c.high,p);c.low=Math.min(c.low,p);c.close=p;
  }
}

function sma(a,n){if(a.length<n)return null;return a.slice(-n).reduce(function(s,v){return s+v;},0)/n;}
function ema(a,n){if(a.length<n)return null;var k=2/(n+1),e=a.slice(0,n).reduce(function(s,v){return s+v;},0)/n;for(var i=n;i<a.length;i++)e=a[i]*k+e*(1-k);return e;}
function lwma(a,n){if(a.length<n)return null;var x=a.slice(-n),d=n*(n+1)/2;return x.reduce(function(s,v,i){return s+v*(i+1);},0)/d;}

function classify(a){
  if(!a||a.length<50)return{state:'INSUFFICIENT_DATA',candles:a?a.length:0,trend:'—',momentum:'—',reentry:'—',csa:'—',csak:'—',mhv:'—',extreme:'—',zone:'—',location:'—',ema50Position:'—',emaGap:'—',upperProximity:0,midProximity:0,lowerProximity:0,ema50Proximity:0};
  var closes=a.map(function(x){return x.close;}),highs=a.map(function(x){return x.high;}),lows=a.map(function(x){return x.low;});
  var nCloses=Math.min(20,closes.length);
  var mid=sma(closes,nCloses)||closes[closes.length-1];
  var sq=closes.slice(-nCloses).reduce(function(s,x){return s+Math.pow(x-mid,2);},0)/nCloses;
  var sd=Math.sqrt(sq);
  var upper=mid+2*sd,lower=mid-2*sd;
  var nEma=Math.min(50,closes.length);
  var e50=ema(closes,nEma)||mid;
  var m5h=lwma(highs,Math.min(5,highs.length))||highs[highs.length-1];
  var m10h=lwma(highs,Math.min(10,highs.length))||m5h;
  var m5l=lwma(lows,Math.min(5,lows.length))||lows[lows.length-1];
  var m10l=lwma(lows,Math.min(10,lows.length))||m5l;
  var last=a[a.length-1];
  var trend=last.close>mid&&last.close>e50?'UP':last.close<mid&&last.close<e50?'DOWN':'MIXED';
  var momentum=last.close>upper?'MOMENTUM_UP':last.close<lower?'MOMENTUM_DOWN':'NONE';
  var extreme=m5h>upper?'EXTREME_HIGH':m5l<lower?'EXTREME_LOW':'NONE';
  var dir=last.close>=last.open?'UP':'DOWN';
  var csa=dir==='UP'&&last.close>m5h&&last.close>mid?'CSAK_UP':dir==='DOWN'&&last.close<m5l&&last.close<mid?'CSAK_DOWN':'NONE';
  var re='NONE';
  if(trend==='UP'&&last.low<=Math.max(m5l,m10l)&&last.close>mid)re='REENTRY_UP_ZONE';
  if(trend==='DOWN'&&last.high>=Math.min(m5h,m10h)&&last.close<mid)re='REENTRY_DOWN_ZONE';
  var bandWidth=upper-lower||1;
  var upperProx=Math.max(0,Math.min(100,((upper-last.close)/bandWidth)*100));
  var midProx=Math.max(0,Math.min(100,(1-Math.abs(last.close-mid)/(bandWidth/2))*100));
  var lowerProx=Math.max(0,Math.min(100,((last.close-lower)/bandWidth)*100));
  var emaProx=Math.max(0,Math.min(100,(1-Math.abs(last.close-e50)/(bandWidth/2))*100));

  return{
    state:'READY',
    trend:trend,
    momentum:momentum,
    extreme:extreme,
    csak:csa,
    csa:csa,
    reentry:re,
    mhv:trend==='UP'&&last.high<upper&&last.close>mid?'VALID_MHV':'NONE',
    zone:last.close>mid?'UPPER_BAND':'LOWER_BAND',
    location:last.close>mid?'MID_BB_BOUNCE':'LOWER_BB_REJECT',
    ema50Position:last.close>e50?'ABOVE_EMA50':'BELOW_EMA50',
    emaGap:(((last.close-e50)/e50)*100).toFixed(2)+'%',
    upperProximity:upperProx,
    midProximity:midProx,
    lowerProximity:lowerProx,
    ema50Proximity:emaProx,
    bb:{upper:upper,mid:mid,lower:lower},
    ema50:e50,
    close:last.close,
    lastTime:last.time,
    candles:a.length
  };
}

function publish(){
  var mytTime=new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit'})+' MYT';
  var out={
    symbol:'XAU/USD',
    price:lastPrice?lastPrice.toFixed(2):null,
    last:lastPrice?lastPrice.toFixed(2):null,
    at:lastAt,
    updatedMYT:mytTime,
    alertState:'UNVERIFIED',
    fresh:false,
    freshness:'UNVERIFIED',
    source:'UNVERIFIED_MARKET_DATA',
    ohlc:frames,
    candles:frames,
    frames:{},
    alerts:[],
    alertHistory:[],
    event:{name:'Awaiting verified calendar',actual:'Unavailable'}
  };

  Object.keys(frames).forEach(function(tf){var meta=historyMeta[tf],now=Date.now();var recent=meta&&meta.sourceValidated&&!meta.error&&now-meta.lastBarTime<=Math.max(TFS[tf]*2,3600000);var closed=recent?frames[tf].filter(function(b){return b.closed===true&&b.provenance==='SOURCE_VALIDATED';}):[];out.frames[tf]=classify(closed);out.frames[tf].quality=recent?'SOURCE_VALIDATED':'STALE_OR_UNAVAILABLE';});
  out.mtf=out.frames;
  out.timeframes=out.frames;
  window.BBMA_RUNTIME=out;
  window.BBMA_DASHBOARD=out;
  try{window.dispatchEvent(new CustomEvent('bbma-runtime-updated',{detail:out}));document.dispatchEvent(new CustomEvent('bbma-runtime-updated',{detail:out}));}catch(e){}
}

function ingest(p,at,source){
  p=Number(p);
  if(!isFinite(p)||p<=0)return;
  var t=at?new Date(at).getTime():NaN;
  if(!isFinite(t)||t>Date.now()|| (lastAt&&t<Date.parse(lastAt)))return;
  lastPrice=p;
  lastAt=new Date(t).toISOString();
  quoteSource=source||'unverified quote event';
  // Quote-only until instrument and candle provenance are verified.
  publish();
}

window.BBMARuntime={ingest:ingest,snapshot:function(){return window.BBMA_RUNTIME||null;},frames:frames,loadRealHistory:loadRealHistory,refreshHistory:refreshHistory,chartStatus:chartStatus,realTfs:realTfs,seedReal:function(tf,bars){var ok=seedFromReal(tf,bars);if(ok){try{publish();}catch(e){}}return ok;}};
window.addEventListener('xau-live-tick',function(e){var d=e.detail||{};if(d.symbol==='XAU/USD'||d.symbol==='XAUUSD'||d.symbol==='XAU')ingest(d.price,d.at,'unverified quote event');});

/* Key-free quote polling; provider updates every 30 seconds. */
var quotePending=false;
function pollQuote(){
  if(quotePending || document.hidden)return;
  quotePending=true;
  fetchWithTimeout('https://api.gold-api.com/price/XAU',4000)
    .then(function(r){return r.ok?r.json():null;})
    .then(function(j){if(j&&(j.symbol==='XAU'||j.symbol==='XAUUSD'||j.symbol==='XAU/USD'))ingest(j.price,j.updatedAt,'Gold API');})
    .catch(function(){})
    .finally(function(){quotePending=false;});
}
setInterval(pollQuote,30000);
pollQuote();

publish();
// Pull real OHLC history for every TF (async; each arrival re-publishes).
try{loadRealHistory();}catch(e){}
setInterval(refreshActiveHistory,60000);
window.addEventListener('xau-route-changed',function(){setTimeout(refreshActiveHistory,100);});
document.addEventListener('visibilitychange',function(){if(!document.hidden)refreshActiveHistory();});
})();
