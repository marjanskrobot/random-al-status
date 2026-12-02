import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { verifyOutcome } from './api-verifier.mjs';

export async function probe({ key, fetcher = fetch, origin = 'https://api.random.al', clientSeed = 'synthetic-external-monitor-' + randomUUID() }) {
  const observation = { observedAt: new Date().toISOString(), source: 'GitHub-hosted Linux runner', health: null, privateDraw: null, overall: null };
  const seed = clientSeed;
  async function call(path, body, authenticated = true) {
    const started = performance.now();
    const response = await fetcher(origin + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', ...(authenticated ? { 'x-api-key': key } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json', 'Idempotency-Key': seed }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    const latencyMs = Math.round(performance.now()-started);
    if (text.length > 65536) throw new Error('response_limit');
    let data;try { data = JSON.parse(text); } catch { data = null; }
    return { status: response.status, data, text, latencyMs };
  }
  try {
    const health = await call('/api/health',undefined,false);
    observation.health = { available: health.status === 200 && health.data?.status === 'ok', httpStatus: health.status, latencyMs: health.latencyMs };
  } catch { observation.health = { available: false, reason: 'request_failed' }; }
  if (!key) { observation.reason = 'monitor_credentials_missing'; return observation; }
  try {
    const params = { clientSeed: seed, count: 3, min: 1, max: 100 };
    const draw = await call('/api/ints',params);
    if ([401,403,429].includes(draw.status)) { observation.reason = 'monitor_credentials_or_quota'; return observation; }
    const valid = draw.status === 200 && draw.data?.permalink === null && verifyOutcome(draw.data).verified === true
      && draw.data.clientSeed === seed && draw.data.count === 3 && draw.data.min === 1 && draw.data.max === 100
      && Array.isArray(draw.data.outcome) && draw.data.outcome.length === 3 && draw.data.outcome.every(n=>Number.isInteger(n)&&n>=1&&n<=100);
    if (!valid) { observation.privateDraw = { available: false, httpStatus: draw.status, latencyMs: draw.latencyMs, reason: 'draw_or_replay_failed' }; }
    else {
      const retry = await call('/api/ints',params);
      const privateLookup = await call('/api/outcome?shortId='+encodeURIComponent(draw.data.shortId),undefined,false);
      observation.privateDraw = { available: retry.status === 200 && retry.text === draw.text && privateLookup.status === 404, httpStatus: draw.status, latencyMs: draw.latencyMs,
        replay: true, exactRetry: retry.status === 200 && retry.text === draw.text, privateAccess: privateLookup.status === 404 };
    }
  } catch { observation.privateDraw = { available: false, reason: 'request_failed' }; }
  observation.overall = observation.health.available && observation.privateDraw.available;
  return observation;
}

export function summarize(observations, now = Date.now()) {
  const since = observations[0]?.observedAt ?? null;
  const latest = observations.at(-1);
  const known = observations.filter(o=>typeof o.overall==='boolean');
  const passed = known.filter(o=>o.overall).length;
  const slots = new Set(observations.map(o=>Math.floor(Date.parse(o.observedAt)/300000)));
  const expectedSlots = since ? Math.floor(now/300000)-Math.floor(Date.parse(since)/300000)+1 : 0;
  const latency = component => {
    const values=observations.map(o=>o[component]?.latencyMs).filter(Number.isFinite).sort((a,b)=>a-b);
    return values.length ? { samples: values.length, medianMs: values[Math.ceil(values.length*.5)-1], p95Ms: values[Math.ceil(values.length*.95)-1] } : null;
  };
  return { since, latestAt: latest?.observedAt ?? null, state: !latest || now-Date.parse(latest.observedAt)>900000 ? 'unknown' : latest.overall === true ? 'operational' : latest.overall === false ? 'incident' : 'unknown',
    measuredAvailability: known.length ? passed/known.length : null, knownChecks: known.length, passedChecks: passed, unknownChecks: observations.length-known.length,
    expectedSlots, observedSlots: slots.size, missingSlots: Math.max(0,expectedSlots-slots.size), healthLatency:latency('health'), drawLatency:latency('privateDraw') };
}
