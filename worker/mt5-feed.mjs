// Read-only broker data ingestion. Private feed, no mixed sources or fake candles.
export const TFS=["M1","M2","M3","M4","M5","M6","M10","M12","M15","M20","M30","H1","H2","H3","H4","H6","H8","H12","D1","W1","MN1"];
export function canonicalSymbol(s){const x=String(s??"").trim().toUpperCase();return ["GOLD","XAU/USD","XAUUSD"].includes(x)?"XAUUSD":x;}
const SYMBOLS=new Set(["XAUUSD","BTCUSD","EURUSD","GBPUSD","USDJPY","XAGUSD","US30","NAS100","USOIL"]);
const MAX_BODY=100000,MAX_BARS=240,STALE_MS=45000;
function plain(x){return x!==null && typeof x==="object"&&!Array.isArray(x)}
function id(x){return typeof x==="string"&&/^[A-Za-z0-9_. -]{1,100}$/.test(x)}
function time(x){return Number.isSafeInteger(x)&&x>=946684800000&&x<4102444800000}
function positive(x){return typeof x==="number"&&Number.isFinite(x)&&x>0}
function assert(ok,message){if(!ok)throw new TypeError(message)}
function cleanBars(a,max){
  assert(Array.isArray(a)&&a.length>0&&a.length<=max,"invalid bars length");
  let prev=0;
  return a.map(b=>{
    assert(plain(b)&&time(b.t)&&b.t>prev&&[b.o,b.h,b.l,b.c].every(positive)&&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c)&&b.h>=b.l&&Number.isSafeInteger(b.v)&&b.v>=0,"invalid broker candle");
    prev=b.t; return {t:b.t,o:b.o,h:b.h,l:b.l,c:b.c,v:b.v};
  });
}
export function validateBatch(x){
  assert(plain(x)&&x.version===1&&SYMBOLS.has(canonicalSymbol(x.symbol))&&id(x.brokerSymbol)&&id(x.broker),"invalid feed identity");
  const platform=x.platform??"MT5";assert(["MT4","MT5","CTRADER"].includes(platform),"invalid platform");
  const q=x.quote;
  assert(plain(q)&&positive(q.bid)&&positive(q.ask)&&q.ask>=q.bid&&time(q.tickTime),"invalid quote");
  assert(plain(x.frames)&&Object.keys(x.frames).length>=1&&Object.keys(x.frames).length<=TFS.length,"invalid frames");
  const frames={};
  for(const [tf,b] of Object.entries(x.frames)){assert(TFS.includes(tf),"invalid timeframe");frames[tf]=cleanBars(b,2);}
  let history=null;
  if(x.history!=null){assert(plain(x.history)&&TFS.includes(x.history.tf),"invalid history timeframe");history={tf:x.history.tf,bars:cleanBars(x.history.bars,MAX_BARS)};}
  return {version:1,platform,symbol:canonicalSymbol(x.symbol),brokerSymbol:x.brokerSymbol,broker:x.broker,quote:{bid:q.bid,ask:q.ask,tickTime:q.tickTime},frames,history};
}
export function mergeBars(old=[],next=[]){
  const m=new Map(old.map(b=>[b.t,b]));
  for(const b of next)m.set(b.t,b);
  return [...m.values()].sort((a,b)=>a.t-b.t).slice(-MAX_BARS);
}
export function acceptBatch(old,x,now){
  if(old){
    assert((old.platform??"MT5")===(x.platform??"MT5")&&old.broker===x.broker&&old.brokerSymbol===x.brokerSymbol&&old.symbol===x.symbol,"source changed; separate feed required");
    assert(x.quote.tickTime>=old.quote.tickTime,"out of order quote");
    if(x.quote.tickTime===old.quote.tickTime)assert(x.quote.bid===old.quote.bid&&x.quote.ask===old.quote.ask,"same timestamp conflicting quote");
  }
  const observed=old&&x.quote.tickTime>old.quote.tickTime?now:old?.quoteObservedAt??null;
  // Keep recent tails of every TF across rotations; current frames remain exact latest batch.
  const tailFrames={...(old?.tailFrames||old?.frames||{})};
  for(const [tf,bars] of Object.entries(x.frames))tailFrames[tf]=mergeBars(tailFrames[tf],bars).slice(-12);
  return {platform:x.platform??"MT5",symbol:x.symbol,broker:x.broker,brokerSymbol:x.brokerSymbol,quote:x.quote,frames:x.frames,tailFrames,receivedAt:now,quoteObservedAt:observed};
}
export function quoteState(x,now){
  if(!x)return "NO_DATA";
  if(!Number.isFinite(x.receivedAt)||now<x.receivedAt||now-x.receivedAt>STALE_MS)return "STALE";
  if(x.quoteObservedAt==null)return "WAITING_NEW_TICK";
  if(!Number.isFinite(x.quoteObservedAt)||now<x.quoteObservedAt)return "STALE";
  return now-x.quoteObservedAt>STALE_MS?"STALE":"LIVE";
}
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
function authorized(req,secret){
  if(typeof secret!=="string"||secret.length<32)return false;
  const a=req.headers.get("Authorization")||"",b="Bearer "+secret;
  if(a.length!==b.length)return false;
  let diff=0;for(let i=0;i<b.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function boundedJson(req){
  const declared=Number(req.headers.get("Content-Length")||0);
  if(declared>MAX_BODY||!req.body)throw new RangeError("body limit");
  const reader=req.body.getReader();let n=0;const parts=[];
  while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>MAX_BODY){await reader.cancel();throw new RangeError("body limit");}parts.push(value);}
  const data=new Uint8Array(n);let offset=0;for(const p of parts){data.set(p,offset);offset+=p.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
}
// DO SQLite-backed KV. At most two keys written per accepted batch.
export class Mt5Feed {
  constructor(state){this.state=state;}
  async fetch(req){
    const u=new URL(req.url);
    if(req.method==="POST"){
      try{
        const x=validateBatch(await req.json()),now=Date.now();
        return await this.state.storage.transaction(async txn=>{
          const old=await txn.get("current");
          if(old&&now-old.receivedAt<9000)return json({ok:false,error:"rate limited"},429);
          const next=acceptBatch(old,x,now);
          if(x.history){
            const key="h:"+x.history.tf;
            const bars=mergeBars(await txn.get(key)||[],x.history.bars);
            await txn.put(key,bars);
          }
          await txn.put("current",next);
          return json({ok:true,receivedAt:now});
        });
      }catch(e){if(e instanceof TypeError||e instanceof SyntaxError)return json({ok:false,error:e.message},409);return json({ok:false,error:"storage unavailable"},503);}
    }
    if(req.method!=="GET")return json({ok:false,error:"method"},405);
    try{
      const old=await this.state.storage.get("current");
      if(!old)return json({ok:false,state:"NO_DATA"},404);
      const frames={};
      if(u.searchParams.get("history")==="1"){
        const records=await this.state.storage.list({prefix:"h:"});
        for(const [key,bars] of records)frames[key.slice(2)]=bars;
      }
      for(const [tf,bars] of Object.entries(u.searchParams.get("history")==="1"?(old.tailFrames||old.frames):old.frames))frames[tf]=mergeBars(frames[tf],bars);
      return json({ok:true,symbol:old.symbol,broker:old.broker,brokerSymbol:old.brokerSymbol,quote:old.quote,receivedAt:old.receivedAt,quoteObservedAt:old.quoteObservedAt,state:quoteState(old,Date.now()),platform:old.platform??"MT5",frames,liveTfs:Object.keys(old.frames),timeBasis:old.platform==="CTRADER"?"UTC":"broker_server_clock_not_utc"});
    }catch(e){return json({ok:false,error:"storage unavailable"},503);}
  }
}
export async function brokerRoute(req,env){
  const u=new URL(req.url),ingest=u.pathname==="/api/mt5/ingest",read=u.pathname==="/api/mt5/snapshot";
  if(!ingest&&!read)return json({ok:false,error:"not found"},404);
  if((ingest&&req.method!=="POST")||(read&&req.method!=="GET"))return json({ok:false,error:"method"},405);
  if(!env?.MT5_FEED||!env.MT5_INGEST_TOKEN||!env.MT5_READ_TOKEN||env.MT5_INGEST_TOKEN===env.MT5_READ_TOKEN)return json({ok:false,error:"broker feed not configured"},503);
  if(!authorized(req,ingest?env.MT5_INGEST_TOKEN:env.MT5_READ_TOKEN))return json({ok:false,error:"unauthorized"},401);
  try{
    if(ingest){
      const x=validateBatch(await boundedJson(req));
      const obj=env.MT5_FEED.get(env.MT5_FEED.idFromName(x.platform==="MT5"?x.symbol:x.platform+":"+x.symbol));
      return obj.fetch(new Request("https://mt5.internal/ingest",{method:"POST",body:JSON.stringify(x),headers:{"Content-Type":"application/json"}}));
    }
    const symbol=canonicalSymbol(u.searchParams.get("symbol")||"XAUUSD");
    const platform=(u.searchParams.get("platform")||"MT5").toUpperCase();
    if(!["MT4","MT5","CTRADER"].includes(platform))return json({ok:false,error:"unknown platform"},400);
    if(!SYMBOLS.has(symbol))return json({ok:false,error:"unknown symbol"},400);
    return env.MT5_FEED.get(env.MT5_FEED.idFromName(platform==="MT5"?symbol:platform+":"+symbol)).fetch(new Request("https://mt5.internal/snapshot?history="+(u.searchParams.get("history")==="1"?"1":"0")));
  }catch(e){return json({ok:false,error:e instanceof RangeError?"body too large":e instanceof TypeError||e instanceof SyntaxError?"invalid batch":"feed unavailable"},e instanceof RangeError?413:e instanceof TypeError||e instanceof SyntaxError?400:503);}
}
