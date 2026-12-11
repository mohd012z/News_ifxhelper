(function(){'use strict';
const el=document.getElementById('mark-panel');if(!el)return;
const tf=el.querySelector('select'),mode=el.querySelectorAll('select')[1],out=el.querySelector('pre');
let last='';
function render(){try{
 const rt=window.BBMARuntime, rows=rt&&rt.frames[tf.value];
 if(!window.MarkScan||!rt||!rt.realTfs[tf.value]||!Array.isArray(rows)){out.textContent='WAIT — real history unavailable';return;}
 // The newest bar can still be forming. Mixed/live synthetic bars are not accepted.
 const closed=rows.slice(0,-1).filter(b=>b.source==='REAL_DUKASCOPY');
 if(closed.length!==rows.length-1){out.textContent='WAIT — unverified/mixed candle history';return;}
 const key=tf.value+'|'+mode.value+'|'+closed.length+'|'+JSON.stringify(closed[closed.length-1]);
 if(key===last)return;last=key;
 const r=window.MarkScan(closed,Number(mode.value));
 const fmt=x=>Number.isFinite(x)?x.toFixed(3):'—';
 out.textContent='Historical setup only · '+tf.value+' · '+(closed.length?closed[closed.length-1].time:'—')+'\n'+(r.direction>0?'BUY SETUP':r.direction<0?'SELL SETUP':'WAIT')+' — '+r.reason+'\nEMA20 '+fmt(r.ema)+' | SMA20 '+fmt(r.sma)+'\nEntry '+fmt(r.entry)+' | SL '+fmt(r.sl)+'\nTP1 '+fmt(r.tp1)+' | TP2 '+fmt(r.tp2)+'\nNo live order / news or spread verification.';
 }catch(e){out.textContent='WAIT — Mark data error';}}
 tf.addEventListener('change',()=>{last='';render()});mode.addEventListener('change',()=>{last='';render()});window.addEventListener('bbma-runtime-updated',render);render();
})();