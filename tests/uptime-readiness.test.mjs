import test from 'node:test';
import assert from 'node:assert/strict';
import {readiness} from '../uptime-readiness.mjs';
const at=Date.parse('2026-12-02T15:00:00Z');
const observation={observedAt:new Date(at).toISOString(),overall:true,privateDraw:{available:true,replay:true,exactRetry:true,privateAccess:true}};
const request=method=>new Request('https://monitor.example/health',{method});
const fetcher=async()=>Response.json(observation);
test('only fresh independently verified private probes return success; HEAD has no body',async()=>{
  assert.equal((await readiness(request('GET'),{fetcher,now:()=>at+1000})).status,200);
  const head=await readiness(request('HEAD'),{fetcher,now:()=>at+1000});assert.equal(head.status,200);assert.equal(await head.text(),'');
  const stale=await readiness(request('GET'),{fetcher,now:()=>at+900001});assert.equal(stale.status,503);assert.equal((await stale.json()).status,'monitor_stale');
  const failed=await readiness(request('GET'),{fetcher:async()=>Response.json({...observation,overall:false}),now:()=>at});assert.equal(failed.status,503);
  const missing=await readiness(request('GET'),{fetcher:async()=>{throw new Error('offline');},now:()=>at});assert.equal(missing.status,503);
  const future=await readiness(request('GET'),{fetcher,now:()=>at-120001});assert.equal(future.status,503);
  let fetched=false;const denied=await readiness(request('POST'),{fetcher:async()=>{fetched=true;}});assert.equal(denied.status,405);assert.equal(fetched,false);
});
