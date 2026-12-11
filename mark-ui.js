(function(){'use strict';
const el=document.getElementById('mark-panel');if(!el)return;
const tf=el.querySelector('select'),mode=el.querySelectorAll('select')[1],out=el.querySelector('pre'),strict=el.querySelector('#mark-strict'),show=el.querySelector('#mark-show');
let key='',cached=null;
function overlay(r){const chart=window.BBMAFullView;if(chart&&chart.setMarkPlan)chart.setMarkPlan(show.checked?r:null,tf.value);}
function wait(msg){key='';cached=null;overlay(null);out.textContent=msg;}
function render(){try{
 const rt=window.BBMARuntime, rows=rt&&rt.frames[tf.value];
 if(!window.MarkScan||!rt||!rt.realTfs[tf.value]||!Array.isArray(rows))return wait('WAIT — real history unavailable');
 const closed=rows.slice(0,-1);
 if(closed.some(b=>b.source!=='REAL_DUKASCOPY'))return wait('WAIT — unverified/mixed candle history');
 const next=tf.value+'|'+mode.value+'|'+strict.checked+'|'+JSON.stringify(closed);
 if(next!==key){cached=window.MarkScan(closed,Number(mode.value),strict.checked);key=next;}
 const r=cached;overlay(r);
 const fmt=x=>Number.isFinite(x)?x.toFixed(3):'—';
 const chart=window.BBMAFullView;
 out.textContent='Historical setup only · '+tf.value+' · '+(closed.length?closed[closed.length-1].time:'—')+'\n'+(r.direction?r.orderType:'WAIT')+' — '+r.reason+'\nEMA20 '+fmt(r.ema)+' | SMA20 '+fmt(r.sma)+'\nRetest zone '+fmt(r.zoneLow)+' – '+fmt(r.zoneHigh)+' | '+(r.confluence?'S/R overlap':'No verified overlap')+'\nEntry '+fmt(r.entry)+' | SL '+fmt(r.sl)+'\nTP1 '+fmt(r.tp1)+' | TP2 '+fmt(r.tp2)+'\n'+(chart&&chart.tf!==tf.value?'Select matching chart TF to show overlay.\n':'')+'Historical order plan, not executed. No verified live news/spread.';
 }catch(e){wait('WAIT — Mark data error');}}
 [tf,mode,strict,show].forEach(x=>x.addEventListener('change',render));window.addEventListener('bbma-runtime-updated',render);window.addEventListener('mark-chart-ready',render);render();
})();