import {visibleCell,paintStroke} from '../public/stitch-input.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {celebrationFor,drawMilestoneCookie} from '../public/celebrations.mjs';
import {Progress,supplementProgress} from '../public/progress.mjs';
import {availableRules,updateAchievements} from '../public/achievements.mjs';
import {ProjectStore as RealStore,StorageConflict} from '../public/project-store.mjs';
import {exportProject,minimapRect,validateProject,sameBackupTemplate,readBackupFile} from '../public/local-project.mjs';
import * as i18n from '../public/i18n.mjs';
import {diagnosticError,fileTimestamp} from '../public/diagnostics.mjs';
import {calculateSkeins,defaultSkeinSettings,fabricCounts} from '../public/skein-calculator.mjs';
import {fixture} from './fixture.mjs';
// Small async test double for the UI-only tests. The real database is
// exercised in storage-safety, backup-import-flow and WebKit.
class ProjectStore extends RealStore{
 async load(initial){
  try{return this.legacy?JSON.parse(this.legacy):initial;}
  catch(error){this.damaged=true;throw error;}
 }
 async save(data){this.storage.setItem(this.key,JSON.stringify(data));}
}
const source=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/bindLanguage\('welcomeLanguage'\);\s*prepareOffline\(\);\s*start\(\);\s*$/,'');
const pattern={id:'ui-test',sourceHash:'a'.repeat(64),width:2,height:2,cells:[0,1,0,1],palette:[{dmc:'310',hex:'#000000',count:2},{dmc:'300',hex:'#b37b33',count:2}]};
function setup(overrides={}){
 const nodes=new Map(),events=new Map(),values=new Map();
 function node(){return {style:{setProperty(){}},dataset:{},hidden:true,disabled:true,textContent:'',open:false,firstChild:{},firstElementChild:{style:{}},classList:{add(){},remove(){},toggle(){}},events:{},addEventListener(name,fn){this.events[name]=fn;},setPointerCapture(){},setAttribute(){},removeAttribute(){},append(){},replaceChildren(){},scrollIntoView(){},focus(){},getContext(){return {setTransform(){}};},getBoundingClientRect(){return {width:800,height:600,left:0,top:0};},querySelector(){return node();},querySelectorAll(){return [];},showModal(){this.open=true;},close(){this.open=false;}};}
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 for(const [,id] of html.matchAll(/\bid="([^"]+)"/g))nodes.set(id,node());
 const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
 const context=vm.createContext({...i18n,visibleCell,paintStroke,diagnosticError,fileTimestamp,recordDiagnostic(){},progressInventory(){return {};},celebrationFor,drawMilestoneCookie,MilestoneCelebration:class{show(){return false;}dismiss(){}},Progress,supplementProgress,availableRules,updateAchievements,ProjectStore,StorageConflict,exportProject,minimapRect,validateProject,sameBackupTemplate,readBackupFile,calculateSkeins,defaultSkeinSettings,fabricCounts,structuredClone,Intl,console,localStorage:storage,document:{getElementById:id=>nodes.get(id)||null,querySelector:()=>node(),querySelectorAll:()=>[],createElement:()=>node(),createDocumentFragment:()=>node(),addEventListener(){},documentElement:node(),body:node()},window:{addEventListener:(name,fn)=>events.set(name,fn),devicePixelRatio:1},ResizeObserver:class{observe(){}},requestAnimationFrame:()=>1,setTimeout:()=>1,clearTimeout(){},loadLocalProject:async()=>null,isProjectInstalled:async()=>true,openProjectList(){},prepareOffline(){},...overrides});
 vm.runInContext(source,context);
 vm.runInContext(`cw=800;ch=600;pattern=${JSON.stringify(pattern)};progress=new Progress(pattern);counts=progress.counts();`,context);
 return {context,nodes,events,storage};
}
test('palette buttons call the achievement integration with the viewed colour',()=>{
 const {context}=setup();vm.runInContext('chooseColor(0);chooseColor(1);',context);
 const result=JSON.parse(vm.runInContext('JSON.stringify(progress.achievements)',context));
 assert.deepEqual(result.seenColors,[0,1]);assert.ok(result.unlocked.includes('palette-all'));
});
test('the project menu opens the skein calculator and saves fabric settings independently of stitch state',async()=>{
 let copied='';
 const {context,nodes,storage,events}=setup({navigator:{clipboard:{writeText:async text=>{copied=text;}}}});
 vm.runInContext('projectStore=new ProjectStore(localStorage,pattern);progress.states.set([2,0,2,3]);bind();', context);
 nodes.get('menuButton').onclick();
 nodes.get('openSkeinCalculator').onclick();
 assert.equal(nodes.get('skeinDialog').open,true);
 assert.equal(nodes.get('projectMenu').hidden,true);
 assert.equal(nodes.get('skeinFabricCount').value,'18');
 assert.equal(nodes.get('skeinStitchHeading').textContent,'Cross stitches');
 nodes.get('skeinRemaining').onclick();
 await nodes.get('skeinCopy').onclick();
 assert.equal(copied,'DMC 300 · 1 skein');
 nodes.get('skeinFabricCount').value='14';
 nodes.get('skeinFabricCount').onchange();
 await vm.runInContext('save();',context);
 const saved=JSON.parse(storage.getItem('stichzeit:'+pattern.id));
 assert.deepEqual(saved.done,[0,2]);
 assert.deepEqual(saved.parked,[3]);
 assert.deepEqual(saved.view.skein,{fabricCount:14,strands:2,over:1});
 nodes.get('skeinDialog').close();
 vm.runInContext('skeinSettings=undefined;applyView(progress.restore(JSON.parse(localStorage.getItem(projectStore.key))));',context);
 nodes.get('openSkeinCalculator').onclick();
 assert.equal(nodes.get('skeinFabricCount').value,'14');
 nodes.get('skeinRemaining').onclick();
 events.get('storage')({key:null,newValue:null});
 assert.equal(nodes.get('skeinDialog').open,false);
 nodes.get('openSkeinCalculator').onclick();
 assert.equal(nodes.get('skeinRemaining').disabled,true);
 assert.equal(nodes.get('skeinStitchHeading').textContent,'Cross stitches');
});
test('failed active project load still leaves the project picker enabled',async()=>{
 const {context,nodes}=setup({loadLocalProject:async()=>{throw Error('Damaged active project');}});
 await vm.runInContext('start()',context);assert.equal(nodes.get('chooseProject').disabled,false);assert.equal(nodes.get('localError').textContent,'Could not open the project. Please try again.');
});
test('a project with backstitch labels its displayed completion as cross stitches',async()=>{
 const chart={...pattern,backstitches:[{x1:0,y1:0,x2:1,y2:1,color:0}]};
 const saved=new Progress(chart);
 saved.states.fill(2);
 const pkg={pattern:chart,progress:saved.backup(),symbols:'test',overview:'test'};
 class ReadOnlyStore extends ProjectStore{async acquireWriteLock(){return false;}}
 const {context,nodes}=setup({loadLocalProject:async()=>({pkg}),ProjectStore:ReadOnlyStore});
 vm.runInContext('loadImage=async()=>({});cookieWelcome=async()=>{};',context);
 const started=vm.runInContext('start()',context);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(nodes.get('welcomeProgressText').textContent,'4 of 4 cross stitches · 100%');
 nodes.get('continueProject').onclick();
 await started;
 assert.equal(nodes.get('totalCount').textContent,'4 of 4 cross stitches done');
 vm.runInContext('nextColor()',context);
 assert.equal(nodes.get('toast').textContent,'All cross stitches are done!');
});
test('backstitch mode counts taps, ignores drag, pinch and ambiguous hits, and saves independently',async()=>{
 const {context,nodes,storage}=setup();
 vm.runInContext(`pattern.backstitches=[{x1:0,y1:0,x2:2,y2:0,color:0},{x1:1,y1:0,x2:1,y2:2,color:0}];
  progress=new Progress(pattern);projectStore=new ProjectStore(localStorage,pattern);cw=800;ch=600;bind();setMode('backstitch');`,context);
 const chart=nodes.get('chart');
 const point=(clientX,clientY,pointerId=1)=>({button:0,pointerId,clientX,clientY,preventDefault(){}});
 const [line,meeting,other]=[point(48,45),point(60,45),point(78,62,2)];
 const tap=p=>{chart.events.pointerdown(p);chart.events.pointerup(p);};
 tap(meeting);
 chart.events.pointerdown(line);chart.events.pointermove(point(74,45));chart.events.pointerup(point(74,45));
 vm.runInContext('view.x=38;view.y=45;',context);
 chart.events.pointerdown(line);chart.events.pointerdown(other);chart.events.pointerup(other);chart.events.pointerup(line);
 chart.events.pointerdown(line);chart.events.pointercancel(line);
 assert.equal(nodes.get('backstitchCount').textContent,'0 of 2 backstitch sections done');
 tap(line);
 assert.equal(nodes.get('backstitchCount').textContent,'1 of 2 backstitch sections done');
 nodes.get('backstitchStrands').onchange({target:{value:'2'}});
 await vm.runInContext('save();',context);
 const saved=JSON.parse(storage.getItem('stichzeit:'+pattern.id));
 assert.deepEqual(saved.done,[]);
 assert.deepEqual(saved.backstitchDone,['0:0:0:2:0']);
 assert.deepEqual(saved.backstitchStrands,[[0,2]]);
 nodes.get('undo').onclick();assert.equal(nodes.get('backstitchStrands').value,'0');
 nodes.get('undo').onclick();assert.equal(nodes.get('backstitchCount').textContent,'0 of 2 backstitch sections done');
 nodes.get('redo').onclick();assert.equal(nodes.get('backstitchCount').textContent,'1 of 2 backstitch sections done');
});
test('diagnostics distinguish a committed edit, a failed save and a verified retry',async()=>{
 const diagnostics=[];
 const {context,storage}=setup({recordDiagnostic:(event,details)=>diagnostics.push([event,details])});
 vm.runInContext(`projectStore=new ProjectStore(localStorage,pattern);progress.states[0]=2;changedProgress('paint');`,context);
 const setItem=storage.setItem;
 storage.setItem=()=>{throw new Error('test write failure');};
 await vm.runInContext(`save('background');`,context);
 assert.equal(storage.getItem('stichzeit:'+pattern.id),null);
 storage.setItem=setItem;
 await vm.runInContext(`save('background');`,context);
 assert.deepEqual(diagnostics.map(([event])=>event),['progress-awaiting-save','save-failed','save-verified']);
 assert.equal(diagnostics[1][1].pending,true);
 assert.equal(diagnostics[2][1].done,1);
 assert.deepEqual(JSON.parse(storage.getItem('stichzeit:'+pattern.id)).done,[0]);
});
test('a quota error frees diagnostic space before retrying a progress write once',async()=>{
 const diagnostics=[];
 const {context,storage}=setup({recordDiagnostic:event=>diagnostics.push(event),releaseDiagnosticStorage:()=>{storage.setItem=setItem;return true;}});
 vm.runInContext(`projectStore=new ProjectStore(localStorage,pattern);progress.states[0]=2;changedProgress('paint');`,context);
 const setItem=storage.setItem;
 storage.setItem=()=>{throw new DOMException('quota','QuotaExceededError');};
 await vm.runInContext(`save('background');`,context);
 assert.deepEqual(diagnostics,['progress-awaiting-save','save-retry-after-quota','save-verified']);
 assert.deepEqual(JSON.parse(storage.getItem('stichzeit:'+pattern.id)).done,[0]);
});
test('lock failure shows a readable explanation and never seeds browser progress',async()=>{
 const pkg={pattern,progress:new Progress(pattern).backup(),symbols:'test',overview:'test'};
 class LockedStore extends ProjectStore{async acquireWriteLock(){return false;}}
 const {context,nodes,storage}=setup({loadLocalProject:async()=>({pkg}),ProjectStore:LockedStore});
 vm.runInContext('loadImage=async()=>({});cookieWelcome=async()=>{};',context);
 // Keep querySelector results stable so an actual missing paragraph causes a failure.
 const paragraph={textContent:''};nodes.get('dialogContent').querySelector=()=>paragraph;
 const started=vm.runInContext('start()',context);await new Promise(resolve=>setImmediate(resolve));nodes.get('continueProject').onclick();await started;
 assert.match(paragraph.textContent,/another window/);assert.equal(nodes.get('importPanel').hidden,true);assert.equal(nodes.get('saveStatus').textContent,'View only in this window');assert.equal(storage.getItem('stichzeit:'+pattern.id),null);
});
test('restore writes merged earned achievements immediately and remains undoable',async()=>{
 const {context,nodes,storage}=setup();
 vm.runInContext(`projectStore=new ProjectStore(localStorage,pattern);progress.states[0]=2;updateAchievements(progress,{ownAction:true});projectStore.save(progress.backup());restoredBackup=new Progress(pattern).backup();bind();`,context);
 await nodes.get('confirmRestore').onclick();const saved=JSON.parse(storage.getItem('stichzeit:'+pattern.id));
 assert.deepEqual(saved.done,[]);assert.ok(saved.achievements.unlocked.includes('stitches-1'));assert.equal(saved.achievements.discovered,true);
 assert.equal(vm.runInContext('progress.undo();progress.states[0]',context),2);
});

