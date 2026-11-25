import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchArchive} from '../src/archive.js';
import {importPgn} from '../src/core.js';
test('Lichess fetch requests and preserves real opening metadata for sorting',async()=>{
 const original=globalThis.fetch;let text='';
 globalThis.fetch=async input=>{
  assert.equal(new URL(input).searchParams.get('opening'),'true');
  return new Response(JSON.stringify({id:'abcdefgh',createdAt:1700000000000,variant:'standard',speed:'blitz',status:'resign',moves:'e4 c5',opening:{eco:'B20',name:'Sicilian Defense'},pgn:'[White "Alice"]\n[Black "Bob"]\n\n1. e4 c5 *'})+'\n');
 };
 try{await fetchArchive('lichess','Alice',{maxGames:Infinity,minMoves:0,timeControls:['blitz'],onBatch:async pgn=>{text+=pgn;}});const graph=importPgn(text);assert.equal(graph.lines[0].opening,'Sicilian Defense');assert.equal(graph.lines[0].eco,'B20');}
 finally{globalThis.fetch=original;}
});
