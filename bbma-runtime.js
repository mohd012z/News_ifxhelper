/* BBMA runtime: separate broker-only live feed and trusted spot snapshots. */
(function(){'use strict';
var TFS={M5:300000,M15:900000,M30:1800000,H1:3600000,H4:14400000,D1:86400000,W1:604800000,MN1:2592000000};
var frames={},lastPrice=null,lastAt=null,max=240,realTfs={};
var brokerMode=false,brokerToken="",brokerState="NO_DATA",brokerIdentity="",brokerQuote=null,brokerLiveTfs=[],brokerPolls=0,brokerInflight=false;
try{brokerMode=new URLSearchParams(location.search).get("feed")==="mt5";}catch(e){}
if(brokerMode)TFS={M1:60000,M2:120000,M3:180000,M4:240000,M5:300000,M6:360000,M10:600000,M12:720000,M15:900000,M20:1200000,M30:1800000,H1:3600000,H2:7200000,H3:10800000,H4:14400000,H6:21600000,H8:28800000,H12:43200000,D1:86400000,W1:604800000,MN1:2592000000};
if(!brokerMode)TFS={...TFS,M1:60000,M2:120000,M3:180000,M4:240000,M6:360000,M10:600000,M12:720000,M20:1200000,H2:7200000,H3:10800000,H6:21600000,H8:28800000,H12:43200000};
function brokerBanner(){
  if(!brokerMode||typeof document==="undefined")return;
  var el=document.getElementById("mt5-feed-banner");
  if(!el){el=document.createElement("div");el.id="mt5-feed-banner";el.setAttribute("role","status");el.style.cssText="padding:8px 12px;font:12px system-ui;background:#132b3b;color:#eaf7ff";document.body.prepend(el);}
  el.textContent="MT5 BROKER ONLY · "+brokerState+(brokerIdentity?" · "+brokerIdentity:"")+
    (brokerQuote?" · Bid "+brokerQuote.bid+" / Ask "+brokerQuote.ask:"")+" · Candle axis: broker server clock, NOT UTC/MYT";
}
function pollBroker(){
  if(!brokerMode||brokerInflight||document.hidden)return;
  if(!brokerToken){brokerState="AUTH_REQUIRED";publish();brokerBanner();return;}
  brokerInflight=true;
  var full=(brokerPolls%6===0);
  fetchWithTimeoutBroker(location.origin+"/api/mt5/snapshot?symbol=XAUUSD&history="+(full?"1":"0"))
    .then(function(r){if(!r.ok)throw Error("HTTP "+r.status);return r.json();})
    .then(function(d){
      if(!d.ok||d.symbol!=="XAUUSD"||!d.broker||!d.brokerSymbol||!d.quote||!d.frames)throw Error("Invalid broker snapshot");
      var identity=d.broker+" / "+d.brokerSymbol;
      if(brokerIdentity&&brokerIdentity!==identity)throw Error("Feed identity changed");
      brokerIdentity=identity;brokerQuote=d.quote;brokerLiveTfs=Array.isArray(d.liveTfs)?d.liveTfs:[];
      Object.keys(TFS).forEach(function(tf){
        var a=d.frames[tf];if(!Array.isArray(a)||!a.length)return;
        var map=new Map((frames[tf]||[]).map(function(c){return [c._b,c];}));
        a.forEach(function(c){if(!Number.isSafeInteger(c.t)||![c.o,c.h,c.l,c.c].every(Number.isFinite))return;
          map.set(c.t,{_b:c.t,time:new Date(c.t).toISOString(),open:c.o,high:c.h,low:c.l,close:c.c,volume:c.v,source:"MT5_BROKER"});
        });
        frames[tf]=Array.from(map.values()).sort(function(a,b){return a._b-b._b;}).slice(-max);realTfs[tf]=frames[tf].length>=50;
      });
      lastPrice=d.quote.bid;lastAt=new Date(d.receivedAt).toISOString();
      brokerState=d.state==="LIVE"?(Object.keys(TFS).every(function(tf){return realTfs[tf]&&Array.isArray(d.liveTfs)&&d.liveTfs.indexOf(tf)>=0;})?"LIVE":"WARMING_UP"):d.state;
      brokerPolls++;
    }).catch(function(){brokerState="STALE_OR_UNAVAILABLE";}).finally(function(){brokerInflight=false;publish();brokerBanner();});
}
function fetchWithTimeoutBroker(url){
  var ctl=new AbortController(),timeout=setTimeout(function(){ctl.abort();},8000);
  return fetch(url,{cache:"no-store",headers:{Authorization:"Bearer "+brokerToken},signal:ctl.signal}).finally(function(){clearTimeout(timeout);});
}

// No synthetic startup and no mixed-provider tick aggregation.
Object.keys(TFS).forEach(function(tf){frames[tf]=[];});
var publicState="NO_DATA",publicInflight=false,publicMeta={};
function seedFromReal(tf,bars,meta){
  if(brokerMode||!Object.prototype.hasOwnProperty.call(TFS,tf)||!meta||meta.source!=="DUKASCOPY_SPOT_BID"||!Array.isArray(bars))return false;
  var m=new Map();
  bars.forEach(function(b){if(Number.isSafeInteger(b.t)&&b.t>0&&b.t<=Date.now()&&[b.o,b.h,b.l,b.c].every(function(v){return Number.isFinite(v)&&v>0;})&&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c))m.set(b.t,b);});
  var clean=Array.from(m.values()).sort(function(a,b){return a.t-b.t;}).slice(-max);
  if(!clean.length)return false;
  if(frames[tf].length&&clean[clean.length-1].t<frames[tf][frames[tf].length-1]._b)return false;
  frames[tf]=clean.map(function(b){return {_b:b.t,time:new Date(b.t).toISOString(),open:b.o,high:b.h,low:b.l,close:b.c,source:"REAL_DUKASCOPY"};});
  realTfs[tf]=clean.length>=50;
  publicMeta[tf]=meta;
  return true;
}
function fetchWithTimeout(url,ms){
  var ctl=new AbortController(),to=setTimeout(function(){ctl.abort();},ms);
  return fetch(url,{cache:"no-store",signal:ctl.signal}).finally(function(){clearTimeout(to);});
}
function loadRealHistory(){
  if(brokerMode){pollBroker();return;}
  if(publicInflight||(typeof document!=="undefined"&&document.hidden))return;
  publicInflight=true;
  return fetchWithTimeout("./candles-auto.json",12000).then(function(r){if(!r.ok)throw Error("snapshot unavailable");return r.json();}).then(function(d){
    if(d.schemaVersion!==2||d.source!=="DUKASCOPY_SPOT_BID"||d.instrument!=="xauusd")throw Error("unverified or mixed snapshot");
    Object.keys(TFS).forEach(function(tf){var meta=d.frames&&d.frames[tf];if(meta&&meta.source===d.source)seedFromReal(tf,d.bars&&d.bars[tf],meta);});
    var ready=Object.keys(TFS).every(function(tf){var m=publicMeta[tf],age=m?Date.now()-Date.parse(m.sourceAt):Infinity;return realTfs[tf]&&m.state==="SNAPSHOT"&&age>=0&&age<=3600000;});
    var m1=frames.M1[frames.M1.length-1];ready=ready&&!!m1&&Date.now()-m1._b<=45*60000;
    var any=Object.keys(realTfs).some(function(tf){return frames[tf].length>0;});
    publicState=ready?"SNAPSHOT":any?"STALE_OR_PARTIAL":"NO_DATA";
    var latest=frames.M1[frames.M1.length-1]||frames.M5[frames.M5.length-1];
    if(latest){lastPrice=latest.close;lastAt=latest.time;}
  }).catch(function(){publicState=lastPrice==null?"NO_DATA":"STALE_OR_UNAVAILABLE";}).finally(function(){publicInflight=false;publish();});
}

function sma(a,n){if(a.length<n)return null;return a.slice(-n).reduce(function(s,v){return s+v;},0)/n;}
function ema(a,n){if(a.length<n)return null;var k=2/(n+1),e=a.slice(0,n).reduce(function(s,v){return s+v;},0)/n;for(var i=n;i<a.length;i++)e=a[i]*k+e*(1-k);return e;}
function lwma(a,n){if(a.length<n)return null;var x=a.slice(-n),d=n*(n+1)/2;return x.reduce(function(s,v,i){return s+v*(i+1);},0)/d;}

function classify(a){
  if(!a||a.length<20)return{state:'INSUFFICIENT_DATA',candles:a?a.length:0,trend:'—',momentum:'—',reentry:'—',csa:'—',csak:'—',mhv:'—',extreme:'—',zone:'—',location:'—',ema50Position:'—',emaGap:'—',upperProximity:0,midProximity:0,lowerProximity:0,ema50Proximity:0};
  var closes=a.map(function(x){return x.close;}),highs=a.map(function(x){return x.high;}),lows=a.map(function(x){return x.low;});
  var nCloses=Math.min(20,closes.length);
  var mid=sma(closes,nCloses)||closes[closes.length-1];
  var sq=closes.slice(-nCloses).reduce(function(s,x){return s+Math.pow(x-mid,2);},0)/nCloses;
  var sd=Math.sqrt(sq)||1;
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
  var out={symbol:"XAU/USD",price:lastPrice==null?null:lastPrice.toFixed(2),last:lastPrice==null?null:lastPrice.toFixed(2),at:lastAt,updatedMYT:mytTime,alertState:"UNVERIFIED",fresh:false,freshness:publicState,source:"DUKASCOPY_SPOT_BID",timeBasis:"UTC",ohlc:frames,candles:frames,frames:{},frameHealth:{...publicMeta},alerts:[],alertHistory:[],event:null};
  if(brokerMode){
    out.fresh=brokerState==="LIVE";out.freshness=brokerState;out.alertState=out.fresh?"PRE-EVENT":"STALE";
    out.source="MT5_BROKER_ONLY";out.price=out.last=lastPrice==null?null:lastPrice.toFixed(2);out.at=lastAt;out.liveTfs=brokerLiveTfs.slice();out.broker=brokerIdentity;out.quote=brokerQuote;out.timeBasis="broker_server_clock_not_utc";
    out.alerts=[];out.alertHistory=[];out.event=null;
  }
  Object.keys(frames).forEach(function(tf){out.frames[tf]=classify((brokerMode?(!["LIVE","WARMING_UP"].includes(brokerState)||!realTfs[tf]||brokerLiveTfs.indexOf(tf)<0):publicState!=="SNAPSHOT")?[]:frames[tf]);});
  out.mtf=out.frames;
  out.timeframes=out.frames;
  window.BBMA_RUNTIME=out;
  window.BBMA_DASHBOARD=out;
  try{window.dispatchEvent(new CustomEvent('bbma-runtime-updated',{detail:out}));if(brokerMode)document.dispatchEvent(new CustomEvent('bbma-runtime-updated',{detail:out}));}catch(e){}
}

// External quotes do not mutate the candle history from another provider.
function ingest(){return false;}
window.BBMARuntime={ingest:ingest,snapshot:function(){return window.BBMA_RUNTIME||null;},frames:frames,loadRealHistory:loadRealHistory,realTfs:realTfs,seedReal:function(){return false;}};
if(brokerMode){
  brokerToken=window.prompt('MT5 private read token (never enter broker password)')||'';
  publish();brokerBanner();pollBroker();setInterval(pollBroker,10000);
  document.addEventListener('visibilitychange',function(){if(!document.hidden){brokerPolls=0;pollBroker();}});
  return;
}
publish();
loadRealHistory();
setInterval(loadRealHistory,60000);
document.addEventListener("visibilitychange",function(){if(!document.hidden)loadRealHistory();});
})();