test('paint celebrates only after committing; the next touch dismisses it; undo/redo never replay it',()=>{
 const shown=[],dismissals=[];
 class Presentation{show(fresh,point){shown.push({fresh,point});return true;}dismiss(){dismissals.push(1);}}
 const {context,nodes}=setup({MilestoneCelebration:Presentation});
 vm.runInContext(`cw=800;ch=600;pattern={id:'threshold',sourceHash:'a'.repeat(64),width:20,height:20,cells:Array(400).fill(0),palette:[{count:400,hex:'#123456'}]};progress=new Progress(pattern);progress.states.fill(2,1,100);updateAchievements(progress);bind();setMode('done');`,context);
 const event={button:0,pointerId:1,clientX:49,clientY:56,preventDefault(){}};
 const chart=nodes.get('chart');chart.events.pointerdown(event);assert.equal(shown.length,0);chart.events.pointercancel(event);assert.equal(shown.length,0);
 assert.equal(vm.runInContext('progress.counts().totalDone',context),99);
 chart.events.pointerdown(event);chart.events.pointerup(event);assert.equal(shown.length,1);assert.ok(shown[0].fresh.some(rule=>rule.id==='percent-25'));assert.equal(shown[0].point.color,'#123456');
 const before=dismissals.length;chart.events.pointerdown(event);assert.ok(dismissals.length>before);chart.events.pointercancel(event);
 vm.runInContext(`changeHistory('undo');changeHistory('redo');`,context);assert.equal(shown.length,1);
});

