import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {webkit} from 'playwright';
import {PUBLIC_FILES} from '../package-tools.mjs';
import {fixture} from './fixture.mjs';
import {Progress} from '../public/progress.mjs';
import {validateProject} from '../public/local-project.mjs';

const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
let browser,server,url,offline=false;
before(async()=>{
 browser=await webkit.launch();
 server=createServer(async(req,res)=>{
  if(offline){res.destroy();return;}
  const file=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
  if(!PUBLIC_FILES.includes(file)){res.writeHead(404).end();return;}
  try{
   const bytes=await readFile(new URL('../public/'+file,import.meta.url));
   res.writeHead(200,{'Content-Type':types[extname(file)]||'text/plain','Cache-Control':'no-store'}).end(bytes);
  }catch{res.writeHead(500).end();}
 });
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
 url='http://127.0.0.1:'+server.address().port;
});
after(async()=>{server?.close();await browser?.close();});

const key='stichzeit:'+fixture.pattern.id;
const view={x:140,y:105,size:32,color:0,isolate:true};
const empty={...fixture,progress:new Progress(fixture.pattern).backup(view)};
async function install(t,pkg=empty){
 const context=await browser.newContext({hasTouch:true,viewport:{width:1180,height:820},reducedMotion:'reduce'});
 const page=await context.newPage(),errors=[];
 page.setDefaultTimeout(7500);
 page.on('pageerror',error=>errors.push(error.message));
 t.after(async()=>{await context.close();assert.deepEqual(errors,[]);});
 await page.goto(url);
 await page.click('#chooseProject');
 await page.setInputFiles('#localFile',{name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(pkg))});
 await page.waitForSelector('#continueProject');
 return page;
}
async function open(page){
 await page.click('#continueProject');
 await page.waitForSelector('#chart');
}
async function saved(page,done,parked=[]){
 await page.waitForFunction(([key,done,parked])=>{
  const data=JSON.parse(localStorage.getItem(key));
  return data&&JSON.stringify(data.done)===JSON.stringify(done)&&JSON.stringify(data.parked)===JSON.stringify(parked);
 },[key,done,parked]);
}
async function download(page,id){
 const [file]=await Promise.all([page.waitForEvent('download'),page.click('#'+id)]);
 return validateProject(JSON.parse(await readFile(await file.path(),'utf8')));
}
test('WebKit renders the grid, filters colours, parks, corrects and saves the real workspace',async t=>{
 const page=await install(t);
 await open(page);
 const chart=page.locator('#chart');
 const expectColour=selected=>page.waitForFunction(selected=>{
  const ctx=document.getElementById('chart').getContext('2d');
  const pixel=x=>Array.from(ctx.getImageData(x,121,1,1).data);
  const [black,brown]=[pixel(156),pixel(188)];
  if(!black[3]||!brown[3])return false;
  return selected===0
   ? black[0]<10&&brown[0]>225&&pixel(172)[0]>25
   : black[0]>190&&Math.abs(brown[0]-179)<5&&Math.abs(brown[2]-51)<5;
 },selected);
 await expectColour(0);
 const tool=mode=>page.click('.tools-row [data-mode="'+mode+'"]');
 const tap=col=>chart.tap({position:{x:view.x+(col+.5)*view.size,y:view.y+16}});
 await tap(1);
 assert.equal(await page.textContent('#activeDmc'),'DMC 300');
 await expectColour(1);
 await tap(0);
 await tool('park');
 await tap(0);
 await saved(page,[],[0]);
 await tap(0);
 await saved(page,[]);
 await tool('done');
 const box=await chart.boundingBox();
 const start=box.x+view.x+16,row=box.y+view.y+16;
 await page.mouse.move(start,row);
 await page.mouse.down();
 await page.mouse.move(start+4*32,row,{steps:4});
 await page.mouse.up();
 await saved(page,[0,2,4]);
 await tool('erase');
 await tap(2);
 await saved(page,[0,4]);
 await page.click('#undo');
 await saved(page,[0,2,4]);
 await page.click('#redo');
 await saved(page,[0,4]);
 await page.click('#focusToggle');
 await page.waitForSelector('body.focus-mode #focusTools');
 await page.click('#focusToggle');
 assert.equal(await chart.getAttribute('data-mode'),'erase');
 await page.click('#zoomIn');
 await page.click('#fit');
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 const pkg=await download(page,'directBackup');
 assert.deepEqual(pkg.progress.done,[0,4]);
 const fresh=await install(t,pkg);
 await open(fresh);
 await saved(fresh,[0,4]);
 await page.reload();
 await open(page);
 assert.match(await page.textContent('#totalCount'),/^2 of 120/);
});

test('WebKit reopens the saved project with the local HTTP server unavailable',async t=>{
 const page=await install(t);
 await open(page);
 await saved(page,[]);
 await page.waitForFunction(()=>navigator.serviceWorker.controller&&document.querySelector('#offlineStatus').textContent.includes('ready for offline'));
 offline=true;
 try{
  await page.reload();
  await open(page);
  assert.equal(await page.textContent('.project-heading h1'),fixture.pattern.title);
  await page.click('.tools-row [data-mode="done"]');
  await page.locator('#chart').tap({position:{x:156,y:121}});
  await saved(page,[0]);
 }finally{offline=false;}
});

