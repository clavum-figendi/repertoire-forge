import test from 'node:test';
import assert from 'node:assert/strict';
import {predictMaia,releaseMaia} from '../src/maia.js';
const fen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
test('Maia rejects an unsupported rating instead of pretending to model grandmasters',async()=>{
 await assert.rejects(predictMaia(fen,{rating:2900}),/rating.*1000.*2800/i);
});
test('Maia transmits the selected supported rating to the worker',async()=>{
 const old=globalThis.Worker;let sent;
 globalThis.Worker=class {postMessage(m){sent=m;queueMicrotask(()=>this.onmessage({data:{id:m.id,moves:[{uci:'e2e4',probability:1}]}}));}terminate(){}};
 try{await predictMaia(fen,{rating:1900});assert.equal(sent.rating,1900);}finally{globalThis.Worker=old;}
});

test('a loaded model is released when nobody waits for it, and loaded again for the next prediction',async()=>{
 const old=globalThis.Worker,made=[];
 globalThis.Worker=class {constructor(){made.push(this);}postMessage(m){this.answer=()=>this.onmessage({data:{id:m.id,moves:[{uci:'e2e4',probability:1}]}});}terminate(){this.gone=true;}};
 try{
  releaseMaia(); // whatever an earlier test left loaded
  const first=predictMaia(fen);releaseMaia();assert.equal(made[0].gone,undefined);
  made[0].answer();assert.equal((await first)[0].uci,'e2e4');releaseMaia();assert.equal(made[0].gone,true);
  const second=predictMaia(fen);assert.equal(made.length,2);made[1].answer();await second;releaseMaia();
 }finally{globalThis.Worker=old;}
});

test('saved Elo settings keep Maia-2 groups and select Maia-3 above 2000', async () => {
  const { boundedSettings, DEFAULTS } = await import('../src/validate.js');
  const { modelFor, ratingLabel } = await import('../src/maia-ratings.js');
  assert.equal(boundedSettings(DEFAULTS).maiaRating, 2000);
  assert.equal(modelFor(2000), 2);
  assert.equal(ratingLabel(2000), '2000+');
  for (const elo of [2100, 2300, 2500, 2800]) {
    const saved = boundedSettings({ ...DEFAULTS, maiaRating: String(elo) });
    assert.equal(saved.maiaRating, elo);
    assert.equal(modelFor(saved.maiaRating), 3);
  }
  assert.throws(() => boundedSettings({ ...DEFAULTS, maiaRating: 2550 }), /Invalid Maia/);
});
