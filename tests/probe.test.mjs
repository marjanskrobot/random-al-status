import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { probe, summarize } from '../probe.mjs';
const fixture=JSON.parse(await readFile(new URL('./fixture.json',import.meta.url)));
function fetcher({tamper=false,auth=false,privacyFailure=false}={}) {
  return async (url,options) => {
    if(url.endsWith('/api/health'))return Response.json({status:'ok'});
    if(url.includes('/api/outcome?'))return Response.json({}, {status:privacyFailure?200:404});
    assert.equal(options.method,'POST');assert.equal(options.headers['x-api-key'],'synthetic-key');
    if(auth)return Response.json({}, {status:401});
    return Response.json(tamper?{...fixture,outcome:[999]}:fixture);
  };
}
test('real replay, exact retry and owner-isolation checks expose only aggregate metadata',async()=>{
  const result=await probe({key:'synthetic-key',clientSeed:fixture.clientSeed,fetcher:fetcher()});
  assert.equal(result.overall,true);assert.equal(result.privateDraw.replay,true);
  const output=JSON.stringify(result);
  for(const secret of ['synthetic-key',fixture.serverSeed,fixture.shortId,fixture.clientSeed])assert.equal(output.includes(secret),false);
});
test('tampering and leaked private access fail; monitor credential failures remain unknown',async()=>{
  assert.equal((await probe({key:'synthetic-key',clientSeed:fixture.clientSeed,fetcher:fetcher({tamper:true})})).overall,false);
  assert.equal((await probe({key:'synthetic-key',clientSeed:fixture.clientSeed,fetcher:fetcher({privacyFailure:true})})).overall,false);
  const rejected=await probe({key:'synthetic-key',clientSeed:fixture.clientSeed,fetcher:fetcher({auth:true})});
  assert.equal(rejected.overall,null);assert.equal(rejected.reason,'monitor_credentials_or_quota');
});
test('availability excludes inconclusive results and marks stale samples and sampling gaps',()=>{
  const start=Date.parse('2026-12-02T10:00:00Z');
  const rows=[{observedAt:new Date(start).toISOString(),overall:true,health:{latencyMs:20}},{observedAt:new Date(start+600000).toISOString(),overall:null},{observedAt:new Date(start+900000).toISOString(),overall:false,health:{latencyMs:40}}];
  const summary=summarize(rows,start+900000);
  assert.equal(summary.measuredAvailability,.5);assert.equal(summary.knownChecks,2);assert.equal(summary.missingSlots,1);assert.equal(summary.healthLatency.p95Ms,40);
  assert.equal(summarize(rows,start+1900000).state,'unknown');
});