for(const damaged of [false,true])test('WebKit requires confirmed recovery for '+(damaged?'corrupt':'missing')+' progress',async t=>{
 const page=await install(t,{...empty,progress:{...empty.progress,savedAt:undefined}});
 await page.evaluate(({key,damaged,backup})=>{
  localStorage.setItem(key+':previous-valid',JSON.stringify(backup));
  if(damaged)localStorage.setItem(key,'broken');
 },{key,damaged,backup:fixture.progress});
 await open(page);
 await page.waitForSelector('#recoveryDialog[open]');
 assert.match(await page.textContent('#previousSummary'),/3 done/);
 assert.match(await page.textContent('#originalSummary'),/Date unknown.*0 done/);
 assert.ok(await page.isDisabled('#backupButton'));
 await page.click('#usePrevious');
 await page.click('#cancelRestore');
 assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),damaged?'broken':null);
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 const previous=await download(page,'directRecovery');
 assert.deepEqual(previous.progress.done,[0,2,4]);
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 await page.click('#compareRecovery');
 await page.click('#usePrevious');
 await page.click('#confirmRestore');
 await saved(page,[0,2,4],[1]);
 assert.ok(await page.isEnabled('#backupButton'));
 assert.ok(await page.isDisabled('#undo'));
});

test('WebKit still exports real unsaved edits after a quota failure during first open',async t=>{
 const page=await install(t,{...fixture,progress:{...fixture.progress,view}});
 await page.evaluate(key=>{
  const set=Storage.prototype.setItem;
  Storage.prototype.setItem=function(name,value){
   if(name===key)throw new DOMException('Storage full','QuotaExceededError');
   return set.call(this,name,value);
  };
 },key);
 await open(page);
 await page.waitForSelector('#storageWarning');
 assert.equal(await page.isVisible('#recoveryDialog'),false);
 assert.ok(await page.isEnabled('#emergencyDownload'));
 await page.click('.tools-row [data-mode="done"]');
 await page.locator('#chart').tap({position:{x:348,y:121}});
 await page.waitForFunction(()=>document.querySelector('#saveStatus').textContent.includes('Save failed'));
 assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),null);
 const pkg=await download(page,'emergencyDownload');
 assert.deepEqual(pkg.progress.done,[0,2,4,6]);
 assert.deepEqual(pkg.progress.parked,fixture.progress.parked);
});

test('WebKit keeps the previous copy after a restore followed by a colour choice',async t=>{
 const page=await install(t,fixture);
 await open(page);
 await saved(page,[0,2,4],[1]);
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 await page.setInputFiles('#restoreInput',{name:'earlier.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(empty))});
 await page.click('#confirmRestore');
 await saved(page,[]);
 await page.click('#palette [data-color="1"]');
 await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).achievements.seenColors.includes(1),key);
 assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k+':previous-valid')).done,key),[0,2,4]);
});

test('WebKit round trips two compact records in a disposable database without migrating the workspace',async t=>{
 const page=await install(t);
 await open(page);
 await saved(page,[]);
 await page.click('.tools-row [data-mode="done"]');
 await page.locator('#chart').tap({position:{x:156,y:121}});
 await saved(page,[0]);
 await page.waitForFunction(()=>navigator.serviceWorker.controller&&document.querySelector('#offlineStatus').textContent.includes('ready for offline'));
 offline=true;
 try{
  const result=await page.evaluate(async({key,pattern})=>{
   const readWorkspace=()=>[key,key+':previous-valid'].map(k=>JSON.parse(localStorage.getItem(k)));
   const before=readWorkspace();
   const script=document.querySelector('script[type="module"][src]');
   const moduleUrl=new URL('compact-progress.mjs',script.src);
   moduleUrl.search=new URL(script.src).search;
   const {packProgress,unpackProgress}=await import(moduleUrl);
   const records=await Promise.all(before.map(data=>packProgress(pattern,data)));

   // This database exists only in this test's Playwright context.
   const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('compact-test-only',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('snapshots');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
   });
   const write=(values,abort)=>new Promise((resolve,reject)=>{
    const tx=db.transaction('snapshots','readwrite');
    tx.oncomplete=()=>resolve('committed');
    tx.onabort=()=>abort&&!tx.error?resolve('aborted'):reject(tx.error);
    const store=tx.objectStore('snapshots');
    const first=store.put(values[0],'current');
    if(abort)first.onsuccess=()=>tx.abort();
    else store.put(values[1],'previous');
   });
   try{
    const committed=await write(records,false);
    const aborted=await write([records[1],records[0]],true);
    const stored=await new Promise((resolve,reject)=>{
     const tx=db.transaction('snapshots');
     const reads=['current','previous'].map(name=>tx.objectStore('snapshots').get(name));
     tx.oncomplete=()=>resolve(reads.map(req=>req.result));
     tx.onabort=()=>reject(tx.error);
    });
    const decoded=await Promise.all(stored.map(record=>unpackProgress(pattern,record)));
    return {before,committed,aborted,decoded,after:readWorkspace()};
   }finally{db.close();}
  },{key,pattern:fixture.pattern});
  assert.equal(result.committed,'committed');
  assert.equal(result.aborted,'aborted');
  assert.deepEqual(result.before.map(record=>record.done),[[0],[]]);
  assert.deepEqual(result.decoded,result.before);
  assert.deepEqual(result.after,result.before);
 }finally{offline=false;}
});
