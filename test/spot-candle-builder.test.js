'use strict';
const assert=require('node:assert/strict');
const {bucket,normalize,aggregate,build, trusted,GROUPS,SOURCE}=require('../build-candles');
(async()=>{
 const t=Date.UTC(2026,11,11,12),r=[t,4000,4002,3999,4001];
 assert.equal(bucket(Date.UTC(2026,11,13),'week'),Date.UTC(2026,11,7));
 assert.equal(bucket(Date.UTC(2026,11,31),'month'),Date.UTC(2026,11,1));
 assert.equal(normalize([r,r,[t+1,4000,3998,3999,4001]],t+1000).length,1);
 const bars=normalize([r,[t+60000,4001,4005,4000,4003]],t+120000);
 assert.deepEqual(aggregate(bars,2),[{t,o:4000,h:4005,l:3999,c:4003}]);
 assert.equal(GROUPS.flatMap(g=>Object.keys(g.frames)).length,21);
 const d=await build({now:t+120000,fetchRates:async()=>[r],previous:{}});
 assert.equal(Object.keys(d.bars).length,21);assert(trusted(d));
 const stale=await build({now:t+180000,fetchRates:async()=>{throw Error('offline')},previous:d});
 assert.equal(stale.frames.M1.state,'STALE');assert.equal(stale.frames.M1.sourceAt,d.frames.M1.sourceAt);
 await assert.rejects(build({now:t+180000,fetchRates:async()=>{throw Error('offline')},previous:{...d,source:'mixed GC=F'}}));
 assert.equal(d.source,SOURCE);
 console.log('spot candle builder tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
