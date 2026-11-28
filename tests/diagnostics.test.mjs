import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/diagnostics.mjs',import.meta.url),'utf8').replace(/^export /gm,'');

test('diagnostics survive reload, stay bounded and can be exported when local writes fail',async()=>{
 const values=new Map();
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key),get length(){return values.size;},key:index=>[...values.keys()][index]};
 let blob,link;
 function load(){
  const context=vm.createContext({localStorage:storage,Blob,URL:{createObjectURL(value){blob=value;return 'blob:test';}},location:{origin:'https://example.com'},document:{createElement(){return link={click(){}};}},setTimeout(){}});
  vm.runInContext(source,context);
  return context;
 }
 const first=load();
 vm.runInContext(`for(let n=0;n<180;n++)recordDiagnostic('event',{n});`,first);
 storage.setItem('stichzeit:project','private progress');
 storage.setItem('stichzeit:project:previous-valid','private recovery');
 const second=load();
 storage.setItem=()=>{throw new Error('quota');};
 vm.runInContext(`recordDiagnostic('start');downloadDiagnostics('Version test');`,second);
 const report=JSON.parse(await blob.text());
 assert.match(link.download,/^cookie-stitch-diagnostics-.*\.json$/);
 assert.equal(report.events.length,160);
 assert.equal(report.events[0].n,21);
 assert.equal(report.events.at(-1).event,'start');
 assert.equal(report.unpersistedEvents,1);
 assert.deepEqual(report.inventory,{current:1,previous:1});
 assert.doesNotMatch(JSON.stringify(report),/private progress|private recovery/);
 assert.equal(vm.runInContext(`releaseDiagnosticStorage()`,second),true);
 assert.equal(storage.getItem('cookie-stitch:diagnostics'),null);
 storage.setItem=()=>assert.fail('diagnostics must stay in memory after releasing quota');
 vm.runInContext(`recordDiagnostic('save-verified');downloadDiagnostics('Version test');`,second);
 const afterQuota=JSON.parse(await blob.text());
 assert.equal(afterQuota.events.at(-1).event,'save-verified');
 assert.equal(afterQuota.inventory.current,1);
});
