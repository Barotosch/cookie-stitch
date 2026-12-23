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
 await page.waitForFunction(async({pattern,done,parked})=>{
  const script=document.querySelector('script[type="module"][src]');
  const moduleUrl=new URL('compact-progress.mjs',script.src);
  moduleUrl.search=new URL(script.src).search;
  const {unpackProgress}=await import(moduleUrl);
  const bytes=await new Promise((resolve,reject)=>{
   const request=indexedDB.open('cookie-stitch-local-projects',2);
   request.onsuccess=()=>{
    const db=request.result,read=db.transaction('progress').objectStore('progress').get(pattern.id);
    read.onsuccess=()=>resolve(read.result);
    read.onerror=()=>reject(read.error);
    db.close();
   };
   request.onerror=()=>reject(request.error);
  });
  const data=bytes&&await unpackProgress(pattern,bytes);
  return data&&JSON.stringify(data.done)===JSON.stringify(done)&&JSON.stringify(data.parked)===JSON.stringify(parked);
 },{pattern:fixture.pattern,done,parked});
}
async function download(page,id){
 const [file]=await Promise.all([page.waitForEvent('download'),page.click('#'+id)]);
 assert.ok(file.suggestedFilename().includes('Synthetic-template-'));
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
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(...args){
   if(this.name==='progress')throw new DOMException('Storage full','QuotaExceededError');
   return put.apply(this,args);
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
 await page.waitForFunction(()=>document.querySelector('#saveStatus').textContent.includes('Saved on this device'));
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 assert.deepEqual((await download(page,'directRecovery')).progress.done,[0,2,4]);
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 assert.ok((await download(page,'directBackup')).progress.achievements.seenColors.includes(1));
});

test('WebKit migrates both legacy copies, aborts a rotation and rejects a downgrade',async t=>{
 const page=await install(t);
 const legacy=[{...fixture.progress,view},empty.progress].map(record=>JSON.stringify(record));
 await page.evaluate(({key,legacy})=>{
  localStorage.setItem(key,legacy[0]);
  localStorage.setItem(key+':previous-valid',legacy[1]);
 },{key,legacy});
 await page.reload();
 await page.waitForSelector('#continueProject');
 assert.match(await page.textContent('#welcomeProgressText'),/^3 of 120/);
 await open(page);
 await saved(page,[0,2,4],[1]);
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 assert.deepEqual((await download(page,'directRecovery')).progress.done,[]);
 await page.click('#menuButton');
 await page.evaluate(()=>{
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(...args){
   const req=put.apply(this,args);
   if(this.name==='progress')req.onsuccess=()=>{if(this.transaction.error===null)this.transaction.abort();};
   return req;
  };
 });
 await page.click('.tools-row [data-mode="done"]');
 await page.locator('#chart').tap({position:{x:348,y:121}});
 await page.waitForSelector('#storageWarning');
 await saved(page,[0,2,4],[1]);
 assert.deepEqual((await download(page,'emergencyDownload')).progress.done,[0,2,4,6]);
 assert.deepEqual(await page.evaluate(key=>[localStorage.getItem(key),localStorage.getItem(key+':previous-valid')],key),legacy);
 assert.equal(await page.evaluate(()=>new Promise(resolve=>{
  const req=indexedDB.open('cookie-stitch-local-projects',1);
  req.onerror=()=>resolve(req.error.name);
  req.onsuccess=()=>{req.result.close();resolve('unexpected success');};
 })), 'VersionError');
 await page.reload();
 await open(page);
 assert.match(await page.textContent('#totalCount'),/^3 of 120/);
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 assert.deepEqual((await download(page,'directRecovery')).progress.done,[]);
});

