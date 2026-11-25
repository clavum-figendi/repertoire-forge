import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { positionKey } from '../src/core.js';
const management = () => import('../src/repertoire-management.js');
test('dismissals exclude positions for both mistake sides without deleting cards', async () => {
  const { recallCards, cleanDismissals } = await management();
  const c = new Chess(), key = positionKey(c.fen()); c.move('e4'); const child = positionKey(c.fen());
  const mistakes = [{id:'own', key, by:'you'}, {id:'opp',key,fen:new Chess().fen(),uci:'e2e4',by:'opponent'}];
  const cards = [{id:key},{id:child},{id:'other'}];
  assert.deepEqual(recallCards(cards,mistakes,['own','opp']),[{id:'other'}]);
  assert.equal(cards.length,3);
  assert.deepEqual(cleanDismissals(['own','own',null,4]),['own']);
  assert.deepEqual(recallCards(cards,[],['own','opp'],{own:key,opp:child}),[{id:'other'}]);
});
test('archive preferences normalize incomplete backups without breaking Games', async () => {
 const { archiveOptions } = await management();
 assert.equal(archiveOptions({history:'nonsense'}).history,'all');
 assert.equal(archiveOptions({history:'100'}).timeControls.length,4);
 assert.equal(archiveOptions({minMoves:-50}).minMoves,0);
});
test('indexes contexts past line 400 with honest opening labels and stable sorting', async () => {
  const { buildContextIndex, selectMistakes } = await management();
  const start = new Chess().fen(), c = new Chess(); c.move('d4'); const key = positionKey(c.fen());
  const lines = [...Array.from({length:401},()=>({moves:['e2e4']})), {moves:['d2d4','d7d5'],opening:'Queen pawn',eco:'D00',variation:'Main line'}];
  const index = buildContextIndex(lines,start);
  assert.deepEqual(index.get(key).sans,['d4']);
  assert.equal(index.get(key).opening,'D00 · Queen pawn');
  assert.match(index.get(positionKey(start)).opening,/Move prefix/);
  const list=Array.from({length:225},(_,i)=>({id:String(i),key,loss:i,count:226-i,by:'you'}));
  assert.equal(selectMistakes(list,index,{sort:'cost'}).length,225);
  assert.equal(selectMistakes(list,index,{sort:'cost'})[0].loss,113);
  assert.equal(selectMistakes(list,index,{sort:'frequency'})[0].count,226);
  assert.equal(selectMistakes(list,index,{search:'queen pawn'}).length,225);
  assert.equal(selectMistakes(list,index,{search:'invented'}).length,0);
});