test('continue can retry after a pattern image fails to load',async()=>{
 const pkg={pattern,progress:new Progress(pattern).backup(),symbols:'test',overview:'test'};
 class ReadOnlyStore extends ProjectStore{async acquireWriteLock(){return false;}}
 const {context,nodes}=setup({loadLocalProject:async()=>({pkg}),ProjectStore:ReadOnlyStore});
 vm.runInContext("loadImage=async()=>{throw new AppError('imagesLoadFailed');};cookieWelcome=async()=>{};",context);
 const started=vm.runInContext('start()',context);
 await new Promise(resolve=>setImmediate(resolve));
 const button=nodes.get('continueProject');
 button.onclick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(button.disabled,false);
 assert.equal(button.textContent,'Try again →');
 assert.equal(nodes.get('localError').textContent,'The pattern images could not be loaded.');
 vm.runInContext('loadImage=async()=>({});',context);
 button.onclick();
 await started;
 assert.equal(nodes.get('appShell').hidden,false);
});

test('null backup gets a readable error and never opens the restore confirmation',async()=>{
 const {context,nodes}=setup();
 vm.runInContext('bind()',context);
 const paragraph={textContent:''};
 nodes.get('dialogContent').querySelector=()=>paragraph;
 const input=nodes.get('restoreInput');
 input.files=[{size:4,text:async()=>'null'}];
 await input.onchange();
 assert.equal(paragraph.textContent,'Choose a valid Cookie Stitch backup.');
 assert.equal(nodes.get('restoreDialog').open,false);
});

