/* XAU/USD provider OHLC only. Spot quotes are display-only; never splice futures,
 * synthetic candles or another venue's ticks into historical OHLC. */
(function(){'use strict';
var TFS={M5:300000,M15:900000,M30:1800000,H1:3600000,H4:14400000,D1:86400000,W1:604800000,MN1:2592000000};
var frames={},realTfs={},lastPrice=null,lastAt=null,max=240,loading=false;
Object.keys(TFS).forEach(function(tf){frames[tf]=[];});
var SOURCE='dukascopy xauusd (bid, spot)';
function barEnd(tf,t){
  if(tf==='MN1'){var d=new Date(t);return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);}
  return t+TFS[tf];
}
function quality(tf,now){
  var a=frames[tf];if(!a.length)return 'NO_DATA';
  var end=barEnd(tf,a[a.length-1]._b);
  return now-end>Math.max(3600000,TFS[tf]*2)?'STALE':'FRESH';
}
function seedFromReal(tf,bars,source){
  if(!Object.prototype.hasOwnProperty.call(TFS,tf)||source!==SOURCE||!Array.isArray(bars)||!bars.length)return false;
  var byTime=new Map(),now=Date.now();
  for(var i=0;i<bars.length;i++){
    var b=bars[i];if(!b||![b.t,b.o,b.h,b.l,b.c].every(Number.isFinite)||b.t<=0||b.t>now||Math.min(b.o,b.h,b.l,b.c)<=0||b.h<Math.max(b.o,b.c,b.l)||b.l>Math.min(b.o,b.c,b.h)||byTime.has(b.t))return false;
    byTime.set(b.t,{_b:b.t,time:new Date(b.t).toISOString(),open:b.o,high:b.h,low:b.l,close:b.c,source:'REAL_DUKASCOPY'});
  }
  var clean=Array.from(byTime.values()).sort(function(a,b){return a._b-b._b;}).slice(-max);
  var old=frames[tf];if(old.length&&clean[clean.length-1]._b<old[old.length-1]._b)return false;
  frames[tf]=clean;realTfs[tf]=true;return true;
}
function loadRealHistory(){
  if(loading)return Promise.resolve(false);loading=true;
  var ctl=typeof AbortController!=='undefined'?new AbortController():null;
  var timer=ctl?setTimeout(function(){ctl.abort();},12000):null;
  return fetch('./candles-auto.json',{cache:'no-store',signal:ctl?ctl.signal:undefined})
    .then(function(r){if(!r.ok)throw Error('snapshot unavailable');return r.json();})
    .then(function(doc){if(!doc||doc.source!==SOURCE||doc.instrument!=='xauusd'||!doc.bars)return false;
      var changed=false;Object.keys(TFS).forEach(function(tf){if(seedFromReal(tf,doc.bars[tf],doc.source))changed=true;});return changed;
    }).catch(function(){return false;}).finally(function(){loading=false;if(timer)clearTimeout(timer);publish();});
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
  var now=Date.now(),mtf={},mytTime=new Date(now).toLocaleTimeString('en-GB',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit'})+' MYT';
  Object.keys(frames).forEach(function(tf){
    var q=quality(tf,now),closed=frames[tf].filter(function(c){return barEnd(tf,c._b)<=now;});
    var x=classify(q==='FRESH'&&closed.length>=50?closed:[]);x.quality=q;mtf[tf]=x;
  });
  var fresh=Object.keys(TFS).every(function(tf){return mtf[tf].quality==='FRESH';});
  var h1=frames.H1[frames.H1.length-1],price=lastPrice!=null?lastPrice:h1?h1.close:null;
  var out={symbol:'XAU/USD',price:price==null?null:price.toFixed(2),last:price==null?null:price.toFixed(2),at:lastAt||(h1?h1.time:null),updatedMYT:mytTime,alertState:fresh?'PRE-EVENT':'STALE',fresh:fresh,freshness:fresh?'FRESH_SNAPSHOT':'STALE_OR_MISSING',source:SOURCE,ohlc:frames,candles:frames,frames:mtf,alerts:[],alertHistory:[]};
  out.mtf=out.frames;out.timeframes=out.frames;
  window.BBMA_RUNTIME=out;window.BBMA_DASHBOARD=out;
  try{window.dispatchEvent(new CustomEvent('bbma-runtime-updated',{detail:out}));}catch(e){}
}
function ingest(p,at){
  if(p==null||!Number.isFinite(Number(p))||Number(p)<=0)return;
  var t=at?new Date(at).getTime():NaN;
  if(!Number.isFinite(t)||t>Date.now()+60000||(lastAt&&t<Date.parse(lastAt)))return;
  lastPrice=Number(p);lastAt=new Date(t).toISOString();publish();
}
window.BBMARuntime={ingest:ingest,snapshot:function(){return window.BBMA_RUNTIME||null;},frames:frames,candles:frames,loadRealHistory:loadRealHistory,realTfs:realTfs,seedReal:function(tf,bars,source){var ok=seedFromReal(tf,bars,source);if(ok)publish();return ok;}};
window.addEventListener('xau-live-tick',function(e){var d=e.detail||{};ingest(d.price,d.at);});
publish();loadRealHistory();setInterval(loadRealHistory,60000);
})();
