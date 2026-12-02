const source='https://marjanskrobot.github.io/random-al-status/data/latest.json';
const staleAfterMs=15*60*1000;
export async function readiness(request,{fetcher=fetch,now=Date.now}={}){
  const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff'};
  if(new URL(request.url).pathname!=='/health')return new Response(null,{status:404,headers});
  if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}});
  let status='monitor_unavailable',observedAt=null;
  try{
    const response=await fetcher(source,{headers:{Accept:'application/json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(10000),redirect:'manual',cache:'no-cache'});
    if(response.status===200){
      const body=await response.text();if(body.length>65536)throw new Error('Observation exceeds limit.');
      const latest=JSON.parse(body),at=Date.parse(latest.observedAt);
      if(Number.isFinite(at)&&at<=now()+120000){
        observedAt=new Date(at).toISOString();
        if(now()-at>staleAfterMs)status='monitor_stale';
        else if(latest.overall===true&&latest.privateDraw?.available===true&&latest.privateDraw.replay===true&&latest.privateDraw.exactRetry===true&&latest.privateDraw.privateAccess===true)status='ok';
        else status=latest.overall===false?'private_draw_check_failed':'monitor_configuration';
      }
    }
  }catch{/* Fail closed when the independently hosted observation is unavailable. */}
  return new Response(request.method==='HEAD'?null:JSON.stringify({status,observedAt,staleAfterSeconds:staleAfterMs/1000}),{status:status==='ok'?200:503,headers});
}
export default {fetch:request=>readiness(request)};
