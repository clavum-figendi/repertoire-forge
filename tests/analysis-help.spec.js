import {test,expect} from '@playwright/test';
import {importPgn,DEFAULT_SETTINGS} from '../src/core.js';
test('help is available in settings with processing and training guidance',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Settings'}).click();
 await page.getByText('Help & getting started',{exact:true}).click();
 await expect(page.locator('#settings-dialog')).toContainText('Cloud processing');
 await expect(page.locator('#settings-dialog')).toContainText('White wins / draws / Black wins');
});
test('real Stockfish shows three scored multi-move continuations',async({page})=>{
 await page.goto('/');page.on('dialog',d=>d.accept());await page.getByRole('button',{name:'Settings'}).click();
 await page.locator('#restore-file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'repertoire-forge',version:1,graph:importPgn('1. e4 e5 *'),cards:[],settings:{...DEFAULT_SETTINGS,depth:8}}))});
 await page.locator('.nav [data-view=repertoire]').click();await page.locator('.deeper summary').click();await page.locator('[data-action=evaluate]').click();
 await expect(page.locator('.engine-lines > li')).toHaveCount(3,{timeout:30000});
 for(const row of await page.locator('.engine-lines > li').all()){
  await expect(row.locator('.eval strong')).toHaveText(/[-+]?\d+\.\d+|#-?\d+/);
  await expect(row.locator('.pv')).toContainText('2.');
 }
});
test('opening explorer shows WDL percentages and move popularity',async({page})=>{
 await page.route('https://explorer.lichess.ovh/**',r=>r.fulfill({json:{white:60,draws:30,black:10,moves:[{uci:'e2e4',san:'e4',white:60,draws:30,black:10}]}}));
 await page.goto('/');page.on('dialog',d=>d.accept());await page.getByRole('button',{name:'Settings'}).click();
 await page.locator('#restore-file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'repertoire-forge',version:1,graph:importPgn('1. e4 e5 *'),cards:[],settings:DEFAULT_SETTINGS}))});
 await page.locator('.nav [data-view=repertoire]').click();await page.locator('.deeper summary').click();await page.locator('[data-action=theory]').click();
 await expect(page.locator('#insight')).toContainText('60%');await expect(page.locator('#insight')).toContainText('30%');await expect(page.locator('#insight')).toContainText('10%');
 await expect(page.locator('#insight')).toContainText('100% played');
});
