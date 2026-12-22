import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {IDBFactory} from 'fake-indexeddb';
import {LocalProjects} from '../public/local-project.mjs';
import {ProjectStore} from '../public/project-store.mjs';
import {Progress} from '../public/progress.mjs';
function second(){const p=structuredClone(fixture);p.pattern.id='second-project';p.progress.patternId=p.pattern.id;p.pattern.title='Second';return p;}
test('add, activate and reopen preserve separate saved progress for both projects',async()=>{
 const idb=new IDBFactory(),projects=new LocalProjects(idb),a=fixture,b=second();
 const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
 const open=async pkg=>{
  const {instance}=await projects.get(pkg.pattern.id);
  const store=new ProjectStore(storage,pkg.pattern,{projects,instance});
  await store.acquireWriteLock({request:(_,options,callback)=>callback({})});
  await store.load(pkg.progress);
  return store;
 };
 for(const [pkg,index,state] of [[a,0,3],[b,1,2]]){
  await projects.put(pkg);
  const p=new Progress(pkg.pattern);p.restore(pkg.progress);p.states[index]=state;
  const store=await open(pkg);
  await store.save(p.backup());
  store.releaseWriteLock();
 }
 assert.equal((await projects.load()).id,b.pattern.id);await projects.activate(a.pattern.id);assert.equal((await new LocalProjects(idb).load()).id,a.pattern.id);
 assert.ok((await open(a)).current.parked.includes(0));
 assert.ok((await open(b)).current.done.includes(1));
 assert.deepEqual((await projects.list(record=>({id:record.id}))).map(r=>r.id).sort(),[a.pattern.id,b.pattern.id].sort());
 await projects.put(a);assert.ok((await open(a)).current.parked.includes(0));
});
test('reimport accepts key reordering and rejects changed images atomically',async()=>{
 const projects=new LocalProjects(new IDBFactory());await projects.put(fixture);const reordered=structuredClone(fixture);reordered.pattern=Object.fromEntries(Object.entries(reordered.pattern).reverse());await projects.put(reordered);
 const changed=structuredClone(fixture);changed.overview='data:image/png;base64,'+Buffer.concat([Buffer.from(changed.overview.slice(22),'base64'),Buffer.from([0,0,0])]).toString('base64');
 await assert.rejects(projects.put(changed),/anderen Musterbildern/);assert.equal((await projects.load()).pkg.overview,fixture.overview);
 await assert.rejects(projects.activate('missing'),/nicht mehr vorhanden/);assert.equal((await projects.load()).id,fixture.pattern.id);
});
test('damaged active template does not prevent listing or activating another project',async()=>{
 const projects=new LocalProjects(new IDBFactory());await projects.put(fixture);const b=second();await projects.put(b);
 const db=await projects.open();await new Promise((resolve,reject)=>{const tx=db.transaction('templates','readwrite');tx.objectStore('templates').put({id:b.pattern.id,pkg:{pattern:{id:b.pattern.id,title:'Damaged'}}});tx.oncomplete=resolve;tx.onabort=reject;});db.close();
 assert.equal((await projects.list()).length,2);await assert.rejects(projects.activate(b.pattern.id));await projects.activate(fixture.pattern.id);assert.equal((await projects.load()).id,fixture.pattern.id);
});

test('reopening recovers the only installed project when the active setting is missing or stale',async()=>{
 const idb=new IDBFactory(),projects=new LocalProjects(idb);
 const lookups=[];
 await projects.load(status=>lookups.push(status));
 await projects.load(status=>lookups.push(status));
 assert.deepEqual(lookups,[
  {selection:'missing',result:'empty',databaseCreated:true},
  {selection:'missing',result:'empty',databaseCreated:false},
 ]);
 await projects.put(fixture);
 const {id,instance,pkg}=await projects.load();
 const db=await projects.open();
 async function setActive(value){
  await new Promise((resolve,reject)=>{
   const tx=db.transaction('settings','readwrite'),settings=tx.objectStore('settings');
   if(value===undefined)settings.delete('active');
   else settings.put(value,'active');
   tx.oncomplete=resolve;tx.onabort=reject;
  });
 }
 try{
  for(const value of [undefined,'missing-project',{}]){
   await setActive(value);
   const reopened=await new LocalProjects(idb).load();
   assert.equal(reopened.id,id);
   assert.equal(reopened.instance,instance);
   assert.deepEqual(reopened.pkg.progress,pkg.progress);
  }
  const b=second();
  await projects.put(b);
  await setActive(undefined);
  assert.equal(await projects.load(),null);
  assert.equal((await projects.list()).length,2);
 }finally{db.close();}
});

