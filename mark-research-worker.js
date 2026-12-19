/* Local-only browser research; no data leaves the device. */
importScripts('./lib/mark-engine.js','./lib/bbma-supply-demand.js','./lib/bbma-smc.js','./lib/mark-research.js');
self.onmessage=function(e){try{
 const {bars,ms,cost}=e.data;
 if(!MarkResearch.validSeries(bars)||bars.length<150||bars.length>5000)throw Error('Need 150–5000 closed candles');
 const split=Math.floor(bars.length*.7),rows=[];
 for(let m=0;m<MarkResearch.models.length;m++){
  const dev=MarkResearch.replay(bars,m,ms,cost,59,split);
  const holdout=MarkResearch.replay(bars,m,ms,cost,split,bars.length);
  rows.push({name:MarkResearch.models[m],dev,holdout});
  self.postMessage({progress:m+1,total:MarkResearch.models.length});
 }
 self.postMessage({rows,split,count:bars.length});
}catch(err){self.postMessage({error:String(err.message||err)});}};
