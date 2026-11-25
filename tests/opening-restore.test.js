import test from 'node:test';
import assert from 'node:assert/strict';
import {importPgn} from '../src/core.js';
import {validateGraph} from '../src/validate.js';
test('restored opening metadata is bounded text and ECO is validated',()=>{
 const g=importPgn('1. e4 e5 *');Object.assign(g.lines[0],{opening:{attack:true},variation:'x'.repeat(500),eco:'<script>'});
 validateGraph(g);assert.equal(g.lines[0].opening,'');assert.equal(g.lines[0].variation.length,250);assert.equal(g.lines[0].eco,'');
});
