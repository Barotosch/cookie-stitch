import {AppError,parseJson} from './i18n.mjs?v=0.5.3';
import {fileAchievements} from './achievements.mjs?v=0.5.3';
import {Progress} from './progress.mjs?v=0.5.3';
import {safeSkeinSettings} from './skein-calculator.mjs?v=0.5.3';

export const MAX_FILE_BYTES=32_000_000;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const text=(value,max)=>typeof value==='string'&&value.length<=max;
// DMC identifiers include numbered threads, letter prefixes, and named whites.
const dmcCode=/^(?:[a-z]{0,2}[0-9]{1,6}|ecru|blanc|white)$/i;

function safeFlossUsage(value,palette){
 const settings=safeSkeinSettings(value);
 const decimetres=value?.decimetres;
 if(!settings||!Array.isArray(decimetres)||decimetres.length!==palette.length
  ||new Set(palette.map(colour=>colour.dmc.toUpperCase())).size!==palette.length)return undefined;
 for(const [index,length] of decimetres.entries()){
  if(!Number.isInteger(length)||length<0||length>1_000_000||Boolean(length)!==Boolean(palette[index].count))return undefined;
 }
 return {...settings,decimetres:[...decimetres]};
}

// Read IHDR before the browser allocates decoded image pixels.
export function validateImage(data,name){
 if(typeof data!=='string'||data.length>8_000_000||(data.length-22)%4!==0||!/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data))throw new AppError('invalidImages');
 let bytes;
 try{bytes=Uint8Array.from(atob(data.slice(22,66)),c=>c.charCodeAt(0));}catch{throw new AppError('invalidImages');}
 const view=new DataView(bytes.buffer);
 if(bytes.length<33||view.getUint32(8)!==13||view.getUint32(12)!==0x49484452)throw new AppError('invalidPng');
 const width=view.getUint32(16),height=view.getUint32(20);
 const expected=name==='symbols'?[720,336]:[512,900];
 if(width!==expected[0]||height!==expected[1])throw new AppError('imageSize');
 return data;
}