function setupBackupExport(navigator){
 const downloads=[];
 let blob;
 const {context,nodes}=setup({navigator,File,URL:{createObjectURL(value){blob=value;return 'blob:test';}}});
 vm.runInContext('bind()',context);
 context.document.createElement=()=>({click(){downloads.push({name:this.download,blob});},remove(){}});
 context.testPackage=fixture;
 vm.runInContext('currentPackage=testPackage;pattern=currentPackage.pattern;progress=new Progress(pattern);progress.states.set([2,3]);',context);
 return {nodes,downloads};
}

test('the iPad backup button shares a complete JSON file',async()=>{
 const shared=[];
 const {nodes,downloads}=setupBackupExport({
  platform:'MacIntel',maxTouchPoints:5,userAgent:'Macintosh',canShare:({files})=>files[0].type==='application/json',
  async share({files}){shared.push(files[0]);}
 });
 await nodes.get('backupButton').onclick();
 const [file]=shared;
 assert.match(file.name,/^cookie-stitch-project-Synthetic-template-.*\.json$/);
 const project=validateProject(await readBackupFile(file));
 assert.deepEqual(project.progress.done,[0]);
 assert.deepEqual(project.progress.parked,[1]);
 assert.equal(nodes.get('backupDownloadDialog').open,false);
 assert.equal(nodes.get('toast').hidden,true);
 assert.deepEqual(downloads,[]);
});