test('WebKit refuses a stale backup in a second window after the editor commits',async t=>{
 const editor=await install(t);
 await open(editor);
 await saved(editor,[]);
 await editor.waitForFunction(()=>document.querySelector('#saveStatus').textContent.includes('Saved on this device'));
 const viewer=await editor.context().newPage();
 viewer.setDefaultTimeout(7500);
 await viewer.goto(url);
 await open(viewer);
 await viewer.click('#infoDialog .dialog-ok');
 assert.match(await viewer.textContent('#saveStatus'),/View only/);
 await editor.click('.tools-row [data-mode="done"]');
 await editor.locator('#chart').tap({position:{x:156,y:121}});
 await saved(editor,[0]);
 const downloads=[];
 viewer.on('download',file=>downloads.push(file.suggestedFilename()));
 await viewer.click('#backupButton');
 await viewer.waitForFunction(()=>document.querySelector('#saveStatus').textContent.includes('reload'));
 assert.deepEqual(downloads,[]);
});

test('WebKit still rescues the loaded legacy main when IndexedDB fails during migration',async t=>{
 const page=await install(t);
 await page.evaluate(({key,progress})=>{
  localStorage.setItem(key,JSON.stringify(progress));
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(...args){
   if(this.name==='progress'){
    IDBFactory.prototype.open=()=>{throw new Error('Database offline');};
    throw new DOMException('Full','QuotaExceededError');
   }
   return put.apply(this,args);
  };
 },{key,progress:fixture.progress});
 await open(page);
 await page.waitForSelector('#infoDialog[open]');
 assert.match(await page.textContent('#dialogContent'),/original progress is unchanged/);
 await page.click('#infoDialog .dialog-ok');
 assert.match(await page.textContent('#saveStatus'),/View only/);
 assert.deepEqual((await download(page,'emergencyDownload')).progress.done,fixture.progress.done);
 assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),fixture.progress);
});

test('WebKit reveals the heart once at 42 stitches, then retains it in the collection after undo and restart',async t=>{
 const done=Array.from({length:41},(_,i)=>i+1);
 const page=await install(t,{...empty,progress:{...empty.progress,done}});
 await open(page);
 assert.equal(await page.isVisible('.milestone-panel'),false);
 await page.click('.tools-row [data-mode="done"]');
 await page.locator('#chart').tap({position:{x:156,y:121}});
 await page.waitForSelector('.milestone-panel');
 assert.equal(await page.textContent('.milestone-name'),'The answer is love');
 assert.equal(await page.textContent('.milestone-kicker'),'42 stitches');
 assert.ok(await page.locator('.milestone-cookie').evaluate(canvas=>{
  const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
  return pixels.some((channel,i)=>i%4===0&&channel===169&&pixels[i+1]===40&&pixels[i+2]===70);
 }));
 await saved(page,[0,...done]);
 await page.click('#undo');
 await saved(page,done);
 await page.reload();
 await open(page);
 assert.equal(await page.isVisible('.milestone-panel'),false);
 assert.match(await page.textContent('#totalCount'),/^41 of 120/);
 await page.click('.brand.collection-ready');
 await page.waitForSelector('canvas[data-milestone="stitches-42"]');
});

