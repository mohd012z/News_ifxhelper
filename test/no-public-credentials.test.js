'use strict';

const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'..');

const data=fs.readFileSync(path.join(root,'xauusd-data.js'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
const live=fs.readFileSync(path.join(root,'live.js'),'utf8');

assert(!/twelveDataApiKey\s*:\s*["'][^"']+["']/.test(data),'public client data must not embed a Twelve Data API key');
assert(data.includes('No provider API keys embedded in public client assets'),'credential policy marker missing');
assert(!/wss:\/\/ws\.twelvedata\.com\/v1\/quotes\/price\?apikey=[A-Za-z0-9_-]+/.test(data+app+live),'literal Twelve Data websocket credential must not appear in client files');

const runtime=fs.readFileSync(path.join(root,'bbma-runtime.js'),'utf8');
assert(runtime.includes('https://api.gold-api.com/price/XAU') && runtime.includes('setInterval(pollQuote,30000)'), 'bounded 30-second key-free quote loop missing');
assert(runtime.includes('if(quotePending || document.hidden)return;'),'quote polling must prevent overlap and suspend hidden tabs');
assert(runtime.includes("ingest(j.price,j.updatedAt,'Gold API')"),'quote must preserve provider timestamp even when price is unchanged');
assert(runtime.includes('.finally(function(){quotePending=false;})'),'quote polling must release request guard');
console.log('public credential regression tests passed');
