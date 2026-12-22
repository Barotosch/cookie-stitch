import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {IDBFactory} from 'fake-indexeddb';
import {fixture} from './fixture.mjs';
import * as local from '../public/local-project.mjs';
import {ProjectStore,StorageConflict} from '../public/project-store.mjs';
import {Progress} from '../public/progress.mjs';
import {availableRules,updateAchievements} from '../public/achievements.mjs';
import * as i18n from '../public/i18n.mjs';

const source=readFileSync(new URL('../public/local-boot.mjs',import.meta.url),'utf8')
 .replace(/^(?:import |export \{).*;\n/gm,'').replace(/^export /gm,'');
const file=pkg=>new Blob([JSON.stringify(pkg)]);
const locks={request:async(_name,_options,callback)=>callback({})};

function setup(){
 const projects=new local.LocalProjects(new IDBFactory());
 const nodes=new Map(),values=new Map();
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 function get(id){
  if(!nodes.has(id))nodes.set(id,{
   open:false,
   addEventListener(name,callback){this[name+'Listener']=callback;},
   showModal(){this.open=true;},
   close(value){this.open=false;this.returnValue=value;this.closeListener?.();}
  });
  return nodes.get(id);
 }
 let reloads=0;
 const context=vm.createContext({
  ...local,...i18n,Progress,StorageConflict,recordDiagnostic(){},
  LocalProjects:class{constructor(){return projects;}},
  ProjectStore:class extends ProjectStore{acquireWriteLock(){return super.acquireWriteLock(locks);}},
  document:{getElementById:get},localStorage:storage,location:{reload(){reloads++;}},
  Image:class{set src(value){if(value.endsWith('AAAA'))this.onerror();else this.onload();}},
 });
 vm.runInContext(source,context);
 async function answerBackup(action){
  const dialog=get('backupImportDialog');
  for(let i=0;i<100&&!dialog.open;i++)await new Promise(resolve=>setTimeout(resolve,2));
  assert.equal(dialog.open,true);
  dialog.close(action);
 }
 return {projects,storage,get,importBackup:context.importProjectFile,answerBackup,reloads:()=>reloads};
}

async function reopen(projects,storage,pattern=fixture.pattern){
 const {instance}=await projects.get(pattern.id);
 const store=new ProjectStore(storage,pattern,{projects,instance});
 await store.load();
 return store;
}
function backup(pkg=fixture){
 const progress=new Progress(pkg.pattern);
 progress.states[1]=2;
 progress.states[2]=3;
 return {...pkg,progress:progress.backup({size:13,x:52,y:48,color:0})};
}

test('one complete file installs template, stitch states and view into empty storage',async()=>{
 const {importBackup,projects,reloads}=setup(),incoming=backup();
 await importBackup(file(incoming));
 const actual=(await projects.load()).pkg;
 assert.deepEqual(actual.pattern,local.validateProject(incoming).pattern);
 assert.deepEqual(actual.progress.done,[1]);
 assert.deepEqual(actual.progress.parked,[2]);
 assert.deepEqual(actual.progress.view,incoming.progress.view);
 assert.equal(reloads(),1);
});

test('unreadable and malformed files are rejected before confirming or installing a project',async()=>{
 const {importBackup,projects,get,reloads}=setup();
 const unavailable={size:50,async text(){throw new DOMException('File provider unavailable','NotReadableError');}};
 await assert.rejects(importBackup(unavailable),{code:'backupReadFailed'});
 await assert.rejects(importBackup(new Blob(['<html>Preview</html>'])),{code:'invalidJson'});
 await assert.rejects(importBackup(file(fixture.progress)),{code:'progressBackupNeedsProject'});
 assert.equal(get('backupImportDialog').open,false);
 assert.deepEqual(await projects.list(),[]);
 assert.equal(reloads(),0);
});

test('existing progress stays until confirmation and is available from local recovery',async()=>{
 const {importBackup,projects,storage,answerBackup,get,reloads}=setup();
 await projects.put(fixture);
 const store=new ProjectStore(storage,fixture.pattern);
 storage.setItem(store.key,JSON.stringify(backup().progress));
 const before=storage.getItem(store.key);
 let opening=importBackup(file(fixture));
 await answerBackup('cancel');await opening;
 assert.equal(storage.getItem(store.key),before);
 assert.equal(reloads(),0);
 opening=importBackup(file(fixture));
 await answerBackup('restore');await opening;
 assert.match(get('backupImportSummary').textContent,/Synthetic template/);
 const restored=await reopen(projects,storage);
 assert.deepEqual(restored.current.done,fixture.progress.done);
 assert.equal(restored.recovery().done[0],1);
 assert.equal(storage.getItem(store.key),before);
 assert.equal(reloads(),1);
});

test('restoring a 0.4.4 project backup keeps later backstitch work and strand settings',async()=>{
 const {importBackup,projects,storage,answerBackup,get}=setup();
 const pattern={...fixture.pattern,backstitches:[{x1:0,y1:1,x2:2,y2:1,color:0}]};
 const older={...fixture,version:3,pattern};
 await projects.put(older);
 const progress=new Progress(pattern);
 progress.begin();progress.setBackstitch(0,true);progress.setStrands(0,2);progress.commit();
 const store=new ProjectStore(storage,pattern);
 storage.setItem(store.key,JSON.stringify(progress.backup()));
 const opening=importBackup(file(older));
 await answerBackup('restore');await opening;
 assert.match(get('backupImportSummary').textContent,/keeps the current backstitch progress/);
 const restored=await reopen(projects,storage,pattern);
 const saved=restored.current;
 assert.deepEqual(saved.done,fixture.progress.done);
 assert.deepEqual(saved.backstitchDone,progress.backup().backstitchDone);
 assert.deepEqual(saved.backstitchStrands,[[0,2]]);
 await restored.acquireWriteLock(locks);
 await restored.save({...saved,backstitchDone:[]});
 assert.deepEqual(restored.recovery().backstitchDone,saved.backstitchDone);
});

test('a renamed copy of the same PDF accepts a backup and retains its installed artwork',async()=>{
 const {importBackup,projects,answerBackup}=setup();
 const pattern={...fixture.pattern,id:'pdf-'+fixture.pattern.sourceHash,sourceName:'Renamed source'};
 const installed={...fixture,pattern,progress:new Progress(pattern).backup()};
 await projects.put(installed);
 const incoming=backup({...installed,pattern:{...pattern,sourceName:'Original download'}});
 const opening=importBackup(file(incoming));
 await answerBackup('restore');await opening;
 assert.equal((await projects.load()).pkg.pattern.sourceName,'Renamed source');
 const different={...incoming,pattern:{...incoming.pattern,cells:[...incoming.pattern.cells].reverse()}};
 await assert.rejects(importBackup(file(different)),error=>error.code==='projectMismatch');
});

test('confirmed full backup repairs a stored image that has a valid header but cannot decode',async()=>{
 const {importBackup,projects,answerBackup}=setup();
 const broken={...fixture,symbols:fixture.symbols.slice(0,86)+'AAAA'};
 await projects.put(broken);
 const original=(await projects.load()).instance;
 const opening=importBackup(file(backup()));
 await answerBackup('restore');await opening;
 const repaired=await projects.load();
 assert.notEqual(repaired.instance,original);
 assert.equal(repaired.pkg.symbols,fixture.symbols);
 assert.deepEqual(repaired.pkg.progress.done,[1]);
});

test('failed progress write during orphan recovery preserves the saved work and other active project',async()=>{
 const {importBackup,projects,storage,answerBackup}=setup();
 const incoming=backup(),otherPattern={...fixture.pattern,id:'other-project'};
 await projects.put({...fixture,pattern:otherPattern,progress:new Progress(otherPattern).backup()});
 const store=new ProjectStore(storage,fixture.pattern);
 storage.setItem(store.key,JSON.stringify(fixture.progress));
 const before=storage.getItem(store.key);
 const pair=projects.progressPair.bind(projects);
 projects.progressPair=(id,instance,write)=>{
  if(write)throw Error('Full storage');
  return pair(id,instance);
 };
 const opening=importBackup(file(incoming));
 const rejection=assert.rejects(opening,error=>error.code==='backupTemplateRecovered');
 await answerBackup('restore');await rejection;
 assert.equal(storage.getItem(store.key),before);
 assert.equal((await projects.load()).id,otherPattern.id);
 assert.equal((await projects.get(fixture.pattern.id)).pkg.pattern.id,fixture.pattern.id);
});

test('blank fabric survives a complete backup and cannot be marked or restored as a stitch',async()=>{
 const pattern={...fixture.pattern,cells:fixture.pattern.cells.map((color,index)=>index===0?null:color),
  palette:fixture.pattern.palette.map((color,index)=>({...color,count:color.count-(fixture.pattern.cells[0]===index)}))};
 const progress=new Progress(pattern);
 progress.begin();
 assert.equal(progress.set(0,2,null),false);
 assert.equal(progress.set(0,3,fixture.pattern.cells[0]),false);
 progress.set(1,2,pattern.cells[1]);
 progress.commit();
 const backup={...fixture,version:2,pattern,progress:progress.backup()};
 assert.throws(()=>local.validateProject({...backup,version:1}),error=>error.code==='invalidColor');
 assert.throws(()=>local.validateProject({...backup,progress:{...backup.progress,done:[0]}}),error=>error.code==='invalidStitch');
 const {importBackup,projects}=setup();
 await importBackup(file(backup));
 const {pkg}=await projects.load();
 assert.equal(pkg.pattern.cells[0],null);
 assert.equal(pkg.version,2);
 assert.deepEqual(pkg.progress.done,[1]);
 const restored=new Progress(pkg.pattern);
 restored.restore(pkg.progress);
 assert.equal(restored.totalStitches,pattern.cells.length-1);
 restored.begin();
 pattern.cells.forEach((color,index)=>{if(color!==null)restored.set(index,2,color);});
 restored.commit();
 restored.restore(restored.backup());
 assert.equal(restored.counts().totalDone,restored.totalStitches);
 assert.ok(restored.achievements.unlocked.includes('percent-100'));
});


test('an unfinished stitch holds back a corner milestone, while blank fabric does not',()=>{
 const width=21,height=21,cells=Array(width*height).fill(null);
 cells[0]=cells[1]=cells[10*width+10]=0;
 const pattern={width,height,cells,palette:[{count:3}]},progress=new Progress(pattern);
 assert.ok(availableRules(pattern).some(rule=>rule.id==='corner-1'));
 progress.states[0]=2;
 updateAchievements(progress);
 assert.ok(!progress.achievements.unlocked.includes('corner-1'));
 progress.states[1]=2;
 updateAchievements(progress);
 assert.ok(progress.achievements.unlocked.includes('corner-1'));
 assert.ok(!availableRules({...pattern,cells:cells.map((color,i)=>i<2?null:color)}).some(rule=>rule.id==='corner-1'));
});

test('legacy repairs warn about empty outlines and keep an orphaned v5 recovery available',async()=>{
 const {projects,importBackup,storage,answerBackup,get}=setup();
 const pattern={...fixture.pattern,backstitches:[{x1:0,y1:1,x2:2,y2:3,color:0}]};
 const older={...fixture,version:3,pattern};
 await projects.put(older);
 const store=new ProjectStore(storage,pattern),state=new Progress(pattern);
 state.begin();state.setBackstitch(0,true);state.setStrands(0,2);state.commit();
 const previous=JSON.stringify(state.backup());
 storage.setItem(store.recoveryKey,previous);
 const opening=importBackup(file(older));
 await answerBackup('restore');
 await opening;
 assert.match(get('backupImportSummary').textContent,/will start empty/);
 assert.equal(storage.getItem(store.recoveryKey),previous);
 assert.deepEqual((await reopen(projects,storage,pattern)).current.backstitchDone,[]);
});

test('repair a damaged package without losing the compact pre-restore copy',async()=>{
 const {projects,importBackup,answerBackup,storage}=setup();
 await projects.put(fixture);
 const {id,instance}=await projects.load();
 const store=await reopen(projects,storage);
 await store.acquireWriteLock(locks);
 await store.save(backup().progress);
 store.releaseWriteLock();
 const db=await projects.open();
 await new Promise((resolve,reject)=>{
  const tx=db.transaction('templates','readwrite');
  tx.objectStore('templates').put({id,instance,pkg:{}});
  tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
 });
 db.close();
 await assert.rejects(store.write(store.pair.current),{code:'projectDeleteChanged'});
 const opening=importBackup(file(fixture));
 await answerBackup('restore');
 await opening;
 const repaired=await reopen(projects,storage);
 assert.notEqual(repaired.instance,instance);
 assert.deepEqual(repaired.current.done,fixture.progress.done);
 assert.deepEqual(repaired.recovery().done,[1]);
});
