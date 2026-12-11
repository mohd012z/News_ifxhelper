'use strict';
// Offline archive merge. Identity and time basis must be explicit; only closed bars.
// No provider access, order execution, or silent correction of closed candles.
const FIXED={M1:60000,M2:120000,M3:180000,M4:240000,M5:300000,M6:360000,M10:600000,M12:720000,M15:900000,M20:1200000,M30:1800000,H1:3600000,H2:7200000,H3:10800000,H4:14400000,H6:21600000,H8:28800000,H12:43200000,D1:86400000,W1:604800000};
function symbol(s){const x=String(s??'').trim().toUpperCase();return ['GOLD','XAU/USD','XAUUSD'].includes(x)?'XAUUSD':x;}
function identity(x){
 if(!x||!symbol(x.symbol)||!x.provider||!x.brokerSymbol||!x.timeBasis||!['UTC','BROKER_SERVER'].includes(x.timeBasis)||!(Object.hasOwn(FIXED,x.tf)||x.tf==='MN1'))throw Error('Invalid archive identity');
 return JSON.stringify([symbol(x.symbol),x.provider,x.brokerSymbol,x.timeBasis,x.tf]);
}
function valid(b){return b&&b.closed===true&&Number.isSafeInteger(b.t)&&b.t>0&&[b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)&&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c);}
function next(t,tf){if(tf==='MN1'){const d=new Date(t);return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);}return t+FIXED[tf];}
function same(a,b){return ['t','o','h','l','c'].every(k=>a[k]===b[k]);}
function merge(previous,batch){
 const id=identity(batch);
 if(previous&&identity(previous)!==id)throw Error('Archive identity mismatch');
 const map=new Map();
 for(const b of previous?.bars||[]){if(!valid(b))throw Error('Invalid existing closed candle');if(map.has(b.t))throw Error('Duplicate archive timestamp');map.set(b.t,b);}
 let inserted=0,duplicates=0;
 for(const b of batch.bars||[]){if(!valid(b))throw Error('Invalid or forming candle');const old=map.get(b.t);if(old){if(!same(old,b))throw Error('Conflicting closed candle at '+b.t);duplicates++;}else{map.set(b.t,{t:b.t,o:b.o,h:b.h,l:b.l,c:b.c,closed:true});inserted++;}}
 const bars=[...map.values()].sort((a,b)=>a.t-b.t),gaps=[];
 for(let i=1;i<bars.length;i++){const expected=next(bars[i-1].t,batch.tf);if(bars[i].t!==expected)gaps.push({after:bars[i-1].t,expected,before:bars[i].t,state:bars[i].t>expected?'REVIEW_SESSION_OR_GAP':'REVIEW_ALIGNMENT'});}
 return {symbol:symbol(batch.symbol),provider:batch.provider,brokerSymbol:batch.brokerSymbol,timeBasis:batch.timeBasis,tf:batch.tf,bars,report:{inserted,duplicates,count:bars.length,first:bars[0]?.t??null,last:bars.at(-1)?.t??null,gaps}};
}
module.exports={merge,identity};
