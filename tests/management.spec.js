import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { importPgn, DEFAULT_SETTINGS, positionKey } from '../src/core.js';
import { Chess } from 'chess.js';
async function open(page) { await page.goto('http://127.0.0.1:4273'); await page.waitForFunction(() => window.__forgeReady); }
async function seed(page) {
 const graph=importPgn('[White "Me"]\n[Black "X"]\n\n1. e4 e5 *');
 const fen=graph.nodes[graph.root].fen;
 const card={id:graph.root,fen,uci:'e2e4',san:'e4',kind:'fix',source:'engine',seen:1,due:0,interval:0,repetitions:0,lapses:0,ease:2.5};
 const mistake={id:graph.root+':d2d4',key:graph.root,fen,uci:'d2d4',san:'d4',best:'e2e4',bestSan:'e4',by:'you',loss:200,count:1,games:[],punished:0,missed:0};
 await page.evaluate(async data=>{const db=await new Promise(r=>{let q=indexedDB.open('repertoire-forge',1);q.onsuccess=()=>r(q.result)});await new Promise(r=>{let t=db.transaction('state','readwrite');t.objectStore('state').put(data,'workspace');t.oncomplete=r});},{graph,sourceGraph:graph,cards:[card],mistakes:[mistake],settings:{...DEFAULT_SETTINGS,username:'Me',theme:'light',newPerDay:100},draft:'old draft',archive:{history:'100',minMoves:0,timeControls:['bullet','blitz','rapid','classical'],from:'',to:''},dismissed:[]});
 await page.reload();await page.waitForFunction(()=>window.__forgeReady);
}
test('dismiss and reinstate survives reload and filters recall and CSV exports',async({page})=>{
 await open(page);await seed(page);await page.locator('.nav [data-view="leaks"]').click();
 await page.getByRole('button',{name:'Dismiss mistake',exact:true}).click();
 await expect(page.locator('.leak')).toHaveCount(0);
 await page.reload();await page.waitForFunction(()=>window.__forgeReady);
 await page.locator('.nav [data-view="train"]').click();await expect(page.locator('.empty h2')).toHaveText('All caught up');
 await page.getByRole('button',{name:'Export',exact:true}).click();
 const dl=page.waitForEvent('download');await page.locator('[data-action="export-csv"]').click();const file=await(await dl).path();
 const fs=await import('node:fs/promises');expect((await fs.readFile(file,'utf8'))).not.toContain('e2e4');
 await page.keyboard.press('Escape');await page.locator('.nav [data-view="leaks"]').click();
 await page.getByLabel('Show dismissed').check();await expect(page.locator('.leak')).toHaveCount(1);
 await page.getByRole('button',{name:'Reinstate',exact:true}).click();await page.locator('.nav [data-view="train"]').click();await expect(page.locator('.prompt h2')).toHaveText('White to move');
});
test('leaks can show more than 120 and search and sort the complete set',async({page})=>{
 await open(page); await seed(page);
 await page.evaluate(async()=>{const db=await new Promise(r=>{let q=indexedDB.open('repertoire-forge');q.onsuccess=()=>r(q.result)});const data=await new Promise(r=>{let q=db.transaction('state').objectStore('state').get('workspace');q.onsuccess=()=>r(q.result)});data.mistakes=Array.from({length:225},(_,i)=>({...data.mistakes[0],id:'mistake-'+i,count:i+1,loss:225-i}));await new Promise(r=>{let t=db.transaction('state','readwrite');t.objectStore('state').put(data,'workspace');t.oncomplete=r});});
 await page.reload();await page.waitForFunction(()=>window.__forgeReady);await page.locator('.nav [data-view="leaks"]').click();
 await expect(page.locator('.leak')).toHaveCount(100);await page.getByRole('button',{name:'Show 100 more'}).click();await expect(page.locator('.leak')).toHaveCount(200);await page.getByRole('button',{name:'Show 100 more'}).click();await expect(page.locator('.leak')).toHaveCount(225);
 await page.getByLabel('Sort mistakes').selectOption('frequency');await expect(page.locator('.leak').first()).toContainText('225×');
 await page.getByLabel('Search mistakes').fill('unfindable');await expect(page.locator('.leak')).toHaveCount(0);
 await page.getByLabel('Search mistakes').fill('e4');await expect(page.locator('.leak')).toHaveCount(100);
});
test('visible reset clears identity, draft, archive and reviews but keeps settings and book',async({page})=>{
 await open(page);await seed(page);
 let confirmation='';page.on('dialog',async d=>{confirmation=d.message();await d.accept();});
 await page.getByRole('button',{name:'Reset workspace',exact:true}).click();
 await expect(page.locator('h1')).toContainText('Your repertoire, forged');
 expect(confirmation).toContain('username');expect(confirmation).toContain('cloud');
 await page.reload();await page.waitForFunction(()=>window.__forgeReady);
 await page.locator('.nav [data-view="games"]').click();await expect(page.locator('#pgn')).toHaveValue('');
 await expect(page.locator('#connect-user')).toHaveValue('');await expect(page.locator('#archive-form [name="history"]')).toHaveValue('all');
 await page.getByRole('button',{name:'Settings',exact:true}).click();await expect(page.locator('#settings-form [name="username"]')).toHaveValue('');await expect(page.locator('[name="theme"][value="light"]')).toBeChecked();
});
test('multiple PGNs append sequentially, deduplicate, and keep the primary username',async({page})=>{
 await open(page);await seed(page);await page.locator('.nav [data-view="games"]').click();
 const files=[{name:'one.pgn',mimeType:'text/plain',buffer:Buffer.from('[White "Other"]\n[Black "A"]\n[Site "https://lichess.org/aaaa1111"]\n\n1. d4 d5 *')},{name:'two.pgn',mimeType:'text/plain',buffer:Buffer.from('[White "Other"]\n[Black "B"]\n[Site "https://lichess.org/bbbb2222"]\n\n1. c4 e5 *')}];
 await page.locator('#pgn-file').setInputFiles(files);await expect(page.locator('.page-head .sub')).toContainText('3 imported');
 await page.locator('#pgn-file').setInputFiles(files);await expect(page.locator('.page-head .sub')).toContainText('3 imported');
 await page.reload();await page.waitForFunction(()=>window.__forgeReady);await page.getByRole('button',{name:'Settings',exact:true}).click();await expect(page.locator('#settings-form [name="username"]')).toHaveValue('Me');
});
test('Home defaults to all history and Sync revisits older deduplicated history',async({page})=>{
 await open(page);await expect(page.locator('#connect-history')).toHaveValue('all');
 const urls=[];await page.route('**/api/games/user/**',async route=>{urls.push(route.request().url());await route.fulfill({status:200,contentType:'application/x-ndjson',body:JSON.stringify({id:'abcdefgh',variant:'standard',status:'resign',speed:'blitz',createdAt:1700000000000,moves:'e4 e5',players:{white:{user:{name:'ArchiveMe'}},black:{user:{name:'Rival'}}},winner:'white'})+'\n'});});
 await page.locator('#auto-analyse-remote').uncheck();await page.locator('#connect-user').fill('ArchiveMe');await page.locator('#connect-form [type="submit"]').click();
 await expect(page.locator('.taskbar')).toHaveCount(0);await expect(page.locator('h1')).toContainText('ArchiveMe');
 await page.getByRole('button',{name:'Sync new games'}).click();await expect(page.locator('.taskbar')).toHaveCount(0);
 expect(urls.length).toBe(2);for(const url of urls){expect(new URL(url).searchParams.has('since')).toBe(false);expect(new URL(url).searchParams.has('max')).toBe(false);}
});
test('dismissal survives actual backup restore and a fresh Stockfish grow, with orphan reinstate',async({page})=>{
 await open(page);await seed(page);await page.locator('.nav [data-view="leaks"]').click();await page.getByRole('button',{name:'Dismiss mistake',exact:true}).click();
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 const pending=page.waitForEvent('download');await page.locator('[data-action="backup"]').click();const dl=await pending;const text=await fs.readFile(await dl.path(),'utf8');const backup=JSON.parse(text);expect(backup.dismissed.length).toBe(1);expect(Object.keys(backup.dismissedPositions).length).toBe(1);expect(backup.cards.length).toBe(1);
 page.on('dialog',d=>d.accept());await page.locator('#restore-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(text)});await expect(page.getByRole('status')).toContainText('Backup restored');
 await page.getByRole('button',{name:'Settings',exact:true}).click();await page.locator('#theory-source').selectOption('none');await page.locator('[name="depth"]').fill('4');await page.getByRole('button',{name:'Save',exact:true}).click();
 await page.locator('.nav [data-view="games"]').click();await page.locator('[data-action="grow"]').click();await expect(page.locator('.toast')).toContainText('Repertoire ready',{timeout:120000});
 // Grow rebuilds mistakes: the dismissed "your mistake" is gone, but its position stays
 // excluded. A new, unrelated opponent-slip card is due; the dismissed root card is not.
 await page.locator('.nav [data-view="train"]').click();
 await expect(page.locator('.prompt')).toContainText('Punish it');
 await expect(page.locator('.nav [data-view="train"] em')).toHaveText('1');
 await page.locator('.nav [data-view="leaks"]').click();await page.getByLabel('Show dismissed').check();await page.getByRole('button',{name:'Reinstate dismissed position'}).click();
 // Reinstating the orphan brings the root recall card back into the queue.
 await expect(page.locator('.nav [data-view="train"] em')).toHaveText('2');
 await page.locator('.nav [data-view="train"]').click();await expect(page.locator('.prompt h2')).toHaveText('White to move');
});
test('a backup holds the games once, without their positions, and brings everything back',async({page})=>{
 page.on('dialog',d=>d.accept());await page.goto('/');await page.waitForFunction(()=>window.__forgeReady);
 const graphs=()=>page.evaluate(()=>new Promise(resolve=>{const open=indexedDB.open('repertoire-forge',1);open.onsuccess=()=>{const read=open.result.transaction('state').objectStore('state').get('graphs');read.onsuccess=()=>{open.result.close();resolve(read.result);};};}));
 await page.locator('.nav [data-view="games"]').click();await page.locator('#pgn').fill('[White "Me"]\n[Black "A"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *\n\n[White "Me"]\n[Black "B"]\n\n1. d4 d5 *');await page.locator('[data-action=import]').click();
 await expect(page.locator('#notification')).toContainText('Added 2 games');
 await page.getByRole('button',{name:'Settings'}).click();await page.locator('#book-file').setInputFiles({name:'book.pgn',mimeType:'text/plain',buffer:Buffer.from('1. e4 e5 2. Nf3 Nc6 *')});
 await expect(page.locator('#notification')).toContainText('Book loaded');
 if(!await page.locator('#settings-dialog').isVisible())await page.getByRole('button',{name:'Settings'}).click();
 const [file]=await Promise.all([page.waitForEvent('download'),page.locator('[data-action=backup]').click()]),text=await fs.readFile(await file.path(),'utf8'),backup=JSON.parse(text),before=await graphs();
 expect(backup.sourceGraph).toBe(null);expect(backup.graph.lines).toHaveLength(3);expect(Object.keys(backup.graph.nodes)).toEqual([backup.graph.root]);
 expect(Object.keys(backup.book.nodes)).toHaveLength(5);
 await page.evaluate(()=>new Promise(resolve=>{const open=indexedDB.open('repertoire-forge',1);open.onsuccess=()=>{const change=open.result.transaction('state','readwrite');change.objectStore('state').clear();change.oncomplete=()=>{open.result.close();resolve();};};}));
 await page.reload();await page.waitForFunction(()=>window.__forgeReady);await page.getByRole('button',{name:'Settings'}).click();
 await page.locator('#restore-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(text)});await expect(page.locator('#notification')).toContainText('Backup restored');
 expect(await graphs()).toEqual(before);
 await page.locator('.nav [data-view="repertoire"]').click();await expect(page.locator('.replies > li')).toHaveCount(2);
 await page.keyboard.press('ArrowRight');await expect(page.locator('.replies > li')).toHaveCount(2);
});
