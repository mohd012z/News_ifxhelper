'use strict';
/* Mark V1: closed bars, oldest first; research only. */
function scan(bars,mode=0,strict=false){
 const wait=reason=>({direction:0,reason});
 if(!Number.isInteger(mode)||mode<0||mode>4)return wait("invalid mode");
 if(!Array.isArray(bars)||bars.length<60)return wait("minimum 60 closed bars");
 let ema=[],sma=[],atr=[],sum=0,range=0;
 for(let i=0;i<bars.length;i++){
  const b=bars[i],p=bars[i-1];if(!b||!Number.isFinite(Date.parse(b.time))||![b.open,b.high,b.low,b.close].every(Number.isFinite)||b.low<=0||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)|| (i&&!(Date.parse(b.time)>Date.parse(p.time))))return wait("invalid OHLC or time order");
  ema[i]=i?ema[i-1]+2/21*(b.close-ema[i-1]):b.close;
  sum+=b.close;if(i>=20)sum-=bars[i-20].close;sma[i]=sum/Math.min(i+1,20);
  const tr=Math.max(b.high-b.low,p?Math.abs(b.high-p.close):0,p?Math.abs(b.low-p.close):0);
  range+=tr;if(i<14)atr[i]=range/(i+1);else atr[i]=(atr[i-1]*13+tr)/14;
 }
 const i=bars.length-1,s=i-1,v=atr[s];if(!(v>0))return wait("zero volatility");
 const lower=k=>mode===0||mode===4?ema[k]:mode===1?sma[k]:Math.min(ema[k],sma[k]);
 const upper=k=>mode===0||mode===4?ema[k]:mode===1?sma[k]:Math.max(ema[k],sma[k]);
 const outside=(k,d)=>d>0?bars[k].close>upper(k):bars[k].close<lower(k);
 const touch=(k,d)=>outside(k,d)&&(d>0?bars[k].low<=upper(k)+.1*atr[k]:bars[k].high>=lower(k)-.1*atr[k]);
 for(const d of [1,-1]){
  const a=bars[s],c=bars[i],p=bars[s-1];
  const wick=d>0?Math.min(a.open,a.close)-a.low:a.high-Math.max(a.open,a.close);
  const body=Math.abs(a.close-a.open);
  const engulf=d*(a.close-a.open)>0&&d*(p.close-p.open)<0&&(d>0?a.open<=p.close&&a.close>=p.open:a.open>=p.close&&a.close<=p.open);
  if(!touch(s,d)||!(wick>=body&&wick>=.15*v||engulf)||!outside(i,d)||d*(c.close-c.open)<=0||d*(c.close-a.close)<=0||d*(ema[i]-ema[s-4])<=0)continue;
  let event=-1,level=null;
  for(let k=s-1;k>=s-12;k--){
   if(mode===3){if(outside(k,d)&&Array.from({length:3},(_,j)=>k-1-j).some(j=>outside(j,-d))){event=k;level=d>0?upper(k):lower(k);break;}}
   else {let hi=-Infinity,lo=Infinity;for(let j=k-6;j<k;j++){hi=Math.max(hi,bars[j].high);lo=Math.min(lo,bars[j].low);}
    if(hi-lo<=6*atr[k-1]&&outside(k,d)&&(d>0?bars[k].close>hi:bars[k].close<lo)){event=k;level=d>0?hi:lo;break;}}
  }
  if(event<0)continue;
  if(strict&&bars.slice(event+1,s).some(b=>d*(b.close-level)<-.25*v))continue;
  if(mode===3&&!Array.from({length:s-event+1},(_,j)=>event+j).some(k=>d*(ema[k]-sma[k])>0&&d*(ema[k-1]-sma[k-1])<=0))continue;
  if(mode===4&&!Array.from({length:s-event-2<0?0:s-event-2},(_,j)=>event+1+j).some(k=>touch(k,d)&&!touch(k+1,d)))continue;
  const zoneLow=lower(s)-.1*v,zoneHigh=upper(s)+.1*v;
  const overlapLow=Math.max(zoneLow,level-.35*v),overlapHigh=Math.min(zoneHigh,level+.35*v);
  const confluence=overlapLow<=overlapHigh;
  if(strict&&(!confluence||(d>0?a.low<zoneLow-.5*v:a.high>zoneHigh+.5*v)||d*(c.close-a.close)<.1*v))continue;
  const entry=(d>0?c.high:c.low)+d*.05*v,sl=(d>0?Math.min(a.low,c.low,zoneLow):Math.max(a.high,c.high,zoneHigh))-d*.1*v,risk=d*(entry-sl);
  if(strict&&d*(entry-(d>0?zoneHigh:zoneLow))>1.5*v)continue;
  if(!(risk>0&&risk<=3*v))continue;
  return {direction:d,reason:"confirmed setup; pending next bar only",time:c.time,zoneTime:a.time,zoneLow:confluence?overlapLow:zoneLow,zoneHigh:confluence?overlapHigh:zoneHigh,confluence,breakoutLevel:level,orderType:d>0?"BUY STOP":"SELL STOP",entry,sl,tp1:entry+d*risk,tp2:entry+d*2*risk,ema:ema[i],sma:sma[i],atr:v};
 }
 return {...wait("no complete setup"),ema:ema[i],sma:sma[i],atr:v};
}
if(typeof module==='object'&&module.exports)module.exports=scan;else (typeof self!=='undefined'?self:window).MarkScan=scan;
