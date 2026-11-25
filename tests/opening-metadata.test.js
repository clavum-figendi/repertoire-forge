import test from 'node:test';
import assert from 'node:assert/strict';
import {importPgn,backsolve,positionKey} from '../src/core.js';
import {Chess} from 'chess.js';
import {validateGraph} from '../src/validate.js';
test('PGN opening and variation metadata survives additive import, backsolve and restore',async()=>{
 const graph=importPgn('[Opening "Sicilian Defense"]\n[Variation "Najdorf"]\n[ECO "B90"]\n[White "Alice"]\n[Black "Bob"]\n\n1. e4 c5 *');
 assert.equal(graph.lines[0].opening,'Sicilian Defense');assert.equal(graph.lines[0].variation,'Najdorf');assert.equal(graph.lines[0].eco,'B90');
 const combined=importPgn('[Opening "Queen’s Pawn"]\n\n1. d4 d5 *',graph);
 assert.equal(combined.games,2);assert.equal(combined.lines[0].variation,'Najdorf');
 const map={};for(const n of Object.values(graph.nodes)){const e=n.edges[0]||new Chess(n.fen).moves({verbose:true})[0];map[n.key]={bestMove:e.uci||e.from+e.to+(e.promotion||''),scoreCp:0,depth:8,source:'stockfish'};}
 const result=await backsolve(graph,{settings:{theoryPlies:0},evaluate:async fen=>map[positionKey(fen)]});
 assert.equal(result.graph.lines[0].opening,'Sicilian Defense');
 const restored=structuredClone(result.graph);validateGraph(restored);assert.equal(restored.lines[0].eco,'B90');
});
