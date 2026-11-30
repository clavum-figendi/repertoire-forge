import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {importPgn} from '../src/core.js';

test('malformed repeated PGN headers reject within a bounded subprocess deadline',()=>{
  const program=`import {importPgn} from './src/core.js';
    try { importPgn('[ '.repeat(100000)); process.exitCode=2; }
    catch (error) { console.log(error.message); }`;
  const result=spawnSync(process.execPath,['--input-type=module','-e',program],{
    cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:2000,maxBuffer:16384,
  });
  assert.equal(result.error,undefined,'lexer must not repeatedly scan the remaining suffix');
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/Unclosed PGN header/);
});

test('quoted PGN headers, escaped quotes, comments and variations remain supported',()=>{
  const graph=importPgn('[Event "A \\"quoted\\" event"]\n[White "Alice"]\n\n1. e4 {comment [not a tag]} e5 (1... c5) 2. Nf3 ; rest of line\n Nc6 *',undefined,{strict:true});
  assert.equal(graph.games,1);
  assert.equal(graph.lines.length,2);
});