function storageFixture(){
 const values=new Map();
 return {
  getItem:key=>values.get(key)??null,
  setItem:(key,value)=>values.set(key,value),
  removeItem:key=>values.delete(key),
 };
}

test('deleting an inactive and then the last project clears only the intended local data',async()=>{
 const projects=new LocalProjects(new IDBFactory());
 const a=fixture,b=second(),storage=storageFixture();
 await projects.put(a);
 await projects.put(b);
 const first=new ProjectStore(storage,a.pattern),last=new ProjectStore(storage,b.pattern);
 for(const store of [first,last]){
  storage.setItem(store.key,'saved');
  storage.setItem(store.recoveryKey,'previous');
 }
 await assert.rejects(async()=>first.removeProgress());
 assert.equal(storage.getItem(first.key),'saved');
 const locks={request:async(_name,_options,callback)=>callback({})};
 await first.acquireWriteLock(locks);
 const instanceA=(await projects.list()).find(record=>record.id===a.pattern.id).instance;
 await projects.remove(a.pattern.id,instanceA,()=>first.removeProgress());
 first.releaseWriteLock();
 assert.equal(storage.getItem(first.key),null);
 assert.equal(storage.getItem(first.recoveryKey),null);
 assert.equal(storage.getItem(last.key),'saved');
 assert.equal(storage.getItem(last.recoveryKey),'previous');
 assert.equal((await projects.load()).id,b.pattern.id);
 await last.acquireWriteLock(locks);
 await projects.remove(b.pattern.id,(await projects.load()).instance,()=>last.removeProgress());
 last.releaseWriteLock();
 assert.deepEqual(await projects.list(),[]);
 assert.equal(await projects.load(),null);
 assert.equal(storage.getItem(last.key),null);
 assert.equal(storage.getItem(last.recoveryKey),null);
});

test('interrupted deletion blocks importing and opening the same project until it can finish',async()=>{
 const projects=new LocalProjects(new IDBFactory());
 await projects.put(fixture);
 const {id,instance}=await projects.load();
 await assert.rejects(projects.remove(id,instance,()=>{throw new Error('cleanup interrupted');}),/cleanup interrupted/);
 assert.equal(await projects.load(),null);
 assert.equal((await projects.list())[0].deleting,true);
 await assert.rejects(projects.put(fixture),/Schließe das Löschen ab/);
 await assert.rejects(projects.activate(id),/nicht mehr vorhanden/);
 await projects.remove(id,instance,()=>{});
 assert.deepEqual(await projects.list(),[]);
 await projects.put(fixture);
 assert.equal((await projects.load()).id,id);
});

test('an old project list cannot delete a replacement imported under the same ID',async()=>{
 const projects=new LocalProjects(new IDBFactory());
 await projects.put(fixture);
 const {id,instance}=await projects.load();
 await projects.put(fixture);
 assert.equal(await projects.isInstalled(id,instance),true,'reimport preserves the existing installation');
 await projects.remove(id,instance,()=>{});
 const replacement=structuredClone(fixture);
 replacement.pattern.title='Replacement';
 await projects.put(replacement);
 assert.equal(await projects.isInstalled(id,instance),false);
 let cleared=false;
 await assert.rejects(projects.remove(id,instance,()=>{cleared=true;}),/anderen Fenster geändert/);
 assert.equal(cleared,false);
 assert.equal((await projects.load()).pkg.pattern.title,'Replacement');
});
