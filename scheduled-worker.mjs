import { DurableObject } from 'cloudflare:workers';
import { probe, summarize } from './probe.mjs';
import { readiness } from './uptime-readiness.mjs';
const objectName='private-draw-monitor-v1';
export class PrivateMonitorState extends DurableObject {
  constructor(ctx,env){super(ctx,env);ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS observations (at INTEGER PRIMARY KEY, payload TEXT NOT NULL)');}
  async runCheck(){
    const observation=await probe({key:this.env.MONITOR_API_KEY,fetcher:(url,options)=>fetch(url,{...options,redirect:'manual'})});
    observation.source='Cloudflare scheduled Worker, separate from the API';
    const at=Date.parse(observation.observedAt);
    this.ctx.storage.transactionSync(()=>{
      this.ctx.storage.sql.exec('INSERT OR REPLACE INTO observations(at,payload) VALUES(?,?)',at,JSON.stringify(observation));
      this.ctx.storage.sql.exec('DELETE FROM observations WHERE at < ?',at-30*86400000);
    });
    return observation;
  }
  latest(){return JSON.parse(this.ctx.storage.sql.exec('SELECT payload FROM observations ORDER BY at DESC LIMIT 1').toArray()[0]?.payload??'null');}
  history(){
    const observations=this.ctx.storage.sql.exec('SELECT payload FROM observations WHERE at >= ? ORDER BY at LIMIT 9000',Date.now()-30*86400000).toArray().map(row=>JSON.parse(row.payload));
    const incidents=[];let active;
    for(const o of observations){if(o.overall!==true&&!active){active={startedAt:o.observedAt,type:o.overall===false?'api_check_failure':'monitor_configuration',status:'investigating'};incidents.unshift(active);}else if(o.overall===true&&active){active.resolvedAt=o.observedAt;active.status='resolved';active=null;}}
    return {observations,incidents,alertTests:[],summary:summarize(observations),generatedAt:new Date().toISOString(),schedule:{intervalSeconds:300,staleAfterSeconds:900,source:'Cloudflare Cron Triggers; UptimeRobot checks independently',note:'Sampled checks, not continuous uptime. Monitor staleness is a pipeline fault, not proof of an API outage.'}};
  }
}
const state=env=>env.MONITOR_STATE.get(env.MONITOR_STATE.idFromName(objectName));
export default {
  async fetch(request,env){
    const path=new URL(request.url).pathname;
    if(path==='/data/status.json'&&['GET','HEAD'].includes(request.method))return new Response(request.method==='HEAD'?null:JSON.stringify(await state(env).history()),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*'}});
    return readiness(request,{fetcher:async()=>Response.json(await state(env).latest())});
  },
  async scheduled(_event,env){await state(env).runCheck();},
};
