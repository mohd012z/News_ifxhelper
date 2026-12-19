/* Mark V3 web-only experimental entry filters and chronological OHLC replay. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./mark-engine'),require('./bbma-supply-demand'),require('./bbma-smc'));
 else root.MarkResearch=factory(root.MarkScan,root.BBMA_SupplyDemand,root.BBMA_SMC);
})(typeof self!=='undefined'?self:this,function(scan,sd,smc){'use strict';
const models=['E1 Classic','E2 Polarity','E3 Structural','E4 Fibonacci (generic)','E5 Supply/Demand','E6 BBMA-style','E7 Liquidity Sweep','E8 FVG Retest','E9 MTF 4x','E10 Hybrid (2 filters)'];
const valid=b=>b&&typeof b.time==='string'&&Number.isFinite(Date.parse(b.time))&&[b.open,b.high,b.low,b.close].every(Number.isFinite)&&b.low>0&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close);
const validSeries=bars=>Array.isArray(bars)&&bars.every((b,i)=>valid(b)&&(!i||Date.parse(b.time)>Date.parse(bars[i-1].time)));
const intersects=(a,b,c,d)=>Math.max(a,c)<=Math.min(b,d);
function lwma(b,key,n){let a=b.slice(-n);return a.reduce((s,x,i)=>s+x[key]*(i+1),0)/(n*(n+1)/2);}
function ema(b,n){return b.reduce((e,x,i)=>i?e+2/(n+1)*(x.close-e):x.close,0);}
function higher(bars,ms){
 if(![60000,300000,900000,1800000,3600000,14400000].includes(ms))return [];
 const groups=[];let g=null;
 for(const b of bars){const t=Date.parse(b.time),k=Math.floor(t/(4*ms))*4*ms;
  if(!g||g.k!==k){g={k,rows:[]};groups.push(g);}g.rows.push(b);}
 return groups.filter(g=>g.rows.length===4&&g.rows.every((b,i)=>Date.parse(b.time)===g.k+i*ms)).map(g=>({close:g.rows[3].close}));
}
function flags(bars,p,ms){
 const n=bars.length,s=n-2,a=bars[s],history=bars.slice(0,s),prior=history.slice(-24),d=p.direction,v=p.atr;
 const hit=(l,h)=>intersects(l,h,p.zoneLow,p.zoneHigh)&&intersects(l,h,a.low,a.high);
 const hi=Math.max(...prior.map(x=>x.high)),lo=Math.min(...prior.map(x=>x.low));
 // Generic range retracement, not Fibo Musang; both extrema must occur in impulse order.
 const hiIndex=prior.findIndex(x=>x.high===hi),loIndex=prior.findIndex(x=>x.low===lo);
 const fib=d>0?loIndex<hiIndex&&hit(hi-.618*(hi-lo),hi-.382*(hi-lo)):hiIndex<loIndex&&hit(lo+.382*(hi-lo),lo+.618*(hi-lo));
 // Reuse existing base/impulse detector. Require first mitigation on the rejection candle.
 const supply=!!sd&&sd.activeBands(history).some(z=>z.kind===(d>0?'DEMAND':'SUPPLY')&&hit(z.low,z.high));
 const key=d>0?'low':'high',through=bars.slice(0,s+1),m5=lwma(through,key,5),m10=lwma(through,key,10),mid=through.slice(-20).reduce((s,b)=>s+b.close,0)/20;
 const bbma=d*(a.close-mid)>0&&d*(a.close-ema(through,50))>0&&hit(Math.min(m5,m10)-.1*v,Math.max(m5,m10)+.1*v);
 const sweepPrior=history.slice(-10),extreme=d>0?Math.min(...sweepPrior.map(b=>b.low)):Math.max(...sweepPrior.map(b=>b.high));
 const sweep=d>0?a.low<extreme&&a.close>extreme:a.high>extreme&&a.close<extreme;
 const gaps=smc?smc.fvg(history,10):{bull:[],bear:[]};
 const fvg=(d>0?gaps.bull:gaps.bear).some(z=>hit(z.bottom,z.top)&&(d>0?a.low>z.bottom:a.high<z.top));
 const h=higher(bars,ms),mtf=h.length>=20&&d*(h[h.length-1].close-ema(h,20))>0&&d*(ema(h,20)-ema(h.slice(0,-1),20))>0;
 return [fib,supply,bbma,sweep,fvg,mtf];
}
function plan(bars,model,ms,mode=0){
 if(!Number.isInteger(model)||model<0||model>9)return {direction:0,reason:'invalid model'};
 if(typeof scan!=='function')return {direction:0,reason:'Mark engine unavailable'};
 const p=scan(bars,model===1?2:mode,model>=2);
 if(!p.direction||model<3)return p;
 const f=flags(bars,p,ms),pass=model===9?f.filter(Boolean).length>=2:f[model-3];
 return pass?{...p,filters:f}:{direction:0,reason:'additional filter not met',filters:f};
}
// One position at a time; next-bar stop activation only. Conservative stop-first
// on ambiguous OHLC. Full-candle excursions are upper bounds, not tick MAE/MFE.
function replay(bars,model,ms,cost=0,start=59,end=bars.length,mode=0){
 if(!validSeries(bars)||bars.length<61||!Number.isFinite(cost)||cost<0||!Number.isInteger(start)||!Number.isInteger(end)||start<59||end>bars.length||start>=end)return {error:'invalid or insufficient history'};
 let p=null,pending=null,signals=0,fills=0,expired=0,gaps=0,wins=0,losses=0,flat=0,sum=0,grossWin=0,grossLoss=0,peak=0,dd=0,mae=0,mfe=0,ambiguous=0;
 for(let i=start;i<end;i++){
  const b=bars[i];
  if(pending){
   const q=pending;pending=null;
   // Do not carry a one-bar stop over missing intraday data/weekends.
   const contiguous=!ms||Date.parse(b.time)-Date.parse(bars[i-1].time)===ms;
   if(!contiguous)expired++;
   else if(q.direction>0?b.high>=q.entry:b.low<=q.entry){
    const fill=q.direction>0?Math.max(b.open,q.entry):Math.min(b.open,q.entry);
    if(q.direction*(q.tp2-fill)<=0){gaps++;}else{p={...q,fill,risk:q.direction*(fill-q.sl),mae:0,mfe:0,justFilled:true};fills++;}
   }else expired++;
  }
  if(p){
   const d=p.direction, adverse=d>0?b.low:b.high,favorable=d>0?b.high:b.low;
   p.mae=Math.max(p.mae,d*(p.fill-adverse)/p.risk);
   p.mfe=Math.max(p.mfe,d*(favorable-p.fill)/p.risk);
   const stop=d*(adverse-p.sl)<=0,target=d*(favorable-p.tp2)>=0;
   if(stop||target){
    if(stop&&target)ambiguous++;
    const exit=stop?(d>0?Math.min(b.open,p.sl):Math.max(b.open,p.sl)):p.tp2;
    // If opening price preceded entry on the entry bar, it cannot also be a stop gap.
    const stopExit=stop&&p.justFilled? p.sl:exit;
    const r=(d*((stop?stopExit:exit)-p.fill)-cost)/p.risk;
    sum+=r;if(r>0){wins++;grossWin+=r;}else if(r<0){losses++;grossLoss-=r;}else flat++;
    peak=Math.max(peak,sum);dd=Math.max(dd,peak-sum);mae+=p.mae;mfe+=p.mfe;p=null;
   }
  }
  if(p)p.justFilled=false;
  if(!p&&i+1<end){
   const q=plan(bars.slice(Math.max(0,i-239),i+1),model,ms,mode);
   if(q.direction){signals++;pending=q;}
  }
 }
 const trades=wins+losses+flat;
 return {signals,fills,expired,gapSkipped:gaps,closed:trades,open:p?1:0,wins,losses,flat,winRate:trades?wins/trades:null,fillRate:signals?fills/signals:null,netR:sum,expectancy:trades?sum/trades:null,profitFactor:grossLoss?grossWin/grossLoss:null,maxDrawdownR:dd,maeUpper:trades?mae/trades:null,mfeUpper:trades?mfe/trades:null,ambiguous};
}
function parseCSV(raw){
 if(typeof raw!=='string'||raw.length>2000000)throw Error('CSV maximum 2 MB');
 const lines=raw.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
 const head=lines.shift().trim().toLowerCase().split(',').map(x=>x.trim());
 const keys=['time','open','high','low','close'];
 if(keys.some(k=>head.indexOf(k)<0)||lines.length>5000||lines.length<61)throw Error('Need time,open,high,low,close and 61–5000 rows');
 const bars=lines.filter(x=>x.trim()).map(line=>{
  const x=line.split(',').map(s=>s.trim()),t=x[head.indexOf('time')];
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(t)||!Number.isFinite(Date.parse(t)))throw Error('Use ISO timestamp with timezone');
  const b={time:new Date(t).toISOString()};
  keys.slice(1).forEach(k=>{const v=x[head.indexOf(k)];b[k]=v?Number(v):NaN;});return b;
 });
 if(bars.length<61||!validSeries(bars))throw Error('Invalid OHLC, duplicate or unsorted timestamps');
 // Last CSV row is excluded by caller unless explicitly certified closed.
 return bars;
}
return {models,plan,replay,parseCSV,higher,validSeries};
});