test('iPad share cancellation stays quiet and still permits explicit emergency download',async()=>{
 let shareAttempts=0,shared;
 const {nodes,downloads}=setupBackupExport({
  userAgent:'iPad',canShare:()=>true,
  async share({files}){[shared]=files;shareAttempts++;throw new DOMException('Sharing canceled','AbortError');}
 });
 await nodes.get('backupButton').onclick();
 assert.equal(shareAttempts,1);
 assert.equal(nodes.get('backupDownloadDialog').open,false);
 assert.equal(nodes.get('toast').hidden,true);
 assert.deepEqual(downloads,[]);
 await nodes.get('emergencyDownload').onclick();
 assert.equal(shareAttempts,1);
 const work=async file=>{const {savedAt,...data}=validateProject(await readBackupFile(file)).progress;return data;};
 assert.deepEqual(await work(downloads[0].blob),await work(shared));
});

test('a failed share only downloads the same backup on a fresh tap',async()=>{
 let shared;
 const {nodes,downloads}=setupBackupExport({
  userAgent:'iPad',canShare:()=>true,
  async share({files}){[shared]=files;throw new DOMException('Sharing failed','NotAllowedError');}
 });
 await nodes.get('emergencyBackup').onclick();
 assert.equal(nodes.get('backupDownloadDialog').open,true);
 assert.deepEqual(downloads,[]);
 nodes.get('downloadBackupFile').onclick();
 const [file]=downloads;
 assert.equal(file.name,shared.name);
 assert.equal(file.blob.type,'application/octet-stream');
 assert.equal(await file.blob.text(),await shared.text());
});

test('a browser without file sharing downloads a JSON backup directly',async()=>{
 const {nodes,downloads}=setupBackupExport({userAgent:'iPhone',canShare:()=>false,share(){assert.fail('Sharing is unavailable');}});
 await nodes.get('menuBackup').onclick();
 assert.equal(nodes.get('backupDownloadDialog').open,false);
 assert.match(downloads[0].name,/\.json$/);
 assert.deepEqual((await readBackupFile(downloads[0].blob)).progress.done,[0]);
});

test('restore persists only supported view fields',async()=>{
 const {context,nodes,storage}=setup();
 vm.runInContext(`projectStore=new ProjectStore(localStorage,pattern);restoredBackup=new Progress(pattern).backup();restoredBackup.view={x:44,isolate:false,color:500,arbitrary:'x'.repeat(100000)};bind();`,context);
 await nodes.get('confirmRestore').onclick();
 const saved=JSON.parse(storage.getItem('stichzeit:'+pattern.id));
 assert.deepEqual(saved.view,{x:44,isolate:false});
});

