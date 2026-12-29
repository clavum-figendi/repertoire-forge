import {test,expect} from '@playwright/test';
import {importPgn,DEFAULT_SETTINGS} from '../src/core.js';
test('real bundled Stockfish emits legal finite scored moves and stops',async({page})=>{
 await page.goto('/tests/engine.html'); await page.waitForFunction(()=>window.ready);
 const result=await page.evaluate(async()=>{const engine=await window.createEngine();try{return await engine.evaluate('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',{depth:8});}finally{engine.close();}});
 expect(result.bestMove).toMatch(/^[a-h][1-8][a-h][1-8][qrbn]?$/);expect(result.depth).toBe(8);expect(Number.isFinite(result.scoreCp)).toBe(true);expect(result.source).toBe('stockfish');
});
test('Stockfish loads for the first position that needs it and stays for the next question',async({page})=>{
 let loads=0;page.on('worker',worker=>{if(worker.url().includes('stockfish'))loads++;});page.on('dialog',d=>d.accept());
 await page.goto('/');await page.getByRole('button',{name:'Settings'}).click();
 await page.locator('#restore-file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'repertoire-forge',version:1,graph:importPgn('1. e4 e5 2. Nf3 Nc6 *'),cards:[],source:'none',settings:{...DEFAULT_SETTINGS,depth:4}}))});
 await expect(page.getByRole('status')).toContainText('Backup restored');
 const analyse=async()=>{await page.locator('.nav [data-view=games]').click();await page.locator('[data-action=grow]').first().click();await expect(page.locator('#notification')).toContainText('Repertoire ready',{timeout:30000});};
 await analyse();expect(loads).toBe(1);
 await page.reload();await page.waitForFunction(()=>window.__forgeReady);
 await analyse();expect(loads).toBe(1); // everything is remembered
 await page.locator('.nav [data-view=repertoire]').click();
 const ask=async turn=>{await page.locator('.deeper summary').click();await page.locator('[data-action=evaluate]').click({timeout:10000});await expect(page.locator('.engine-lines .pv').first()).toContainText(turn,{timeout:30000});};
 await ask(/^1\. /);await page.keyboard.press('ArrowRight');await expect(page.locator('.engine-lines')).toHaveCount(0);await ask(/^1\.\.\. /);
 expect(loads).toBe(2);
});