test('ordinary achievements sparkle at the edited cell, flip separately and keep the unread count across restarts',async t=>{
 const page=await install(t);
 await page.emulateMedia({reducedMotion:'no-preference'});
 await open(page);
 assert.ok(await page.isHidden('#brandUnread'));
 const tap=x=>page.locator('#chart').tap({position:{x,y:121}});
 await page.click('.tools-row [data-mode="done"]');
 await tap(156);
 assert.ok(await page.locator('.brand-icon').evaluate(el=>el.getAnimations().length>0));
 const spark=await page.locator('.cookie-spark').evaluate(el=>({
  left:el.style.left,top:el.style.top,size:el.style.width,pointer:getComputedStyle(el).pointerEvents
 }));
 assert.deepEqual(spark,{left:'156px',top:'121px',size:'32px',pointer:'none'});
 assert.equal(await page.textContent('#cookieName'),'One little stitch');
 assert.equal(await page.textContent('#brandUnread'),'1');
 await tap(220);
 await saved(page,[0,2]);
 assert.equal(await page.textContent('#brandUnread'),'2');
 await page.click('#focusToggle');
 await page.waitForSelector('#focusUnread');
 assert.equal(await page.textContent('#focusUnread'),'2');
 await page.click('#focusCollection');
 assert.equal(await page.locator('.cookie-new:visible').count(),2);
 assert.equal(await page.locator('.achievement-card[data-cookie]').count(),2);
 assert.equal(await page.locator('.achievement-card').first().getAttribute('data-cookie'),'stitches-1');
 assert.ok(!(await page.textContent('.achievement-grid')).includes('The answer is love'));
 const card=page.locator('[data-cookie="stitches-1"]');
 await card.locator('.cookie-art').waitFor({state:'visible'});
 assert.equal(await card.locator('.cookie-art').textContent(),'🍪');
 assert.equal(await page.locator('#dialogContent p,.cookie-hint').count(),0);
 assert.doesNotMatch(await page.textContent('.achievement-grid'),/Why\?|↻/);
 const hidden=page.locator('article.achievement-card').first();
 assert.equal(await hidden.textContent(),'Hidden cookie');
 assert.equal(await hidden.locator('use').getAttribute('href'),'#hidden-cookie');
 assert.ok(await hidden.locator('svg').evaluate(svg=>svg.getBBox().width>0));
 assert.ok(await card.locator('.cookie-back').isHidden());
 await card.tap();
 await card.locator('.cookie-back').waitFor({state:'visible'});
 assert.ok(await card.locator('.cookie-art').isHidden());
 assert.equal(await card.getAttribute('aria-pressed'),'true');
 assert.match(await card.getAttribute('aria-label'),/first cross stitch/);
 assert.equal(await page.textContent('#focusUnread'),'1');
 await card.press('Enter');
 assert.equal(await card.getAttribute('aria-pressed'),'false');
 assert.equal(await page.textContent('#focusUnread'),'1');
 await page.click('#infoDialog .dialog-close');
 await page.click('#focusToggle');
 await page.waitForFunction(()=>document.querySelector('#saveStatus').textContent.includes('Saved on this device'));
 await page.reload();
 await open(page);
 assert.equal(await page.textContent('#brandUnread'),'1');
 assert.ok(await page.isHidden('#achievementNotice'));
 await page.click('.brand');
 const last=page.locator('.achievement-card').first();
 assert.equal(await last.getAttribute('data-cookie'),'percent-1');
 await last.tap();
 assert.match(await last.getAttribute('aria-label'),/1%/);
 await page.click('#infoDialog .dialog-ok');
 assert.ok(await page.isHidden('#brandUnread'));
 await page.waitForFunction(()=>document.querySelector('#saveStatus').textContent.includes('Saved on this device'));
 await page.reload();
 await open(page);
 assert.ok(await page.isHidden('#brandUnread'));
 await saved(page,[0,2]);
 await page.click('#menuButton');
 await page.click('#projectRecovery summary');
 assert.deepEqual((await download(page,'directRecovery')).progress.done,[0]);
});

