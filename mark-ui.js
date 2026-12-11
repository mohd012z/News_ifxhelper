(function(){'use strict';
const el=document.getElementById('mark-panel');if(!el)return;
const tf=el.querySelector('select'),mode=el.querySelectorAll('select')[1],out=el.querySelector('pre'),strict=el.querySelector('#mark-strict'),show=el.querySelector('#mark-show'),model=el.querySelector('#mark-model');
const file=el.querySelector('#mark-csv'),symbol=el.querySelector('#mark-symbol'),cost=el.querySelector('#mark-cost'),csvTf=el.querySelector('#mark-csv-tf'),go=el.querySelector('#mark-run'),stop=el.querySelector('#mark-stop'),status=el.querySelector('#mark-progress'),results=el.querySelector('#mark-results');
const tfMs={M1:60000,M2:120000,M3:180000,M4:240000,M5:300000,M6:360000,M10:600000,M12:720000,M15:900000,M20:1200000,M30:1800000,H1:3600000,H2:7200000,H3:10800000,H4:14400000,H6:21600000,H8:28800000,H12:43200000,D1:86400000,W1:604800000,MN1:2592000000};
let key='',cached=null,worker=null,runId=0;
function overlay(r){const chart=window.BBMAFullView;if(chart&&chart.setMarkPlan)chart.setMarkPlan(show.checked&&r&&r.direction?{...r,orderType:'HIST '+r.orderType}:null,tf.value);}
function wait(msg){key='';cached=null;overlay(null);out.textContent=msg;}
function historical(){
 const rt=window.BBMARuntime,s=rt?.snapshot(),rows=rt?.frames[tf.value];
 if(!s||!rt.realTfs[tf.value]||!Array.isArray(rows))return [];
 const broker=['MT4_BROKER_ONLY','MT5_BROKER_ONLY','CTRADER_BROKER_ONLY'].includes(s.source);
 if(broker?s.frameHealth?.[tf.value]?.state!=='LIVE':s.source!=='DUKASCOPY_SPOT_BID'||s.frameHealth?.[tf.value]?.state!=='SNAPSHOT')return [];
 const expected=broker?(s.platform||'MT5')+'_BROKER':'REAL_DUKASCOPY';
 if(rows.some(b=>b.source!==expected))return [];
 // Always exclude the most recent potentially forming candle.
 return rows.slice(0,-1);
}
function render(){try{
 mode.disabled=model.value!=='v2';strict.disabled=model.value!=='v2';
 if(!window.MarkScan||!window.MarkResearch)return wait('WAIT — Mark engine unavailable');
 const closed=historical();if(closed.length<60)return wait('WAIT — stale, unverified or fewer than 60 closed provider candles');
 const snapshot=window.BBMARuntime.snapshot();
 if((model.value==='8'||model.value==='9')&&snapshot.timeBasis!=='UTC')return wait('WAIT — MTF models require verified UTC candle alignment');
 if(model.value==='8'&& ![60000,300000,900000,1800000,3600000,14400000].includes(tfMs[tf.value]))return wait('WAIT — E9 4x grouping unsupported on selected timeframe');
 const next=window.BBMARuntime.snapshot().source+'|'+(window.BBMARuntime.snapshot().broker||'')+'|'+tf.value+'|'+mode.value+'|'+model.value+'|'+strict.checked+'|'+JSON.stringify(closed);
 if(next!==key){cached=model.value==='v2'?window.MarkScan(closed,Number(mode.value),strict.checked):window.MarkResearch.plan(closed,Number(model.value),tfMs[tf.value]);key=next;}
 const r=cached;overlay(r);
 const fmt=x=>Number.isFinite(x)?x.toFixed(3):'—';const chart=window.BBMAFullView;
 out.textContent='HISTORICAL / '+snapshot.source+' / '+snapshot.timeBasis+' · '+tf.value+' · '+closed[closed.length-1].time+'\n'+(r.direction?r.orderType:'WAIT')+' — '+r.reason+'\nRetest zone '+fmt(r.zoneLow)+' – '+fmt(r.zoneHigh)+' | '+(r.confluence?'S/R overlap':'No verified overlap')+'\nEntry '+fmt(r.entry)+' | SL '+fmt(r.sl)+'\nTP1 '+fmt(r.tp1)+' | TP2 '+fmt(r.tp2)+'\n'+(chart&&chart.tf!==tf.value?'Select matching chart TF to show overlay.\n':'')+'Historical research only; no verified execution, spread or news clearance.';
 }catch(e){wait('WAIT — Mark data error');}}
 [tf,mode,strict,show,model].forEach(x=>x.addEventListener('change',render));window.addEventListener('bbma-runtime-updated',render);window.addEventListener('mark-chart-ready',render);
 function cancel(message){runId++;if(worker)worker.terminate();worker=null;go.disabled=false;stop.disabled=true;status.textContent=message;}
 stop.addEventListener('click',()=>cancel('Cancelled — no result retained'));
 [file,symbol,cost,csvTf].forEach(x=>x.addEventListener('change',()=>{cancel('Inputs changed — run comparison again');results.textContent='';}));
 go.addEventListener('click',async()=>{cancel('Preparing research data');results.textContent='';const id=runId;go.disabled=true;stop.disabled=false;
 try{
  const f=file.files[0];if(!f)throw Error('Import broker OHLC CSV first (no mixed chart feed backtest).');
  if(f.size>2000000)throw Error('CSV maximum 2 MB');
  const bars=window.MarkResearch.parseCSV(await f.text()).slice(0,-1);if(id!==runId)return;
  const ms=tfMs[csvTf.value],c=Number(cost.value);if(!ms||['W1','MN1'].includes(csvTf.value)||!cost.value.trim()||!Number.isFinite(c)||c<0)throw Error('Choose timeframe and nonnegative round-trip price cost');
  if(bars.length<150)throw Error('Need at least 150 closed rows after last row removal');
  if(bars.some((b,i)=>i&&(Date.parse(b.time)-Date.parse(bars[i-1].time))%ms!==0))throw Error('CSV timestamps inconsistent with selected timeframe');
  worker=new Worker('./mark-research-worker.js');
  const source=symbol.value+' / '+csvTf.value+' / '+f.name+' / cost '+c+' price units';
  worker.onerror=()=>{if(id===runId)cancel('Research worker unavailable — no result');};
  worker.onmessage=e=>{if(id!==runId)return;const d=e.data;
   if(d.error){cancel(d.error);return;}
   if(d.progress){status.textContent='Comparing '+d.progress+'/'+d.total;return;}
   if(!d.rows)return;cancel(source+' · '+d.count+' bars · 70/30 split at '+bars[d.split].time+' · descriptive only');
   const fmt=x=>Number.isFinite(x)?x.toFixed(2):'—';
   const table=document.createElement('table');table.className='mtable';
   const headings=['Model','Dev trades','Dev E(R)','Holdout trades','Holdout E(R)','PF','Win %','Fill %','DD R','MAE bound','MFE bound','Net R','Ambiguous','Open','Gap skips'];
   const head=table.createTHead().insertRow();headings.forEach(x=>{const th=document.createElement('th');th.textContent=x;head.appendChild(th);});
   const body=table.createTBody();
   d.rows.forEach(x=>{const a=x.dev,b=x.holdout,row=body.insertRow();
    [x.name,a.closed,fmt(a.expectancy),b.closed,fmt(b.expectancy),fmt(b.profitFactor),fmt(b.winRate==null?null:b.winRate*100),fmt(b.fillRate==null?null:b.fillRate*100),fmt(b.maxDrawdownR),fmt(b.maeUpper),fmt(b.mfeUpper),fmt(b.netR),b.ambiguous,b.open,b.gapSkipped].forEach(v=>{row.insertCell().textContent=String(v??'—');});
   });results.appendChild(table);
   const note=document.createElement('p');note.className='note';note.textContent='Holdout metrics except Dev columns. Small samples are inconclusive; no auto-ranking. MAE/MFE use whole-bar bounds; ambiguous stop/target = stop first. Gap beyond target skipped; open positions excluded. Costs are user estimates, not broker tick data.';results.appendChild(note);
  };worker.postMessage({bars,ms,cost:c});
 }catch(e){if(id===runId)cancel(String(e.message||e));}
 });
 render();
})();