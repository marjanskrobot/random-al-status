import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { probe, summarize } from './probe.mjs';

const directory='docs/data';await mkdir(directory,{recursive:true});
let state;try { state=JSON.parse(await readFile(directory+'/status.json','utf8')); } catch { state={observations:[],incidents:[],alertTests:[]}; }
const observation=await probe({key:process.env.RANDOM_MONITOR_API_KEY});
state.observations.push(observation);
state.observations=state.observations.filter(o=>Date.parse(o.observedAt)>Date.now()-30*86400000);
const repo=process.env.GITHUB_ALERTS_ENABLED === 'true' ? process.env.GITHUB_REPOSITORY : null;
function issue(title,body) {
  // Alert text is fixed operational metadata, never API inputs, receipts or keys.
  const output=execFileSync('gh',['issue','create','--repo',repo,'--title',title,'--body',body,'--assignee','marjanskrobot'],{encoding:'utf8'}).trim();
  return {url:output,number:Number(output.split('/').at(-1))};
}
const active=state.incidents.find(i=>!i.resolvedAt);
if(observation.overall!==true && !active) {
  const incident={startedAt:observation.observedAt,type:observation.overall===false?'api_check_failure':'monitor_configuration',status:'investigating'};
  if(repo)Object.assign(incident,issue('Random.al monitoring alert: '+incident.type,'An external scheduled check failed at '+incident.startedAt+'. See the public status page and Actions run. No private draw details are published.'));
  state.incidents.unshift(incident);
} else if(observation.overall===true && active) {
  active.resolvedAt=observation.observedAt;active.status='resolved';
  if(repo&&active.number)execFileSync('gh',['issue','close',String(active.number),'--repo',repo,'--comment','External health and private-draw checks recovered at '+observation.observedAt+'.'],{stdio:'ignore'});
}
if(process.env.MONITOR_ALERT_TEST==='true') {
  if(!repo)throw new Error('Alert delivery test requires a GitHub repository.');
  const alert=issue('[TEST] Random.al monitor alert delivery','This is a deliberate alert-delivery test. The API has not been marked down. Generated at '+observation.observedAt+'.');
  execFileSync('gh',['issue','close',String(alert.number),'--repo',repo,'--comment','Alert-delivery test completed; no production outage was simulated.'],{stdio:'ignore'});
  state.alertTests.push({at:observation.observedAt,url:alert.url,dispatch:'GitHub issue assigned to the operator; closed after dispatch'});
}
state.summary=summarize(state.observations);
state.generatedAt=new Date().toISOString();
state.schedule={intervalSeconds:300,staleAfterSeconds:900,source:'GitHub Actions',note:'Scheduled runs may be delayed or missed. Measurements are sampled checks, not continuous uptime.'};
await writeFile(directory+'/status.json',JSON.stringify(state,null,2)+'\n');
await writeFile(directory+'/latest.json',JSON.stringify(observation,null,2)+'\n');
console.log(JSON.stringify({observedAt:observation.observedAt,overall:observation.overall,health:observation.health,privateDraw:observation.privateDraw,reason:observation.reason??null}));
// Persist the failed observation and incident before a workflow can signal failure.
if(observation.overall!==true)process.exitCode=2;
