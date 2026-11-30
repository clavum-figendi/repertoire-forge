import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';

const pgn = '1. e4 e5 *';
async function runtime() {
  return new Miniflare({
    modules: [
      {type:'ESModule',path:'test-entry.js',contents:`import {BacksolveJob} from './worker.js';
        export {default} from './worker.js';
        export class TestJob extends BacksolveJob {
          seedWrites(writes) { const state=this.load(); state.writes=writes; this.save(state); }
          snapshot() { return JSON.stringify({state:this.load(),seen:this.count('seen'),queue:this.count('queue')}); }
          pauseAuthorization() { this.pauseAuth=true; }
          waitForPausedAuthorization() { if(this.resumeAuth)return; return new Promise(resolve=>this.onPaused=resolve); }
          releaseAuthorization() { this.resumeAuth?.(); this.resumeAuth=null; }
          async authorize(request,state) {
            await super.authorize(request,state);
            if(this.pauseAuth){this.pauseAuth=false;await new Promise(resolve=>{this.resumeAuth=resolve;this.onPaused?.();});}
          }
          async alarmTime() { return await this.ctx.storage.getAlarm(); }
        }`},
      {type:'ESModule',path:'worker.js',contents:await readFile(new URL('../dist/worker.js',import.meta.url),'utf8')},
      {type:'CompiledWasm',path:'stockfish.wasm',contents:await readFile(new URL('../dist/stockfish.wasm',import.meta.url))},
    ],
    compatibilityDate:'2026-07-30',
    durableObjects:{JOBS:{className:'TestJob',useSQLite:true}},
    outboundService: () => { throw Error('No external network in security regression tests'); },
  });
}
const call=(mf,url,method='GET',data,cap)=>mf.dispatchFetch('http://localhost'+url,{method,headers:{'Content-Type':'application/json',...(cap?{Authorization:'Bearer '+cap}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});

test('aggregate creation admission precedes allocation and preserves existing capabilities',async()=>{
  const mf=await runtime();
  try {
    // Invalid requests must not consume creation capacity.
    for(let i=0;i<10;i++) assert.equal((await call(mf,'/jobs','POST',{platform:'invalid'})).status,400);
    const responses=await Promise.all(Array.from({length:12},()=>call(mf,'/jobs','POST',{platform:'pgn'})));
    const accepted=responses.filter(r=>r.status===201);
    assert.equal(accepted.length,8,'shared daily creation ceiling must be atomic');
    assert.equal(responses.filter(r=>r.status===429).length,4);
    const job=await accepted[0].json();
    assert.equal((await call(mf,'/jobs/'+job.id,'GET',undefined,job.token)).status,200);
    assert.equal((await call(mf,'/jobs/'+job.id,'DELETE',undefined,job.token)).status,200);
    assert.equal((await call(mf,'/health')).status,200);
  } finally {await mf.dispose();}
});

test('unknown UUID dispatch attempts share a finite pre-allocation budget',async()=>{
  const mf=await runtime();
  try {
    let last;
    for(let i=0;i<121;i++) {
      const id=`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
      last=await call(mf,'/jobs/'+id,'GET',undefined,'0'.repeat(64));
      await last.body?.cancel();
    }
    assert.equal(last.status,429,'fabricated ids/capabilities must not evade aggregate admission');
    assert.equal((await call(mf,'/health')).status,200);
  } finally {await mf.dispose();}
});

test('filtered PGN uploads cannot overspend or persist rejected upload ids',async()=>{
  const mf=await runtime();
  try {
    const job=await (await call(mf,'/jobs','POST',{platform:'pgn',minMoves:3,settings:{maxPly:8}})).json();
    const ns=await mf.getDurableObjectNamespace('JOBS'), stub=ns.getByName(job.id);
    await stub.seedWrites(18999);
    const before=await stub.snapshot();
    const rejected=await call(mf,'/jobs/'+job.id+'/pgn','POST',{pgn,uploadId:'filtered-one'},job.token);
    assert.equal(rejected.status,429);
    assert.deepEqual(await stub.snapshot(),before,'budget rejection must be mutation-free');
    // Below the limit an empty filtered final chunk remains valid and retryable.
    await stub.seedWrites(18998);
    const accepted=await call(mf,'/jobs/'+job.id+'/pgn','POST',{pgn,uploadId:'final',final:true},job.token);
    assert.equal(accepted.status,200);
    const final=await stub.snapshot(), decoded=JSON.parse(final);
    assert.equal(decoded.state.inputDone,true);assert.equal(decoded.queue,0);
    assert.equal((await call(mf,'/jobs/'+job.id+'/pgn','POST',{pgn,uploadId:'final',final:true},job.token)).status,200);
    assert.deepEqual(await stub.snapshot(),final,'duplicate upload must be a no-op even at capacity');
  } finally {await mf.dispose();}
});

test('authorization interleaving cannot reuse a stale upload write allowance',async()=>{
  const mf=await runtime();
  try {
    const job=await (await call(mf,'/jobs','POST',{platform:'pgn',minMoves:3,settings:{maxPly:8}})).json();
    const stub=(await mf.getDurableObjectNamespace('JOBS')).getByName(job.id);
    await stub.seedWrites(18998);await stub.pauseAuthorization();
    const first=call(mf,'/jobs/'+job.id+'/pgn','POST',{pgn,uploadId:'paused'},job.token);
    await stub.waitForPausedAuthorization();
    assert.equal((await call(mf,'/jobs/'+job.id+'/pgn','POST',{pgn,uploadId:'other'},job.token)).status,200);
    await stub.releaseAuthorization();
    assert.equal((await first).status,429,'the resumed mutation must reload committed accounting');
    const saved=JSON.parse(await stub.snapshot());assert.equal(saved.seen,1);assert.equal(saved.state.writes,19000);
  } finally {await mf.dispose();}
});

test('unknown allocated job objects have bounded retention',async()=>{
  const mf=await runtime();
  try {
    const id='00000000-0000-4000-8000-000000000001';
    assert.equal((await call(mf,'/jobs/'+id)).status,404);
    const stub=(await mf.getDurableObjectNamespace('JOBS')).getByName(id);
    const alarm=await stub.alarmTime();
    assert.ok(alarm&&alarm>Date.now()&&alarm<=Date.now()+7*86400000,'unknown objects must be scheduled for cleanup');
  } finally {await mf.dispose();}
});
