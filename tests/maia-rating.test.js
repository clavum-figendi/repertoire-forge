import test from 'node:test';
import assert from 'node:assert/strict';
import {predictMaia} from '../src/maia.js';
const fen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
test('Maia rejects an unsupported rating instead of pretending to model grandmasters',async()=>{
 await assert.rejects(predictMaia(fen,{rating:2900}),/rating.*1000.*2800/i);
});
test('Maia transmits the selected supported rating to the worker',async()=>{
 const old=globalThis.Worker;let sent;
 globalThis.Worker=class {postMessage(m){sent=m;queueMicrotask(()=>this.onmessage({data:{id:m.id,moves:[{uci:'e2e4',probability:1}]}}));}terminate(){}};
 try{await predictMaia(fen,{rating:1900});assert.equal(sent.rating,1900);}finally{globalThis.Worker=old;}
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