test('German reduced-motion notice opens the earned tile without animation or replay',async t=>{
 const page=await install(t);
 await page.selectOption('#welcomeLanguage','de');
 await page.waitForSelector('html[lang=de] #continueProject');
 await open(page);
 await page.click('.tools-row [data-mode="park"]');
 await page.locator('#chart').tap({position:{x:156,y:121}});
 await page.waitForSelector('#achievementNotice');
 assert.equal(await page.locator('.cookie-spark').count(),0);
 assert.equal(await page.locator('.brand-icon').evaluate(el=>el.getAnimations().length),0);
 assert.match(await page.getAttribute('.brand','aria-label'),/Ein ungelesener Keks/);
 await page.click('#achievementNotice');
 const card=page.locator('[data-cookie="parking-1"]');
 assert.equal(await card.getAttribute('aria-pressed'),'true');
 assert.match(await card.textContent(),/zum ersten Mal einen Faden geparkt/);
 assert.equal(await card.locator('.cookie-back').evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
 await card.tap();
 assert.match(await card.getAttribute('aria-label'),/Umdrehen/);
 assert.equal(await card.locator('.cookie-crumb').count(),0);
 assert.equal(await card.evaluate(el=>el.getAnimations({subtree:true}).length),0);
 assert.ok(await card.locator('.cookie-art').isVisible());
 assert.equal(await page.locator('article.achievement-card').first().textContent(),'Versteckter Keks');
 assert.ok(await page.isHidden('#brandUnread'));
 await page.click('#infoDialog .dialog-close');
 await page.click('#undo');
 await page.click('#redo');
 await saved(page,[],[0]);
 assert.ok(await page.isHidden('#achievementNotice'));
 assert.ok(await page.isHidden('#brandUnread'));
});

test('imported achievements have explanations but no unread badge or celebration',async t=>{
 const pkg=structuredClone(fixture);
 pkg.progress.achievements.discovered=true;
 pkg.progress.achievements.unlocked=['stitches-1'];
 const page=await install(t,pkg);
 await open(page);
 assert.ok(await page.isHidden('#brandUnread'));
 assert.ok(await page.isHidden('#achievementNotice'));
 await page.click('.brand.collection-ready');
 assert.equal(await page.locator('.cookie-new:visible').count(),0);
 await page.click('[data-cookie="stitches-1"]');
 assert.match(await page.getAttribute('[data-cookie="stitches-1"]','aria-label'),/first cross stitch/);
});

test('a vertical flip scatters crumbs, survives a quick reversal and leaves a plain back',async t=>{
 const page=await install(t);
 await page.emulateMedia({reducedMotion:'no-preference'});
 await open(page);
 await page.click('.tools-row [data-mode="done"]');
 await page.locator('#chart').tap({position:{x:156,y:121}});
 await page.click('.brand.collection-ready');
 const card=page.locator('[data-cookie="stitches-1"]');
 const effect=await card.evaluate(el=>{
  el.click();
  const crumbs=[...el.querySelectorAll('.cookie-crumb')];
  const flip=el.querySelector('.cookie-front').getAnimations()[0];
  const vertical=flip?.effect.getKeyframes().some(frame=>frame.transform.includes('rotateX'));
  const falling=crumbs.every(crumb=>getComputedStyle(crumb).pointerEvents==='none'&&crumb.getAnimations().length===1);
  // Reverse just after the back has come into view, without relying on wall time.
  for(const motion of el.getAnimations({subtree:true})){
   motion.pause();
   motion.currentTime=460;
  }
  const backVisible=getComputedStyle(el.querySelector('.cookie-back')).visibility==='visible'&&
   getComputedStyle(el.querySelector('.cookie-front')).visibility==='hidden';
  el.click();
  return {count:crumbs.length,falling,vertical,backVisible,clean:crumbs.every(crumb=>!crumb.isConnected)};
 });
 assert.deepEqual(effect,{count:12,falling:true,vertical:true,backVisible:true,clean:true});
 await page.waitForSelector('.achievement-card.flipping',{state:'detached'});
 assert.equal(await card.getAttribute('aria-pressed'),'false');
 assert.ok(await card.locator('.cookie-art').isVisible());
 assert.ok(await card.locator('.cookie-back').isHidden());
 assert.equal(await page.locator('.cookie-crumb').count(),0);
 assert.ok(await page.isHidden('#brandUnread'));
 await card.tap();
 await page.waitForSelector('.achievement-card.flipping',{state:'detached'});
 assert.equal(await page.locator('.cookie-crumb').count(),0);
 const back=card.locator('.cookie-back');
 assert.ok(await back.isVisible());
 assert.equal(await back.evaluate(el=>getComputedStyle(el).borderTopStyle),'none');
 assert.match(await back.textContent(),/first cross stitch/);
 const wholeRows=()=>page.locator('.achievement-grid').evaluate(grid=>{
  const bottom=grid.getBoundingClientRect().bottom;
  return grid.children[3].getBoundingClientRect().bottom<=bottom&&grid.children[4].getBoundingClientRect().top>=bottom;
 });
 assert.ok(await wholeRows());
 await page.setViewportSize({width:360,height:720});
 assert.ok(await wholeRows());
 await page.locator('article.achievement-card').last().scrollIntoViewIfNeeded();
 assert.ok(await page.locator('.achievement-grid').evaluate(el=>el.scrollWidth===el.clientWidth&&el.scrollTop>0));
});