export function validateProject(pkg){
 if(!object(pkg)||pkg.app!=='cookie-stitch-project'||![1,2,3].includes(pkg.version))throw new AppError('invalidProjectFile');
 const p=pkg.pattern;
 if(!object(p)||!Number.isInteger(p.width)||!Number.isInteger(p.height)||p.width<1||p.height<1||p.width*p.height>1_000_000||!Array.isArray(p.cells)||p.cells.length!==p.width*p.height||!Array.isArray(p.palette)||p.palette.length<1||p.palette.length>105||!Array.isArray(p.pages)||p.pages.length>1000||!text(p.title,150)||typeof p.id!=='string'||!/^[-a-zA-Z0-9_]{1,120}$/.test(p.id)||typeof p.sourceHash!=='string'||! /^[a-f0-9]{64}$/.test(p.sourceHash))throw new AppError('invalidPattern');
 const counts=Array(p.palette.length).fill(0);
 for(const c of p.cells){if(c===null&&pkg.version>=2)continue;if(!Number.isInteger(c)||c<0||c>=counts.length)throw new AppError('invalidColor');counts[c]++;}
 if(!counts.some(Boolean))throw new AppError('invalidPattern');
 const palette=p.palette.map((c,i)=>{
  if(!object(c)||typeof c.dmc!=='string'||!dmcCode.test(c.dmc)||c.dmc.trim()!==c.dmc||typeof c.hex!=='string'||!/^#[a-fA-F0-9]{6}$/.test(c.hex)||c.hex.length!==7||c.count!==counts[i])throw new AppError('invalidColorCount');
  const color={dmc:c.dmc,hex:c.hex,count:c.count};
  if(c.symbol!==undefined){if(!text(c.symbol,32))throw new AppError('invalidSymbol');color.symbol=c.symbol;}
  if(c.expected!==undefined){if(!Number.isInteger(c.expected)||c.expected<0)throw new AppError('invalidCount');color.expected=c.expected;}
  if(c.rgb!==undefined){if(!Array.isArray(c.rgb)||c.rgb.length!==3||c.rgb.some(v=>!Number.isFinite(v)||v<0||v>1))throw new AppError('invalidColor');color.rgb=[...c.rgb];}
  return color;
 });
 const pages=p.pages.map(page=>{
  if(!object(page)||!['page','x','y','width','height'].every(k=>Number.isInteger(page[k]))||page.page<1||page.x<0||page.y<0||page.width<1||page.height<1||page.x+page.width>p.width||page.y+page.height>p.height)throw new AppError('invalidPage');
  return {page:page.page,x:page.x,y:page.y,width:page.width,height:page.height};
 });
 const pattern={id:p.id,sourceHash:p.sourceHash,title:p.title,width:p.width,height:p.height,palette,cells:[...p.cells],pages};
 if(pkg.version===3){
  if(!Array.isArray(p.backstitches)||!p.backstitches.length||p.backstitches.length>10_000)throw new AppError('invalidPattern');
  pattern.backstitches=p.backstitches.map(line=>{
   if(!object(line))throw new AppError('invalidPattern');
   const {x1,y1,x2,y2,color}=line;
   if(![x1,x2].every(x=>Number.isFinite(x)&&x>=0&&x<=p.width)
    ||![y1,y2].every(y=>Number.isFinite(y)&&y>=0&&y<=p.height)
    ||(x1===x2&&y1===y2)||!Number.isInteger(color)||color<0||color>=palette.length)throw new AppError('invalidPattern');
   return {x1,y1,x2,y2,color};
  });
 }else if(p.backstitches!==undefined)throw new AppError('invalidPattern');
 if(p.sourceName!==undefined){if(!text(p.sourceName,255))throw new AppError('invalidFilename');pattern.sourceName=p.sourceName;}
 const state=new Progress(pattern),view=state.restore(pkg.progress,{initial:true});
 const progress=state.backup(view,{includeBackstitch:pkg.progress.version>=5});
 if(typeof pkg.progress.savedAt==='string'&&pkg.progress.savedAt.length<=40)progress.savedAt=pkg.progress.savedAt;
 else delete progress.savedAt; // Normalizing an old file does not establish a new save date.
 const flossUsage=pattern.backstitches?undefined:safeFlossUsage(pkg.flossUsage,palette);
 return {app:'cookie-stitch-project',version:pkg.version,pattern,symbols:validateImage(pkg.symbols,'symbols'),overview:validateImage(pkg.overview,'overview'),progress,...(flossUsage?{flossUsage}:{})};
}

export function exportProject(pkg,progress){
 const normalized=validateProject({...pkg,progress});
 normalized.progress.achievements=fileAchievements(normalized.progress.achievements);
 const content=JSON.stringify(normalized);
 if(new Blob([content]).size>MAX_FILE_BYTES)throw new AppError('exportLimit');
 return content;
}

export async function readBackupFile(file){
 if(!file||file.size>MAX_FILE_BYTES)throw new AppError('restoreTooBig');
 let text;
 try{text=await file.text();}catch{throw new AppError('backupReadFailed');}
 return parseJson(text);
}

export function minimapRect(pattern,view,cw,ch,width,height){
 const x=Math.max(0,Math.min(width,(24-view.x)/view.size*width/pattern.width));
 const y=Math.max(0,Math.min(height,(24-view.y)/view.size*height/pattern.height));
 const right=Math.max(0,Math.min(width,(cw-view.x)/view.size*width/pattern.width));
 const bottom=Math.max(0,Math.min(height,(ch-view.y)/view.size*height/pattern.height));
 return {x,y,w:Math.max(0,right-x),h:Math.max(0,bottom-y)};
}

function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(object(value))return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
 return value;
}
export function sameTemplate(a,b){
 return a.symbols===b.symbols&&a.overview===b.overview&&JSON.stringify(canonical(a.pattern))===JSON.stringify(canonical(b.pattern));
}

