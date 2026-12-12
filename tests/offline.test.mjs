import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {PUBLIC_FILES} from '../package-tools.mjs';
const source=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
const version=source.match(/const CACHE='cookie-stitch-local-([^']+)'/)[1];
const previousVersion='0.5.0';
function worker(fetch){
 const shell={name:'offline-shell'},timers=[];
 const context=vm.createContext({self:{addEventListener(){}},fetch,AbortController,Response,caches:{open:async()=>({match:async()=>shell})},setTimeout(fn){timers.push(fn);return 1;},clearTimeout(){}});
 vm.runInContext(source,context);
 return {context,timers,shell};
}
test('the new worker activates only after its complete offline shell is cached',async()=>{
 const listeners=new Map(),calls=[];
 const context=vm.createContext({
  self:{addEventListener:(name,fn)=>listeners.set(name,fn),location:{href:'https://example.test/sw.js?v='+version},skipWaiting:()=>calls.push('activate')},
  URL,Request,
  caches:{open:async()=>({addAll:async requests=>{
   assert.ok(requests.every(request=>request.cache==='reload'));
   const expected=PUBLIC_FILES.filter(file=>file!=='_headers'&&!file.endsWith('.txt')&&file!=='sw.js')
    .map(file=>file.endsWith('.mjs')||file.endsWith('.css')?file+'?v='+version:file);
   const actual=Array.from(requests,r=>r.url.slice('https://example.test/'.length));
   assert.deepEqual(actual.sort(),['',...expected].sort());
   calls.push('cache');
  }})}
 });
 vm.runInContext(source,context);
 let install;
 listeners.get('install')({waitUntil(task){install=task;}});
 await install;
 assert.deepEqual(calls,['cache','activate']);
});
test('an already open tab can load an explicitly versioned module from its previous cache',async()=>{
 assert.notEqual(version,previousVersion);
 const listeners=new Map(),deleted=[],requests=[];
 const previousImport={name:'previous-module'};
 const context=vm.createContext({
  self:{addEventListener:(name,fn)=>listeners.set(name,fn),location:{origin:'https://example.test'},clients:{claim(){}}},
  URL,
  fetch(){assert.fail('A cached module should be served offline');},
  caches:{keys:async()=>['cookie-stitch-local-0.4.9','cookie-stitch-local-'+previousVersion,'cookie-stitch-local-'+version],
   delete:async key=>deleted.push(key),match:async(request,{cacheName})=>{requests.push([request.url,cacheName]);return previousImport;}}
 });
 vm.runInContext(source,context);
 let activation,response;
 listeners.get('activate')({waitUntil(task){activation=task;}});
 await activation;
 assert.deepEqual(deleted,['cookie-stitch-local-0.4.9']);
 const url='https://example.test/pdf-import.mjs?v='+previousVersion;
 listeners.get('fetch')({request:{url,method:'GET',mode:'cors'},respondWith(task){response=task;}});
 assert.equal(await response,previousImport);
 assert.deepEqual(requests,[[url,'cookie-stitch-local-'+previousVersion]]);
});
test('offline shell is returned for a disconnected or failing host',async()=>{
 for(const fetch of [async()=>{throw Error('offline');},async()=>({status:503})]){
  const {context,shell}=worker(fetch);assert.equal(await vm.runInContext('navigate({})',context),shell);
 }
});
test('a hanging network request is aborted and returns the offline shell',async()=>{
 const {context,timers,shell}=worker((_,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')))));
 const pending=vm.runInContext('navigate({})',context);timers[0]();assert.equal(await pending,shell);
});
test('healthy navigation response is retained',async()=>{
 const response={status:200}, {context}=worker(async()=>response);assert.equal(await vm.runInContext('navigate({})',context),response);
});

test('a worker that never becomes ready shows the offline fallback',async()=>{
 const source=readFileSync(new URL('../public/local-boot.mjs',import.meta.url),'utf8');
 const offlineSource=source.slice(source.indexOf('function withinTimeout')).replace('export async','async');
 const timer=[],status={};
 const context=vm.createContext({
  $:()=>status,t:key=>key,
  document:{querySelector:()=>({src:'https://example.test/app.mjs?v='+version})},URL,
  navigator:{serviceWorker:{register:async()=>{},ready:new Promise(()=>{})}},
  setTimeout(fn){timer.push(fn);return 1;},clearTimeout(){}
 });
 const pending=vm.runInContext(offlineSource+'\nprepareOffline();',context);
 timer[0]();
 await pending;
 assert.equal(status.textContent,'offlineFailed');
});

test('an earlier active app shell cannot report the new build as available offline',async()=>{
 const source=readFileSync(new URL('../public/local-boot.mjs',import.meta.url),'utf8');
 const offlineSource=source.slice(source.indexOf('function withinTimeout')).replace('export async','async');
 const status={},requests=[];
 const previous={scriptURL:'https://example.test/sw.js?v='+previousVersion,state:'activated',postMessage(){assert.fail('Previous worker received readiness check');}};
 const context=vm.createContext({
  $:()=>status,t:key=>key,
  document:{querySelector:()=>({src:'https://example.test/app.mjs?v='+version})},URL,
  navigator:{serviceWorker:{register:async url=>{requests.push(url);return {active:previous};},ready:Promise.resolve()}},
  setTimeout,clearTimeout
 });
 await vm.runInContext(offlineSource+'\nprepareOffline();',context);
 assert.deepEqual(requests,['https://example.test/sw.js?v='+version]);
 assert.equal(status.textContent,'offlineFailed');
});
