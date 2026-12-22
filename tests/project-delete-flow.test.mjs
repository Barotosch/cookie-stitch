import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {IDBFactory} from 'fake-indexeddb';
import {fixture} from './fixture.mjs';
import {LocalProjects,validateProject,MAX_FILE_BYTES} from '../public/local-project.mjs';
import {ProjectStore} from '../public/project-store.mjs';
import {Progress} from '../public/progress.mjs';
import {availableRules} from '../public/achievements.mjs';
import * as i18n from '../public/i18n.mjs';
import {diagnosticError} from '../public/diagnostics.mjs';

const source=readFileSync(new URL('../public/local-boot.mjs',import.meta.url),'utf8')
 .replace(/^(?:import |export \{).*;\n/gm,'').replace(/^export /gm,'');

async function setup({locked=false,active=true}={}){
 const projects=new LocalProjects(new IDBFactory());
 await projects.put(fixture);
 const values=new Map();
 const storage={
  getItem:key=>values.get(key)??null,
  setItem:(key,value)=>values.set(key,value),
  removeItem:key=>values.delete(key),
 };
 const store=new ProjectStore(storage,fixture.pattern);
 storage.setItem(store.key,JSON.stringify(fixture.progress));
 const nodes=new Map();
 function element(tag){
  return {
   tag,events:{},children:[],style:{},dataset:{},open:false,disabled:false,
   setAttribute(){},focus(){},addEventListener(name,handler){this.events[name]=handler;},
   showModal(){this.open=true;},
   close(){this.open=false;this.events.close?.();},
   append(...children){for(const child of children)child.parent=this;this.children.push(...children);},
   replaceChildren(...children){this.children=[];this.append(...children);},
   remove(){this.parent.children=this.parent.children.filter(child=>child!==this);},
   querySelectorAll(name){return this.children.flatMap(node=>[...(node.tag===name?[node]:[]),...node.querySelectorAll(name)]);},
   get childElementCount(){return this.children.length;},
  };
 }
 const get=id=>{if(!nodes.has(id))nodes.set(id,element('div'));return nodes.get(id);};
 get('projectsDialog').append(get('projectList'));
 let reloads=0;
 const context=vm.createContext({
  ...i18n,diagnosticError,recordDiagnostic(){},progressInventory(){return {};},LocalProjects:class{constructor(){return projects;}},Progress,ProjectStore,validateProject,availableRules,MAX_FILE_BYTES,
  localStorage:storage,location:{reload(){reloads++;}},
  navigator:{locks:{request:async(_name,_options,callback)=>callback(locked?null:{})}},
  document:{getElementById:get,createElement:element},
 });
 // The imported ProjectStore resolves navigator in its own realm; inject the simulated lock.
 context.ProjectStore=class extends ProjectStore{
  async acquireWriteLock(){return super.acquireWriteLock(context.navigator.locks);}
 };
 vm.runInContext(source,context);
 await context.openProjectList(active?{activeId:fixture.pattern.id}:{});
 return {get,projects,store,reloads:()=>reloads};
}

test('confirmation names the project; cancelling leaves progress and confirmation deletes it',async()=>{
 const {get,projects,store,reloads}=await setup();
 const remove=get('projectList').children[0].children[1];
 remove.onclick();
 assert.equal(get('deleteProjectDialog').open,true);
 assert.match(get('deleteProjectMessage').textContent,/Synthetic template/);
 get('cancelDeleteProject').onclick();
 await get('confirmDeleteProject').onclick();
 assert.equal((await projects.load()).id,fixture.pattern.id);
 assert.ok(store.storage.getItem(store.key));
 remove.onclick();
 await get('confirmDeleteProject').onclick();
 assert.equal(await projects.load(),null);
 assert.equal(store.storage.getItem(store.key),null);
 assert.equal(reloads(),1);
});

test('confirmation refuses deletion while another window holds the project lock',async()=>{
 const {get,projects,store,reloads}=await setup({locked:true,active:false});
 get('projectList').children[0].children[1].onclick();
 await get('confirmDeleteProject').onclick();
 assert.match(get('deleteProjectError').textContent,/other window/);
 assert.equal((await projects.load()).id,fixture.pattern.id);
 assert.ok(store.storage.getItem(store.key));
 assert.equal(reloads(),0);
});