test('thread search matches lettered DMC codes and named whites regardless of case',()=>{
 const {context,nodes}=setup();
 vm.runInContext(`pattern.palette[0].dmc='B5200';pattern.palette[1].dmc='ECRU';buildPalette();bind();`,context);
 nodes.delete('noColors');
 const search=nodes.get('colorSearch');
 for(const [query,hidden] of [['b5200',[false,true]],['DMC eCrU',[true,false]],['',[false,false]]]){
  search.value=query;
  search.oninput();
  assert.equal(vm.runInContext('JSON.stringify(paletteButtons.map(row=>row.hidden))',context),JSON.stringify(hidden));
 }
});

test('opening a project chooses the first unfinished colour unless a colour was saved',async()=>{
 for(const [view,done,expected] of [[{},[0,2],1],[{color:0},[0,2],0],[{},[0,1,2,3],0]]){
  const initial=new Progress(pattern);
  for(const i of done)initial.states[i]=2;
  const pkg={pattern,progress:initial.backup(view),symbols:'test',overview:'test'};
  class ReadOnlyStore extends ProjectStore{async acquireWriteLock(){return false;}}
  const {context,nodes}=setup({loadLocalProject:async()=>({pkg}),ProjectStore:ReadOnlyStore});
  vm.runInContext('loadImage=async()=>({});cookieWelcome=async()=>{};',context);
  const started=vm.runInContext('start()',context);
  await new Promise(resolve=>setImmediate(resolve));
  nodes.get('continueProject').onclick();
  await started;
  assert.equal(vm.runInContext('selected',context),expected);
 }
});

test('the project menu offers prepared progress only when it can add stitches or review marks',()=>{
 const {context,nodes}=setup();
 const visible=()=>{
  vm.runInContext('showProjectMenu(true)',context);
  return !nodes.get('supplementProgress').hidden;
 };
 vm.runInContext('currentPackage={progress:new Progress(pattern).backup()}',context);
 assert.equal(visible(),false);
 vm.runInContext('currentPackage.progress.done=[1]; progress.states[1]=4',context);
 assert.equal(visible(),true);
 vm.runInContext('stale=true',context);
 assert.equal(visible(),false);
 vm.runInContext('stale=false;progress.states[1]=2',context);
 assert.equal(visible(),false);
 vm.runInContext('currentPackage.progress.review=[2]',context);
 assert.equal(visible(),true);
 vm.runInContext('progress.states[2]=4',context);
 assert.equal(visible(),false);
 nodes.get('projectRecovery').open=true;
 vm.runInContext('showProjectMenu(false)',context);
 assert.equal(nodes.get('projectRecovery').open,false);
});

test('adding prepared progress waits for confirmation, preserves existing stitches and can be undone',async()=>{
 const {context,nodes,storage}=setup();
 vm.runInContext(`
  const incoming=new Progress(pattern);
  incoming.states[1]=2;
  currentPackage={progress:incoming.backup()};
  progress.states[0]=2;
  projectStore=new ProjectStore(localStorage,pattern);
  projectStore.save(progress.backup());
  bind();
 `,context);
 const dialog=nodes.get('supplementDialog');
 const open=()=>nodes.get('supplementProgress').onclick();
 const confirm=()=>nodes.get('confirmSupplement').onclick();
 const saved=()=>JSON.parse(storage.getItem('stichzeit:'+pattern.id)).done;
 open();
 assert.equal(dialog.open,true);
 assert.match(nodes.get('supplementSummary').textContent,/Add 1 completed stitches/);
 assert.deepEqual(saved(),[0]);
 nodes.get('cancelSupplement').onclick();
 await confirm();
 assert.deepEqual(saved(),[0]);
 open();
 await confirm();
 assert.deepEqual(saved(),[0,1]);
 assert.equal(vm.runInContext('progress.undo();progress.states[1]',context),0);
});