// A fresh import of identical PDF bytes can have a different file name and PNG encoding.
export function sameBackupTemplate(installed,incoming,{images=true}={}){
 const {id,sourceHash}=installed.pattern;
 if(id!=='pdf-'+sourceHash)return images?sameTemplate(installed,incoming):JSON.stringify(canonical(installed.pattern))===JSON.stringify(canonical(incoming.pattern));
 const chart=({pattern:{id,sourceHash,width,height,cells,palette,pages,backstitches}})=>({id,sourceHash,width,height,cells,palette,pages,backstitches});
 return JSON.stringify(chart(installed))===JSON.stringify(chart(incoming));
}

function sameBytes(a,b){
 if(a===b)return true;
 if(!(a instanceof Uint8Array)||!(b instanceof Uint8Array)||a.length!==b.length)return false;
 for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
 return true;
}
export function samePair(a,b){
 return JSON.stringify(a.head)===JSON.stringify(b.head)&&sameBytes(a.current,b.current)&&sameBytes(a.previous,b.previous);
}

export class LocalProjects {
 constructor(idb=globalThis.indexedDB){this.idb=idb;}
 open(onCreated){return new Promise((resolve,reject)=>{
  // Older clients explicitly open v1. Reject a downgrade before they can
  // mistake the untouched localStorage copy for the current progress.
  const req=this.idb.open('cookie-stitch-local-projects',2);
  let created=false,blocked=false;
  req.onupgradeneeded=event=>{
   if(blocked){req.transaction.abort();return;}
   created=event.oldVersion===0;
   if(created){
    req.result.createObjectStore('templates',{keyPath:'id'});
    req.result.createObjectStore('settings');
   }
   // Confirm the installation on every write without cloning a large
   // template. Deletion tombstones have no pkg and leave this index.
   req.transaction.objectStore('templates').createIndex('installation',['id','instance','pkg.pattern.id']);
   req.result.createObjectStore('progress');
  };
  req.onsuccess=()=>{
   const db=req.result;
   if(blocked){db.close();return;}
   db.onversionchange=()=>db.close();
   if(created)onCreated?.();
   resolve(db);
  };
  req.onerror=()=>reject(new AppError('noProjectStorage'));
  req.onblocked=()=>{blocked=true;reject(new AppError('blockedProjectStorage'));};
 });}
 // All async encoding happens outside this transaction. The callback may
 // compare and replace a pair synchronously while the installation is pinned.
 async progressPair(id,instance,replace){
  const db=await this.open();
  try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction(['templates','settings','progress'],replace?'readwrite':'readonly',{durability:'strict'});
   const settings=tx.objectStore('settings'),progress=tx.objectStore('progress');
   const templates=tx.objectStore('templates');
   const indexed=replace&&typeof instance==='string';
   const template=indexed?templates.index('installation').getKey([id,instance,id]):templates.get(id);
   let failure,result;
   const abort=error=>{failure=error;tx.abort();};
   function read(callback){
    const head=settings.get('progress:'+id),current=progress.get(id),previous=progress.get(id+':previous');
    previous.onsuccess=()=>{
     try{callback({head:head.result,current:current.result,previous:previous.result});}
     catch(error){abort(error);}
    };
   }
   read(pair=>{
    const installed=template.result;
    // A confirmed backup can repair a broken package. Read-only inspection
    // still pins the library key and instance before that repair.
    if(indexed?installed!==id:!installed||installed.deleting||installed.instance!==instance||
       (replace&&installed.pkg?.pattern?.id!==id))
     throw new AppError('projectDeleteChanged');
    result=pair;
    if(!replace)return;
    const next=replace(pair);
    progress.put(next.current,id);
    if(next.previous!==undefined)progress.put(next.previous,id+':previous');
    settings.put(next.head,'progress:'+id);
    // Compare the actual structured clones before commit so even a failed
    // readback rolls back both records and the migration marker.
    read(stored=>{
     if(!samePair(stored,next))throw new AppError('saveVerify');
     result=stored;
    });
   });
   tx.oncomplete=()=>resolve(result);
   tx.onabort=()=>reject(failure??tx.error??new AppError('saveVerify'));
  });}finally{db.close();}
 }
 async load(report){
  let databaseCreated=false;
  const db=await this.open(()=>{databaseCreated=true;});
  try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction(['templates','settings'],'readonly');
   const templates=tx.objectStore('templates'),active=tx.objectStore('settings').get('active');
   let project=null,selection='active',result='empty';
   // Recover an unambiguous choice if the active setting no longer resolves.
   function findOnlyInstalledProject(){
    const request=templates.openCursor();
    request.onsuccess=()=>{
     const cursor=request.result;
     if(!cursor)return;
     if(!cursor.value.deleting){
      if(project){project=null;result='multiple';return;}
      project=cursor.value;
      result='only-installed';
     }
     cursor.continue();
    };
   }
   active.onsuccess=()=>{
    if(typeof active.result!=='string'||!active.result){selection=active.result===undefined?'missing':'invalid';findOnlyInstalledProject();return;}
    const request=templates.get(active.result);
    request.onsuccess=()=>{
     if(request.result&&!request.result.deleting){project=request.result;result='active';}
     else{selection=request.result?'deleting':'template-missing';findOnlyInstalledProject();}
    };
   };
   tx.oncomplete=()=>resolve({project,selection,result});
   tx.onabort=()=>reject(new AppError('projectLoadFailed'));
  }).then(({project,selection,result})=>{report?.({selection,result,databaseCreated});return project;});}finally{db.close();}
 }
 async get(id){
  const db=await this.open();
  try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction('templates','readonly');
   const request=tx.objectStore('templates').get(id);
   tx.oncomplete=()=>resolve(request.result);
   tx.onabort=()=>reject(new AppError('projectLoadFailed'));
  });}finally{db.close();}
 }
 async isInstalled(id,instance){
  const record=await this.get(id);
  return Boolean(record&&!record.deleting&&record.instance===instance);
 }
 async list(mapRecord=record=>record){
  const db=await this.open();
  try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction('templates','readonly'),records=[];
   const request=tx.objectStore('templates').openCursor();
   request.onsuccess=()=>{const cursor=request.result;if(!cursor)return;try{records.push(mapRecord(cursor.value));cursor.continue();}catch{tx.abort();}};
   tx.oncomplete=()=>resolve(records);
   tx.onabort=()=>reject(new AppError('projectListFailed'));
  });}finally{db.close();}
 }
 async activate(id){
  const db=await this.open();
  try{await new Promise((resolve,reject)=>{
   const tx=db.transaction(['templates','settings'],'readwrite'),request=tx.objectStore('templates').get(id);let failure=new AppError('projectActivateFailed');
   request.onsuccess=()=>{try{if(!request.result||request.result.deleting||request.result.pkg.pattern.id!==id)throw new AppError('projectMissing');validateProject(request.result.pkg);tx.objectStore('settings').put(id,'active');}catch(error){failure=error;tx.abort();}};
   tx.oncomplete=resolve;tx.onabort=()=>reject(failure);
  });}finally{db.close();}
 }
 // Enrich an existing PDF template without replacing its initial or saved progress.
 async addFlossUsage(incoming,instance){
  incoming=validateProject(incoming);
  if(!incoming.flossUsage)throw new AppError('pdfAlreadyOpen');
  const db=await this.open();
  try{await new Promise((resolve,reject)=>{
   const tx=db.transaction('templates','readwrite'),store=tx.objectStore('templates');
   const request=store.get(incoming.pattern.id);
   let failure=new AppError('projectPutFailed');
   request.onsuccess=()=>{try{
    const record=request.result;
    if(!record||record.deleting||record.instance!==instance)throw new AppError('projectDeleteChanged');
    const installed=validateProject(record.pkg);
    if(!sameBackupTemplate(installed,incoming,{images:false}))throw new AppError('projectMismatch');
    if(installed.flossUsage)throw new AppError('pdfAlreadyOpen');
    store.put({...record,pkg:{...record.pkg,flossUsage:incoming.flossUsage}});
   }catch(error){failure=error;tx.abort();}};
   tx.oncomplete=resolve;
   tx.onabort=()=>reject(failure);
  });}finally{db.close();}
 }
 // Mark the record first so deletion can be retried if progress cleanup is interrupted.
 // Callers hold the same per-project lock used by the stitching workspace.
 async remove(id,instance,clearProgress){
  const db=await this.open();
  try{
   await new Promise((resolve,reject)=>{
    const tx=db.transaction(['templates','settings'],'readwrite');
    const templates=tx.objectStore('templates'),settings=tx.objectStore('settings');
    const record=templates.get(id),active=settings.get('active');
    let failure=new AppError('projectDeleteFailed');
    record.onsuccess=()=>{
     if(!record.result||record.result.instance!==instance){
      failure=new AppError('projectDeleteChanged');tx.abort();return;
     }
     const title=record.result.title??record.result.pkg?.pattern?.title;
     templates.put({id,title,instance,deleting:true});
    };
    active.onsuccess=()=>{if(active.result===id)settings.delete('active');};
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(failure);
   });
   await new Promise((resolve,reject)=>{
    const tx=db.transaction(['templates','settings','progress'],'readwrite');
    const templates=tx.objectStore('templates'),record=templates.get(id);
    let failure=new AppError('projectDeleteFailed');
    record.onsuccess=()=>{
     if(!record.result?.deleting||record.result.instance!==instance){
      failure=new AppError('projectDeleteChanged');tx.abort();return;
     }
     try{
      clearProgress();
      tx.objectStore('progress').delete(id);
      tx.objectStore('progress').delete(id+':previous');
      tx.objectStore('settings').delete('progress:'+id);
      templates.delete(id);
     }catch(error){failure=error;tx.abort();}
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(failure);
   });
  }finally{db.close();}
 }
 async put(pkg,{newOnly=false,duplicateError='projectMismatch',repairInstance,activate=true}={}){
  pkg=validateProject(pkg);
  const db=await this.open();
  try{await new Promise((resolve,reject)=>{
   const tx=db.transaction(['templates','settings'],'readwrite'),store=tx.objectStore('templates'),old=store.get(pkg.pattern.id);let failure=new AppError('projectPutFailed');
   old.onsuccess=()=>{try{
    if(old.result?.deleting)throw new AppError('projectDeletePending');
    if(newOnly&&old.result)throw new AppError(duplicateError);
    if(repairInstance!==undefined&&(!old.result||(old.result.instance??null)!==repairInstance))throw new AppError('projectDeleteChanged');
    if(old.result&&repairInstance===undefined&&!sameTemplate(validateProject(old.result.pkg),pkg))throw new AppError('projectMismatch');
    const instance=old.result&&repairInstance===undefined?old.result.instance:crypto.randomUUID();
    if(repairInstance!==undefined){
     const settings=tx.objectStore('settings'),key='progress:'+pkg.pattern.id,head=settings.get(key);
     head.onsuccess=()=>{
      if(head.result===undefined)return;
      if(head.result?.instance!==old.result.instance){failure=new AppError('projectDeleteChanged');tx.abort();return;}
      settings.put({...head.result,instance},key);
     };
    }
    store.put({id:pkg.pattern.id,pkg,instance});
    if(activate)tx.objectStore('settings').put(pkg.pattern.id,'active');
   }catch(error){failure=error;tx.abort();}};
   tx.oncomplete=resolve;tx.onabort=()=>reject(failure);
  });}finally{db.close();}
 }
}
