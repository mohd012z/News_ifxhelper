// Explicit opt-in practice data source. Never exposes credentials or calls order endpoints.
import Contract from "./spot-candle-contract.cjs";
const G={M1:"M1",M5:"M5",M15:"M15",M30:"M30",H1:"H1",H4:"H4",D1:"D",W1:"W",MN1:"M"};
export function normalize(payload,tf,now){
 if(!Object.hasOwn(G,tf)||payload?.instrument!=="XAU_USD"||payload.granularity!==G[tf]||!Array.isArray(payload.candles))throw Error("INVALID_PROVIDER_RESPONSE");
 const rows=payload.candles.map(c=>{
  if(typeof c?.complete!=="boolean"||!c.bid||["o","h","l","c"].some(k=>typeof c.bid[k]!=="string"||!/^\d+(\.\d+)?$/.test(c.bid[k])))throw Error("INVALID_CANDLE");
  return {t:Date.parse(c.time),o:Number(c.bid.o),h:Number(c.bid.h),l:Number(c.bid.l),c:Number(c.bid.c),complete:c.complete};
 });
 const bars=Contract.merge(tf,[],rows,now);
 // Conservative common closure contract: newest bar is display-only; never promote incomplete history.
 if(bars.length!==rows.length||bars.some((b,i)=>b.closed&&!rows[i].complete))throw Error("INCOMPLETE_OR_INVALID_HISTORY");
 if(bars.filter(b=>b.closed).length<Contract.PERIOD[tf]+1)throw Error("INSUFFICIENT_HISTORY");
 return {ok:true,tf,symbol:"XAU/USD",schemaVersion:3,provider:"OANDA_V20",feedId:"oanda:practice:XAU_USD:bid:utc",priceBasis:"BID",instrumentType:"SPOT",source:"oanda practice XAU_USD (bid, UTC) @ "+new Date(now).toISOString(),generatedAt:new Date(now).toISOString(),fetchedAt:new Date(now).toISOString(),sessionCompleteness:"UNVERIFIED",lastBarTime:bars.at(-1).t,lastPrice:bars.at(-1).c,bars};
}
export function createFeed({fetchImpl=(...args)=>fetch(...args),clock=()=>Date.now(),ttl=30000}={}){
 const cache=new Map(),pending=new Map();
 return async function get(tf,env){
  if(env?.HELIX_CANDLE_PROVIDER!=="oanda-practice"||env?.HELIX_OANDA_DATA_PERMISSION!=="confirmed")throw Error("PROVIDER_NOT_AUTHORIZED");
  if(typeof env.OANDA_API_TOKEN!=="string"||env.OANDA_API_TOKEN.length<10)throw Error("BROKER_CREDENTIALS_NOT_CONFIGURED");
  if(!Object.hasOwn(G,tf))throw Error("UNSUPPORTED_TF");
  const cached=cache.get(tf);
  if(cached&&clock()-cached.at<ttl)return cached.doc;
  if(pending.has(tf))return pending.get(tf);
  const promise=(async()=>{
   const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),8000);
   try{
    const url="https://api-fxpractice.oanda.com/v3/instruments/XAU_USD/candles?"+new URLSearchParams({granularity:G[tf],count:String(Contract.LIMIT[tf]),price:"B",smooth:"false",dailyAlignment:"0",alignmentTimezone:"UTC",weeklyAlignment:"Monday"});
    const r=await fetchImpl(url,{method:"GET",headers:{Authorization:"Bearer "+env.OANDA_API_TOKEN,Accept:"application/json"},signal:ctrl.signal});
    if(!r.ok)throw Error("HTTP_"+r.status);
    const doc=normalize(await r.json(),tf,clock());
    if(cached&&doc.lastBarTime<cached.doc.lastBarTime)throw Error("REGRESSING_PROVIDER_DATA");
    cache.set(tf,{at:clock(),doc});return doc;
   }catch(e){if(cached)return {...cached.doc,frameError:"REFRESH_FAILED",fetchedAt:new Date(clock()).toISOString()};throw Error("OANDA_CANDLES_UNAVAILABLE");}
   finally{clearTimeout(timer);}
  })();
  pending.set(tf,promise);try{return await promise;}finally{pending.delete(tf);}
 };
}
export const getOandaCandles=createFeed();