test('a stale welcome screen cannot reopen or reseed a removed project',async()=>{
 const pkg={pattern,progress:new Progress(pattern).backup(),symbols:'test',overview:'test'};
 let released=false;
 class Store extends ProjectStore {
  async acquireWriteLock(){this.lockHeld=true;return true;}
  releaseWriteLock(){released=true;super.releaseWriteLock();}
 }
 const {context,nodes,storage}=setup({
  loadLocalProject:async()=>({pkg,instance:'old'}),ProjectStore:Store,
  isProjectInstalled:async(id,instance)=>{
   assert.equal(id,pattern.id);
   assert.equal(instance,'old');
   return false;
  },
 });
 vm.runInContext('loadImage=async()=>({});cookieWelcome=async()=>{};',context);
 const started=vm.runInContext('start()',context);
 await new Promise(resolve=>setImmediate(resolve));
 nodes.get('continueProject').onclick();
 await started;
 assert.equal(released,true);
 assert.equal(nodes.get('appShell').hidden,true);
 assert.equal(storage.getItem('stichzeit:'+pattern.id),null);
 assert.match(nodes.get('localError').textContent,/changed in another window/);
});

test('returning to a cached workspace cannot repair progress on a replaced project',async()=>{
 const pkg={pattern,progress:new Progress(pattern).backup(),symbols:'test',overview:'test'};
 let installed=true;
 class Store extends ProjectStore {
  async acquireWriteLock(){this.lockHeld=true;return true;}
 }
 const {context,nodes,events,storage}=setup({
  loadLocalProject:async()=>({pkg,instance:'old'}),ProjectStore:Store,
  isProjectInstalled:async()=>installed,
 });
 const key='stichzeit:'+pattern.id;
 storage.setItem(key,'unreadable old state');
 vm.runInContext('loadImage=async()=>({});cookieWelcome=async()=>{};',context);
 const started=vm.runInContext('start()',context);
 await new Promise(resolve=>setImmediate(resolve));
 nodes.get('continueProject').onclick();
 await started;
 assert.equal(vm.runInContext('recoveryNeeded',context),true);
 events.get('pagehide')({persisted:true});
 installed=false;
 const replacement=new Progress({...pattern,sourceHash:'b'.repeat(64)});
 const newState=JSON.stringify(replacement.backup());
 storage.setItem(key,newState);
 await events.get('pageshow')({persisted:true});
 assert.equal(vm.runInContext('projectStore.lockHeld',context),false);
 vm.runInContext('restoredBackup=new Progress(pattern).backup();',context);
 await nodes.get('confirmRestore').onclick();
 assert.equal(storage.getItem(key),newState);
});

test('fitting, minimap and palette changes cannot redirect an active stroke',()=>{
 const {context,nodes}=setup({fixturePattern:fixture.pattern});
 vm.runInContext("pattern=fixturePattern; progress=new Progress(pattern);progress.states[2]=2;view={x:215,y:40,size:22};bind();setMode('done');",context);
 const events=nodes.get('chart').events;
 const start={pointerId:1,button:0,clientX:226,clientY:73,preventDefault(){}};
 events.pointerdown(start);
 nodes.get('fit').onclick();
 nodes.get('minimap').events.pointerdown({...start,pointerId:2,clientX:770});
 vm.runInContext('chooseColor(1)',context);
 events.pointermove({...start,clientX:227});
 events.pointerup({...start,clientX:227});
 assert.deepEqual(vm.runInContext('progress.backup().done',context),[2,12]);
 assert.equal(vm.runInContext('mode',context),'done');
 assert.equal(vm.runInContext('selected',context),0);
 assert.equal(vm.runInContext('view.x',context),215);
});

test('pinching after starting a stroke and releasing a park on a different cell leave no mark',()=>{
 const {context,nodes}=setup();
 vm.runInContext("bind();setMode('done');",context);
 const e=nodes.get('chart').events;
 const a={pointerId:1,button:0,clientX:49,clientY:56,preventDefault(){}}, b={...a,pointerId:2,clientY:78};
 e.pointerdown(a);e.pointerdown(b);e.pointermove({...b,clientY:95});e.pointerup(b);e.pointerup(a);
 assert.equal(vm.runInContext("progress.counts().totalDone",context),0);
 assert.equal(vm.runInContext("progress.undoStack.length",context),0);
 vm.runInContext("view={x:38,y:45,size:22};setMode('park');",context);
 e.pointerdown(a);e.pointerup({...a,clientY:78});
 assert.equal(vm.runInContext('progress.counts().totalParked',context),0);
});

