/* Public XAUUSD spot-only history. Never splice futures or broker quotes into this feed. */
'use strict';
const fs=require('fs');
const path=require('path');
const OUT=path.join(__dirname,'candles-auto.json');
const SOURCE='DUKASCOPY_SPOT_BID';
const GROUPS=[
 {native:'m1',days:10,frames:{M1:1,M2:2,M3:3,M4:4,M5:5,M6:6,M10:10,M12:12,M15:15,M20:20,M30:30}},
 {native:'h1',days:180,frames:{H1:60,H2:120,H3:180,H4:240,H6:360,H8:480,H12:720}},
 {native:'d1',days:365*5,frames:{D1:1440,W1:'week'}},
 {native:'mn1',days:365*20,frames:{MN1:'month'}}
];
function bucket(t,frame){
 const d=new Date(t);
 if(frame==='month')return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1);
 if(frame==='week'){d.setUTCHours(0,0,0,0);d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.getTime();}
 return Math.floor(t/(frame*60000))*frame*60000;
}
function valid(b){return Number.isSafeInteger(b.t)&&b.t>0&&[b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)&&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c);}
function normalize(rows,now=Date.now()){
 const byTime=new Map();
 for(const r of rows||[]){if(!Array.isArray(r)||r.length<5)continue;const b={t:r[0],o:r[1],h:r[2],l:r[3],c:r[4]};if(valid(b)&&b.t<=now)byTime.set(b.t,b);}
 return [...byTime.values()].sort((a,b)=>a.t-b.t);
}
function aggregate(rows,frame,limit=240){
 const out=[];
 for(const b of rows){const t=bucket(b.t,frame),last=out.at(-1);if(last&&last.t===t){last.h=Math.max(last.h,b.h);last.l=Math.min(last.l,b.l);last.c=b.c;}else out.push({...b,t});}
 return out.slice(-limit);
}
function trusted(d){return d?.schemaVersion===2&&d.source===SOURCE&&d.instrument==='xauusd';}
async function build({fetchRates,now=Date.now(),previous={}}){
 const bars={},frames={};const generatedAt=new Date(now).toISOString();
 for(const group of GROUPS){
  try{
   const rows=normalize(await fetchRates({instrument:'xauusd',dates:{from:new Date(now-group.days*86400000).toISOString(),to:generatedAt},timeframe:group.native,priceType:'bid',format:'array',batchSize:10,pauseBetweenBatchesMs:500,retryCount:2,pauseBetweenRetriesMs:1000,failAfterRetryCount:true}),now);
   if(!rows.length)throw Error('empty source');
   for(const [tf,frame] of Object.entries(group.frames)){
    const next=aggregate(rows,frame);
    const old=trusted(previous)&&Array.isArray(previous.bars?.[tf])?previous.bars[tf].filter(valid):[];
    if(old.length&&next.at(-1).t<old.at(-1).t)throw Error('source regressed');
    bars[tf]=next;frames[tf]={state:next.length<50?'WARMING_UP':now-next.at(-1).t>(typeof frame==='number'?frame*60000:frame==='week'?7*86400000:31*86400000)+45*60000?'STALE':'SNAPSHOT',sourceAt:generatedAt,lastBarTime:next.at(-1).t,count:next.length,source:SOURCE};
   }
  }catch(e){
   for(const tf of Object.keys(group.frames)){
    const old=trusted(previous)&&Array.isArray(previous.bars?.[tf])?previous.bars[tf].filter(valid):[];
    if(old.length){bars[tf]=old;frames[tf]={...previous.frames?.[tf],state:'STALE',source:SOURCE,count:old.length,lastBarTime:old.at(-1).t};}
    else frames[tf]={state:'NO_DATA',source:SOURCE,count:0};
   }
   console.warn(group.native+': source unavailable; no cross-instrument fallback');
  }
 }
 if(!Object.keys(bars).length)throw Error('No trusted spot candles; snapshot unchanged');
 return {schemaVersion:2,generatedAt,source:SOURCE,instrument:'xauusd',timeBasis:'UTC',bars,frames};
}
async function main(){
 const {getHistoricalRates}=require('dukascopy-node');
 let previous={};try{previous=JSON.parse(fs.readFileSync(OUT,'utf8'));}catch{}
 const doc=await build({fetchRates:getHistoricalRates,previous});
 const tmp=OUT+'.tmp';fs.writeFileSync(tmp,JSON.stringify(doc));fs.renameSync(tmp,OUT);
 console.log('Spot snapshot: '+Object.keys(doc.bars).length+'/21 timeframes');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={bucket,normalize,aggregate,trusted,build,GROUPS,SOURCE};
