import assert from 'node:assert/strict';
import {validateBatch,acceptBatch,quoteState,brokerRoute,Mt5Feed,TFS} from '../worker/mt5-feed.mjs';
const now=Date.now(),bar={t:now-60000,o:4000,h:4002,l:3999,c:4001,v:10};
const make=platform=>({version:1,...(platform?{platform}:{}),symbol:'GOLD',broker:'Demo',brokerSymbol:'GOLD',quote:{bid:4001,ask:4001.2,tickTime:now},frames:Object.fromEntries(TFS.map(tf=>[tf,[bar]]))});
assert.equal(validateBatch(make()).platform,'MT5');
assert.equal(validateBatch(make('MT4')).platform,'MT4');
assert.equal(Object.keys(validateBatch(make('MT4')).frames).length,21);
assert.throws(()=>validateBatch(make('BAD')));
assert.throws(()=>acceptBatch(acceptBatch(null,validateBatch(make()),now),validateBatch(make('MT4')),now+10000));
assert.equal(quoteState({receivedAt:now+1,quoteObservedAt:now},now),'STALE');
assert.equal(quoteState({receivedAt:now,quoteObservedAt:now+1},now),'STALE');
assert.equal(quoteState({receivedAt:now},now),'WAITING_NEW_TICK');
const stores=new Map();
const env={MT5_INGEST_TOKEN:'a'.repeat(32),MT5_READ_TOKEN:'b'.repeat(32),MT5_FEED:{idFromName:s=>s,get:id=>{
 if(!stores.has(id)){const map=new Map(),storage={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v),list:async({prefix})=>new Map([...map].filter(([k])=>k.startsWith(prefix))),transaction:async fn=>fn(storage)};stores.set(id,new Mt5Feed({storage}));}
 return stores.get(id);
}}};
const send=platform=>brokerRoute(new Request('https://example.test/api/mt5/ingest',{method:'POST',headers:{Authorization:'Bearer '+env.MT5_INGEST_TOKEN},body:JSON.stringify(make(platform))}),env);
const read=platform=>brokerRoute(new Request('https://example.test/api/mt5/snapshot?symbol=XAUUSD&history=1'+(platform?'&platform='+platform:''),{headers:{Authorization:'Bearer '+env.MT5_READ_TOKEN}}),env);
assert.equal((await send()).status,200);
assert.equal((await send('MT4')).status,200);
assert.equal(stores.size,2);
assert.ok(stores.has('XAUUSD')&&stores.has('MT4:XAUUSD'));
assert.equal((await (await read()).json()).platform,'MT5');
const mt4=await (await read('MT4')).json();
assert.equal(mt4.platform,'MT4');
assert.equal(Object.keys(mt4.frames).length,21);
assert.equal((await read('BAD')).status,400);
console.log('V6 gateway: 16 assertions passed');
