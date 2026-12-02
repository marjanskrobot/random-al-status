import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
test('scheduled Worker generates, independently verifies and persists only aggregate private-draw observations',async t=>{
  const credentials=JSON.stringify({testSecret:'synthetic-monitor-worker-secret-at-least-thirty-two',keys:[{key:'pk_live_scheduled_fixture',id:'monitor',accountId:'monitor'}]});
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[
    {name:'api',modules:true,script:readFileSync('../random-api/.worker-build/cloudflare/cloudflare-worker.js','utf8'),compatibilityDate:'2026-11-16',compatibilityFlags:['nodejs_compat','enable_request_signal'],durableObjects:{RANDOM_API_STATE:{className:'RandomApiState',useSQLite:true}},bindings:{RANDOM_API_PUBLIC_URL:'https://api.random.al',RANDOM_API_CREDENTIALS:credentials}},
    {name:'monitor',modules:true,script:readFileSync('.worker-build/scheduled-worker.js','utf8'),compatibilityDate:'2026-11-16',compatibilityFlags:['nodejs_compat'],outboundService:'api',durableObjects:{MONITOR_STATE:{className:'PrivateMonitorState',useSQLite:true}},bindings:{MONITOR_API_KEY:'pk_live_scheduled_fixture'}},
  ]}));t.after(()=>mf.dispose());
  const monitor=await mf.getWorker('monitor'),namespace=await mf.getDurableObjectNamespace('MONITOR_STATE','monitor'),stub=namespace.get(namespace.idFromName('private-draw-monitor-v1'));
  assert.equal((await monitor.fetch('https://monitor.example/health')).status,503);
  const observation=await stub.runCheck();assert.equal(observation.overall,true);assert.equal(observation.privateDraw.replay,true);assert.equal(observation.privateDraw.exactRetry,true);assert.equal(observation.privateDraw.privateAccess,true);
  const health=await monitor.fetch('https://monitor.example/health');assert.equal(health.status,200);assert.equal((await health.json()).status,'ok');
  const head=await monitor.fetch(new Request('https://monitor.example/health',{method:'HEAD'}));assert.equal(head.status,200);assert.equal(await head.text(),'');
  const history=await monitor.fetch('https://monitor.example/data/status.json');const text=await history.text(),data=JSON.parse(text);assert.equal(data.observations.length,1);assert.equal(data.summary.knownChecks,1);
  for(const field of ['pk_live_scheduled_fixture','serverSeed','shortId','clientSeed','Idempotency-Key'])assert.equal(text.includes(field),false);
  assert.equal((await monitor.fetch(new Request('https://monitor.example/health',{method:'POST'}))).status,405);
});