test('the release position completes a stroke even when the last move was coalesced',()=>{
 const {context,nodes}=setup();
 vm.runInContext("bind();setMode('done');",context);
 const e=nodes.get('chart').events;
 const start={pointerId:1,button:0,clientX:49,clientY:56,preventDefault(){}};
 e.pointerdown(start);e.pointerup({...start,clientY:78});
 assert.deepEqual(vm.runInContext('progress.backup().done',context),[0,2]);
 vm.runInContext("setMode('erase')",context);
 e.pointerdown(start);e.pointercancel({...start,clientY:78});
 assert.deepEqual(vm.runInContext('progress.backup().done',context),[0,2]);
});

test('backup names keep Unicode project titles, avoid path characters and fall back to the ID',()=>{
 const {context}=setup();
 const title=value=>{context.value=value;return vm.runInContext("backupTitle({title:value,id:'safe-id'})",context);};
 assert.equal(title(' Pokémon: A/B *? '),'Pokémon-A-B');
 assert.equal(title(' . / : '),'safe-id');
 assert.ok(Buffer.byteLength(title('🍪'.repeat(70)))<=176);
});

test('rapid edits keep at most one waiting write and only the latest can report saved',async()=>{
 const writes=[],waiting=[];
 const {context,nodes}=setup({write:data=>new Promise(resolve=>{writes.push(data.done);waiting.push(resolve);})});
 vm.runInContext("projectStore={save:write};progress.states[0]=2;changedProgress('first')",context);
 await new Promise(resolve=>setImmediate(resolve));
 for(let i=0;i<10;i++){
  vm.runInContext("progress.states[2]=progress.states[2]?0:2;changedProgress('paint')",context);
  await new Promise(resolve=>setImmediate(resolve));
 }
 vm.runInContext("progress.states[1]=2;changedProgress('last')",context);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(writes,[[0]]);
 waiting.shift()();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(nodes.get('saveStatus').textContent,'Saving …');
 assert.deepEqual(writes,[[0],[0,1]]);
 waiting.shift()();
 await vm.runInContext('saveTail',context);
 assert.match(nodes.get('saveStatus').textContent,/Saved on this device/);
 assert.equal(vm.runInContext('progressSavePending',context),false);
});

test('pagehide drains a delayed restore before releasing the lock or checking pageshow',async()=>{
 let finish;
 const log=[];
 const {context,events,nodes}=setup({store:{
  save:()=>new Promise(resolve=>{finish=()=>{log.push('commit');resolve();};}),
  releaseWriteLock(){log.push('release');},
  async acquireWriteLock(){log.push('check');return false;}
 }});
 vm.runInContext('projectStore=store;progress.states[0]=2;restoredBackup=new Progress(pattern).backup();bind()',context);
 const pending=nodes.get('confirmRestore').onclick();
 await new Promise(resolve=>setImmediate(resolve));
 events.get('pagehide')({persisted:true});
 const returned=events.get('pageshow')({persisted:true});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(log,[]);
 finish();
 await Promise.all([pending,returned]);
 assert.deepEqual(log.slice(0,3),['commit','release','check']);
 assert.equal(vm.runInContext('stale',context),true);
 assert.equal(vm.runInContext('progress.states[0]',context),0);
});

test('a failed migration cannot become editable on a cached page return',async()=>{
 const {context,events}=setup({store:{
  current:fixture.progress,pair:{},
  releaseWriteLock(){},
  async acquireWriteLock(){return true;},
  async unchanged(){return true;},
  async migrate(){throw Error('quota');}
 }});
 vm.runInContext('projectStore=store;migrationFailed=stale=true;bind()',context);
 events.get('pagehide')({persisted:true});
 await events.get('pageshow')({persisted:true});
 assert.equal(vm.runInContext('stale',context),true);
});
