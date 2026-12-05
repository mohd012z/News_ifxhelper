'use strict';
const DAY=86400000;
const LIMIT={M1:300,M5:300,M15:240,M30:240,H1:240,H4:240,D1:240,W1:240,MN1:240};
const PERIOD={M1:120,M5:244,M15:155,M30:121,H1:157,H4:155,D1:121,W1:61,MN1:61};
const FIXED={M1:60000,M5:300000,M15:900000,M30:1800000,H1:3600000,H4:14400000,D1:DAY};
function bounds(tf,t){if(!Number.isSafeInteger(t)||t<=0||!Object.hasOwn(LIMIT,tf))throw Error('bad time/frame');
const d=new Date(t);if(tf==='MN1')return [Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1),Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)];
if(tf==='W1'){const s=Math.floor(t/DAY)*DAY-((d.getUTCDay()+6)%7)*DAY;return [s,s+7*DAY];}
const p=FIXED[tf],s=Math.floor(t/p)*p;return [s,s+p];}
function merge(tf,oldRows,newRows,asOf){const map=new Map();for(const rows of [oldRows,newRows]){let prev=0;for(const b of rows){if(!b||![b.t,b.o,b.h,b.l,b.c].every(Number.isFinite)||b.t<=prev||b.t>asOf||bounds(tf,b.t)[0]!==b.t||b.l<=0||b.h<Math.max(b.o,b.c,b.l)||b.l>Math.min(b.o,b.c,b.h))throw Error('bad OHLC '+tf);prev=b.t;map.set(b.t,{t:b.t,o:b.o,h:b.h,l:b.l,c:b.c});}}const a=[...map.values()].sort((a,b)=>a.t-b.t).slice(-LIMIT[tf]);return a.map((b,i)=>({...b,closed:i<a.length-1&&bounds(tf,b.t)[1]<=asOf}));}
function validate(d,tf,now){if(!d||d.schemaVersion!==3||d.instrument!=='xauusd'||d.source!=='dukascopy xauusd (bid, spot)'||d.provider!=='DUKASCOPY'||d.feedId!=='dukascopy:xauusd:bid'||d.priceBasis!=='BID'||d.instrumentType!=='SPOT')throw Error('source mismatch');const asOf=Date.parse(d.frameFetchedAt?.[tf]);const a=d.bars?.[tf];if(!Number.isFinite(asOf)||asOf>now||!Array.isArray(a)||!a.length)throw Error('missing/future frame');const rows=merge(tf,[],a,asOf);if(rows.length!==a.length||a.some((b,i)=>b.closed!==rows[i].closed))throw Error('invalid closure');return {rows,asOf};}
module.exports={bounds,merge,validate,LIMIT,PERIOD};
