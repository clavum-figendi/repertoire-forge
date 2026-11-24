import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {wdlPercentages,variationText} from '../src/analysis-display.js';
test('WDL labels conserve 100 percent and handle empty samples',()=>{
 assert.deepEqual(wdlPercentages({white:1,draws:1,black:1}),[34,33,33]);
 assert.deepEqual(wdlPercentages({white:60,draws:30,black:10}),[60,30,10]);
 assert.deepEqual(wdlPercentages({white:0,draws:0,black:0}),[0,0,0]);
});
test('principal variations show legal numbered SAN several moves deep',()=>{
 const fen=new Chess().fen();
 assert.equal(variationText(fen,['e2e4','e7e5','g1f3','b8c6']),'1. e4 e5 2. Nf3 Nc6');
 const c=new Chess();c.move('e4');
 assert.equal(variationText(c.fen(),['e7e5','g1f3']),'1... e5 2. Nf3');
 assert.equal(variationText(fen,['e2e4','bad']),'1. e4');
});
