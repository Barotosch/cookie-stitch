import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory,IDBObjectStore} from 'fake-indexeddb';
import {ProjectStore,StorageConflict} from '../public/project-store.mjs';
import {LocalProjects} from '../public/local-project.mjs';
import {Progress} from '../public/progress.mjs';
import {fixture} from './fixture.mjs';

const {pattern}=fixture;
const key='stichzeit:'+pattern.id;
const empty=new Progress(pattern).backup();
function locks(){
 const held=new Set();
 return {async request(name,options,callback){if(held.has(name))return callback(null);held.add(name);try{return await callback({name});}finally{held.delete(name);}}};
}
async function setup({current,previous,pkg=fixture,projects=new LocalProjects(new IDBFactory())}={}){
 const values=new Map(),storage={getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k)};
 if(current!==undefined)values.set(key,JSON.stringify(current));
 if(previous!==undefined)values.set(key+':previous-valid',JSON.stringify(previous));
 if(!await projects.get(pattern.id))await projects.put(pkg);
 const {instance}=await projects.get(pattern.id);
 const fresh=()=>new ProjectStore(storage,pkg.pattern,{projects,instance});
 const manager=locks(),store=fresh();
 await store.acquireWriteLock(manager);
 const read=()=>projects.progressPair(pattern.id,instance);
 async function edit(fn){
  const db=await projects.open();
  try{await new Promise((resolve,reject)=>{
   const tx=db.transaction(['progress','settings'],'readwrite');
   fn(tx.objectStore('progress'),tx.objectStore('settings'));
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}
 }
 return {values,projects,instance,fresh,store,manager,read,edit};
}

test('upgrade a v1 library without an instance ID, preserve both copies and reject old clients',async()=>{
 const idb=new IDBFactory();
 const pkg={...fixture,version:3,pattern:{...pattern,backstitches:[{x1:0,y1:1,x2:2,y2:1,color:0}]}};
 await new Promise((resolve,reject)=>{
  const request=idb.open('cookie-stitch-local-projects',1);
  request.onupgradeneeded=()=>{
   request.result.createObjectStore('templates',{keyPath:'id'}).put({id:pattern.id,pkg});
   request.result.createObjectStore('settings').put(pattern.id,'active');
  };
  request.onsuccess=()=>{request.result.close();resolve();};
  request.onerror=()=>reject(request.error);
 });
 const p=new Progress(pkg.pattern);
 p.states.set([1,2,3,4]);p.backstitchStates[0]=1;p.backstitchStrands[0]=3;
 p.achievements.seenColors=[1];
 const current={...p.backup({size:13,x:42,color:1,skein:{fabricCount:18,strands:2,over:1}}),localProject:true};
 const {store,fresh,read,values,projects}=await setup({current,previous:fixture.progress,pkg,projects:new LocalProjects(idb)});
 const original=new Map(values);
 assert.equal((await projects.load()).id,pattern.id);
 const reader=fresh();
 assert.deepEqual(await reader.load(empty),current);
 await assert.rejects(reader.migrate(),{code:'lockedSave'});
 assert.equal((await read()).head,undefined);
 await store.load(empty);
 await store.migrate();
 const pair=await read();
 assert.ok(pair.current instanceof Uint8Array&&pair.previous instanceof Uint8Array);
 const reopened=fresh();
 assert.deepEqual(await reopened.load(empty),current);
 assert.deepEqual(reopened.recovery(),fixture.progress);
 assert.deepEqual(values,original);
 assert.equal(await new Promise(resolve=>{
  const request=idb.open('cookie-stitch-local-projects',1);
  request.onerror=()=>resolve(request.error.name);
  request.onsuccess=()=>resolve('downgraded');
 }),'VersionError');
});

test('exclusive editing and stale snapshots guard both new and old tabs',async()=>{
 const {store,fresh,manager,read,values}=await setup();
 const other=fresh();
 assert.equal(await other.acquireWriteLock(manager),false);
 await other.load(empty);
 await assert.rejects(other.save(empty),{code:'lockedSave'});
 await store.load(empty);
 await store.save(fixture.progress);
 const saved=await read();
 store.releaseWriteLock();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(await other.acquireWriteLock(manager),true);
 await assert.rejects(other.save(empty),StorageConflict);
 assert.deepEqual(await other.load(empty),fixture.progress);
 values.set(key,JSON.stringify(empty));
 await assert.rejects(other.save(empty),StorageConflict);
 assert.deepEqual(await read(),saved);
});

test('migration and later saves roll back a quota failure or altered readback after writing current',async t=>{
 for(const kind of ['quota','readback'])for(const migrated of [false,true]){
  const {store,fresh,read,values}=await setup({current:fixture.progress,previous:empty});
  await store.load(empty);
  if(migrated)await store.migrate();
  const before=await read(),legacy=new Map(values);
  const put=IDBObjectStore.prototype.put;
  const mock=t.mock.method(IDBObjectStore.prototype,'put',function(data,id){
   if(this.name==='progress'&&id.endsWith(':previous')){
    if(kind==='quota')throw new DOMException('Full','QuotaExceededError');
    data=new Uint8Array([0]);
   }
   return put.call(this,data,id);
  });
  await assert.rejects(migrated?store.save(empty):store.migrate(),kind==='quota'?{name:'QuotaExceededError'}:{code:'saveVerify'});
  mock.mock.restore();
  assert.deepEqual(await read(),before);
  assert.deepEqual(values,legacy);
  const reader=fresh();
  assert.deepEqual(await reader.load(empty),fixture.progress);
  assert.deepEqual(reader.recovery(),empty);
  await store.save(empty);
  assert.deepEqual(store.recovery(),fixture.progress);
 }
});

test('missing or damaged migrated current never falls back to stale legacy data or the seed',async()=>{
 for(const damaged of [true,false]){
  const {store,fresh,edit,read,values,manager}=await setup({current:fixture.progress,previous:empty});
  await store.load(empty);
  await store.migrate();
  const newer={...fixture.progress,done:[0,2,4,6]};
  await store.save(newer);
  await store.save(empty);
  store.releaseWriteLock();
  await edit(progress=>damaged?progress.put(new Uint8Array(20),pattern.id):progress.delete(pattern.id));
  const before=await read(),repair=fresh();
  await repair.acquireWriteLock(manager);
  await assert.rejects(repair.load(fixture.progress),{code:damaged?'invalidProgress':'missingProgress'});
  assert.deepEqual(repair.recovery(),newer);
  await assert.rejects(repair.save(empty),{code:'missingProgress'});
  assert.deepEqual(await read(),before);
  await repair.save(repair.recovery(),{replaceCorrupt:true});
  assert.deepEqual(await fresh().load(empty),newer);
  assert.deepEqual(JSON.parse(values.get(key)),fixture.progress);
 }
});

test('an absent migration marker with surviving bytes cannot silently select legacy progress',async()=>{
 const {store,edit,fresh}=await setup({current:empty});
 await store.load();
 await store.save(fixture.progress);
 await edit((_,settings)=>settings.delete('progress:'+pattern.id));
 await assert.rejects(fresh().load(empty),StorageConflict);
});

test('orphaned legacy recovery blocks seeding and invalid conversion leaves both keys intact',async()=>{
 for(const current of [undefined,{...empty,version:3,review:[4]}]){
  const {store,values,read}=await setup({current,previous:fixture.progress});
  const before=new Map(values);
  if(!current){
   await assert.rejects(store.load(empty),{code:'missingProgress'});
   await assert.rejects(store.save(empty),{code:'missingProgress'});
  }else{
   await store.load(empty);
   await assert.rejects(store.migrate(),{code:'invalidProgress'});
  }
  assert.deepEqual(store.recovery(),fixture.progress);
  assert.deepEqual(values,before);
  assert.equal((await read()).head,undefined);
 }
});

test('review changes rotate recovery but colour, view and achievements do not',async()=>{
 const {store,fresh}=await setup();
 await store.load(empty);
 await store.save(empty);
 const review={...empty,review:[5]};
 await store.save(review);
 assert.deepEqual(store.recovery(),empty);
 await store.save(empty);
 await store.save({...empty,achievements:{...empty.achievements,seenColors:[0]},view:{size:36,color:0}});
 const reader=fresh();
 assert.deepEqual((await reader.load()).achievements.seenColors,[0]);
 assert.deepEqual(reader.recovery(),review);
});

test('a replaced installation cannot receive queued edits or inherit compact records',async()=>{
 const {store,projects,instance}=await setup({current:fixture.progress,previous:empty});
 await store.load(empty);
 await store.migrate();
 await projects.remove(pattern.id,instance,()=>store.removeProgress());
 await projects.put(fixture);
 await assert.rejects(store.save(empty),{code:'projectDeleteChanged'});
 const pair=await projects.progressPair(pattern.id,(await projects.load()).instance);
 assert.deepEqual(pair,{head:undefined,current:undefined,previous:undefined});
});

test('an unreadable legacy fallback stays intact and does not strand healthy progress',async()=>{
 const {store,values,fresh}=await setup({current:fixture.progress,previous:'malformed'});
 const original=new Map(values);
 await store.load(empty);
 await store.migrate();
 const check=fresh();
 assert.deepEqual(await check.load(empty),fixture.progress);
 assert.throws(()=>check.recovery(),{code:'recoveryVerify'});
 await store.save(empty);
 const reopened=fresh();
 assert.deepEqual(await reopened.load(),empty);
 assert.deepEqual(reopened.recovery(),fixture.progress);
 assert.deepEqual(values,original);
});

test('inconsistent legacy recovery versions cannot block a healthy main or a confirmed repair',async()=>{
 for(const current of [fixture.progress,undefined]){
  const {store,values,fresh}=await setup({current,previous:{...fixture.progress,version:3}});
  const original=new Map(values);
  if(current){
   await store.load(empty);
   await store.migrate();
  }else{
   await assert.rejects(store.load(empty),{code:'missingProgress'});
   await store.save(fixture.progress,{replaceCorrupt:true});
  }
  const check=fresh();
  assert.deepEqual(await check.load(empty),fixture.progress);
  assert.throws(()=>check.recovery(),{code:'recoveryVerify'});
  assert.deepEqual(values,original);
 }
});

test('unread IDs follow the verified main only, without modifying recovery or older progress data',async()=>{
 const {store,fresh,read}=await setup({current:fixture.progress,previous:empty});
 await store.load(empty);
 await store.migrate();
 assert.deepEqual(store.unreadCookies,[]);
 const data=structuredClone(fixture.progress);
 data.achievements.discovered=true;
 data.achievements.unlocked=['stitches-1','percent-1'];
 const original=await read();
 await store.save(data,{unread:['stitches-1','stitches-1','locked','percent-1']});
 const latest=fresh();
 assert.deepEqual(await latest.load(empty),data);
 assert.deepEqual(latest.unreadCookies,['stitches-1','percent-1']);
 await store.save(data);
 assert.deepEqual(store.unreadCookies,latest.unreadCookies);
 await store.save(data,{unread:['percent-1']});
 assert.deepEqual(store.unreadCookies,['percent-1']);
 await store.save(data,{unread:[]});
 assert.deepEqual(store.unreadCookies,[]);
 assert.deepEqual((await read()).previous,original.previous);
 assert.deepEqual(store.recovery(),empty);
});
