'use strict';
const assert=require('node:assert/strict'),C=require('../lib/spot-candle-contract.cjs');
const t=Date.parse('2026-12-04T12:00:00Z'),now=t+3600000;
const bar=(t,c=100)=>({t,o:c,h:c+2,l:c-2,c});
for(const tf of Object.keys(C.LIMIT)){const [s,e]=C.bounds(tf,t);assert(s<=t&&e>t,tf);assert.equal(C.bounds(tf,s)[0],s);}
const r=C.merge('M1',[bar(t-60000),bar(t)],[bar(t,103),bar(t+60000)],now);
assert.equal(r.length,3);assert.equal(r[1].c,103);assert.equal(r[0].closed,true);assert.equal(r[2].closed,false);
assert.throws(()=>C.merge('M1',[bar(t),bar(t)],[],now));
assert.throws(()=>C.merge('M1',[],[bar(now+60000)],now));
assert.throws(()=>C.merge('M1',[],[{...bar(t),l:110}],now));
const d={schemaVersion:3,instrument:'xauusd',source:'dukascopy xauusd (bid, spot)',provider:'DUKASCOPY',feedId:'dukascopy:xauusd:bid',priceBasis:'BID',instrumentType:'SPOT',frameFetchedAt:{M1:new Date(now).toISOString()},bars:{M1:r}};
assert.equal(C.validate(d,'M1',now).rows.length,3);
assert.throws(()=>C.validate({...d,source:d.source+' + yahoo'},'M1',now));
assert.throws(()=>C.validate({...d,priceBasis:'MID'},'M1',now));
assert.throws(()=>C.validate({...d,bars:{M1:r.map(b=>({...b,closed:true}))}},'M1',now));
console.log('Highway spot contract passed: nine boundaries, revisions, closure and source rejection');
