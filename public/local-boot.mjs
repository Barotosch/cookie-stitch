import {LocalProjects,validateProject,sameBackupTemplate,readBackupFile,MAX_FILE_BYTES} from './local-project.mjs?v=0.5.4';
import {Progress} from './progress.mjs?v=0.5.4';
import {availableRules} from './achievements.mjs?v=0.5.4';
import {ProjectStore,StorageConflict} from './project-store.mjs?v=0.5.4';

import {AppError,errorText,fmt,language,t} from './i18n.mjs?v=0.5.4';
import {recordDiagnostic,diagnosticError} from './diagnostics.mjs?v=0.5.4';

const projects=new LocalProjects();
const $=id=>document.getElementById(id);
let beforeLeave,deleteFromWorkspace,restoreInWorkspace;
let deleteTarget;
let busy=false;
let listGeneration=0;

export async function loadLocalProject(){
 try{
  const record=await projects.load(status=>recordDiagnostic('template-lookup',status));
  return record?{pkg:validateProject(record.pkg),instance:record.instance}:null;
 }catch(error){recordDiagnostic('template-load-failed',{error:diagnosticError(error)});throw error;}
}
export const isProjectInstalled=(id,instance)=>projects.isInstalled(id,instance);
function image(data){
 return new Promise((resolve,reject)=>{
  const img=new Image();
  img.onload=()=>resolve(img);
  img.onerror=()=>reject(new AppError('damagedImage'));
  img.src=data;
 });
}
async function confirmBackup(pkg,savedAt,repair){
 const dialog=$('backupImportDialog'),{pattern,progress}=pkg;
 const validDate=typeof savedAt==='string'&&Number.isFinite(Date.parse(savedAt));
 $('backupImportSummary').textContent=t('replaceBackupSummary',{
  title:pattern.title, date:validDate?new Date(savedAt).toLocaleString(language):t('unknownDate'),
  done:fmt(progress.done.length),parked:fmt(progress.parked.length)
 });
 if(pattern.backstitches)$('backupImportSummary').textContent+=' '+(progress.version===5?
  t('backstitchBackupCount',{done:fmt(progress.backstitchDone.length)}):t(repair?'legacyBackstitchRepair':'legacyBackstitchRestore'));
 dialog.returnValue='';
 dialog.showModal();
 await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
 return dialog.returnValue==='restore';
}
export async function importProjectFile(file,prepareSwitch,workspace){
 const incoming=await readBackupFile(file);
 if(incoming?.app==='stichzeit')throw new AppError('progressBackupNeedsProject');
 const pkg=validateProject(incoming);
 await Promise.all([image(pkg.symbols),image(pkg.overview)]);
 const {pattern}=pkg;
 const installed=await projects.get(pattern.id);
 if(installed?.deleting)throw new AppError('projectDeletePending');
 let existing;
 if(installed){
  const oldHash=installed.pkg?.pattern?.sourceHash;
  if(typeof oldHash==='string'&&/^[a-f0-9]{64}$/.test(oldHash)&&oldHash!==pattern.sourceHash)throw new AppError('projectMismatch');
  try{existing=validateProject(installed.pkg);}catch{/* A complete backup can repair the library record. */}
 }
 if(existing){
  if(!sameBackupTemplate(existing,pkg,{images:false}))throw new AppError('projectMismatch');
  if(existing.symbols!==pkg.symbols||existing.overview!==pkg.overview){
   try{await Promise.all([image(existing.symbols),image(existing.overview)]);}
   catch{existing=null;}
  }
  if(existing&&!sameBackupTemplate(existing,pkg))throw new AppError('projectMismatch');
 }
 if(workspace?.id===pattern.id){
  if(!await confirmBackup(pkg,incoming.progress.savedAt,workspace.repair))return;
  if(!existing||installed.instance!==workspace.instance)throw new AppError('projectDeleteChanged');
  await workspace.apply(pkg.progress);
  $('projectsDialog').close();
  return;
 }
 const store=new ProjectStore(localStorage,pattern,{projects,instance:installed?.instance});
 try{
  if(!await store.acquireWriteLock())throw new AppError('lockedElsewhere');
  store.checkLegacy();
  const replace=Boolean(installed||store.legacy!==null||store.legacyPrevious!==null);
  if(!replace){
   await prepareSwitch?.();
   await projects.put(pkg,{newOnly:true});
  }else{
   // Keep the lock across review. A changed installation or revision must
   // invalidate the confirmation instead of replacing another window's work.
   if(installed){
    try{await store.load(existing?.progress);}
    catch(error){if(!store.damaged)throw error;}
   }
   if(!await confirmBackup(pkg,incoming.progress.savedAt,store.damaged||!existing))return;
   await prepareSwitch?.();
   if(installed&&!await store.unchanged())throw new StorageConflict();
   if(!existing){
    store.checkLegacy();
    await projects.put(pkg,{newOnly:!installed,repairInstance:installed&&(installed.instance??null),activate:false});
    store.instance=(await projects.get(pattern.id)).instance;
    try{await store.load();}
    catch(error){if(!store.damaged)throw error;}
   }
   const progress=new Progress(pattern);
   const previous=store.current??(!store.damaged&&existing?.progress);
   const previousView=previous?progress.restore(previous,{initial:true}):null;
   const view=progress.restore(pkg.progress,{initial:true});
   if(!view.skein&&previousView?.skein)view.skein=previousView.skein;
   try{await store.save({...progress.backup(view),localProject:true},{replaceCorrupt:store.damaged});}
   catch(error){if(!existing)throw new AppError('backupTemplateRecovered');throw error;}
   try{await projects.activate(pattern.id);}
   catch{throw new AppError('backupSavedSelectProject');}
  }
 }finally{store.releaseWriteLock();}
 recordDiagnostic('project-imported');
 location.reload();
}
async function importPdfFile(file){
 if(file.size>MAX_FILE_BYTES)throw new AppError('fileLimit');
 const status=$('projectListStatus'),previous=status.textContent;
 status.textContent=t('readingPdf');
 try{
  const {readChartPdf}=await import('./pdf-import.mjs?v=0.5.4');
  const pkg=await readChartPdf(file);
  const installed=await projects.get(pkg.pattern.id);
  if(installed){
   if(!pkg.flossUsage)throw new AppError('pdfAlreadyOpen');
   await beforeLeave?.();
   await projects.addFlossUsage(pkg,installed.instance);
   location.reload();
   return;
  }
  const store=new ProjectStore(localStorage,pkg.pattern,{projects});
  try{
   if(!await store.acquireWriteLock())throw new AppError('lockedElsewhere');
   store.checkLegacy();
   if(store.legacy!==null||store.legacyPrevious!==null)throw new AppError('pdfAlreadyOpen');
   await beforeLeave?.();
   await projects.put(pkg,{newOnly:true,duplicateError:'pdfAlreadyOpen'});
  }finally{store.releaseWriteLock();}
  location.reload();
 }finally{status.textContent=previous;}
}
function setBusy(value){
 busy=value;
 for(const button of $('projectsDialog').querySelectorAll('button')){
  if(value)button.dataset.previouslyDisabled=String(button.disabled);
  button.disabled=value||button.dataset.previouslyDisabled==='true';
 }
 $('chooseProject').disabled=value;
}
async function changeProject(action){
 if(busy)return;
 const inList=$('projectsDialog').open;
 const error=$(inList?'projectListError':'localError');
 error.textContent='';
 setBusy(true);
 try{await action();}
 catch(err){recordDiagnostic('project-change-failed',{error:diagnosticError(err)});error.textContent=errorText(err);}
 finally{setBusy(false);}
}
async function progressSummary(pkg,instance){
 try{
  const store=new ProjectStore(localStorage,pkg.pattern,{projects,instance});
  const backup=await store.load(pkg.progress);
  const state=new Progress(pkg.pattern);
  state.restore(backup,{initial:true});
  let stitches=t(pkg.pattern.backstitches?'crossProgressCount':'progressCount',{done:fmt(backup.done.length),total:fmt(state.totalStitches)});
  if(state.segments.length)stitches+=' · '+t('backstitchProgress',{done:fmt(backup.backstitchDone?.length??0),total:fmt(state.segments.length)});
  const {discovered,unlocked}=state.achievements;
  const achievements=discovered?availableRules(pkg.pattern).filter(rule=>unlocked.includes(rule.id)).length:null;
  return {stitches,achievements};
 }catch{return {stitches:t('checkProgress'),achievements:null};}
}
async function projectListRecord(record){
 if(record.deleting){
  const title=typeof record.title==='string'?record.title:t('damagedProject');
  return {id:record.id,instance:record.instance,invalid:true,deleting:true,pkg:{pattern:{title}},summary:{stitches:t('projectDeletePending'),achievements:null}};
 }
 try{
  const pkg=validateProject(record.pkg);
  const {title,width,height}=pkg.pattern;
  return {id:record.id,instance:record.instance,pkg:{pattern:{title,width,height},overview:pkg.overview},summary:await progressSummary(pkg,record.instance)};
 }catch{
  const title=typeof record?.pkg?.pattern?.title==='string'?record.pkg.pattern.title:t('damagedProject');
  return {id:record?.id,instance:record?.instance,invalid:true,pkg:{pattern:{title}},summary:{stitches:t('damagedLibraryPattern'),achievements:null}};
 }
}
function projectRow(record,activeId){
 const {id,pkg}=record;
 const current=id===activeId;
 const li=document.createElement('li');
 const button=document.createElement('button');
 button.type='button';
 button.className='project-card';
 if(current)button.setAttribute('aria-current','true');
 const preview=document.createElement('img');
 preview.alt='';
 const {width,height}=pkg.pattern;
 if(Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0){
  const scale=45/Math.max(width,height);
  preview.style.width=Math.max(4,width*scale)+'px';
  preview.style.height=Math.max(4,height*scale)+'px';
 }
 if(pkg.overview?.startsWith('data:image/png;base64,'))preview.src=pkg.overview;
 const text=document.createElement('span');
 const title=document.createElement('strong');
 title.textContent=pkg.pattern.title;
 const summary=document.createElement('small');
 const {stitches,achievements}=record.summary;
 summary.textContent=stitches;
 text.append(title,summary);
 if(achievements!==null){
  const count=document.createElement('small');
  count.className='project-card-achievements';
  const icon=document.createElement('span');
  icon.setAttribute('aria-hidden','true');
  icon.textContent='🍪 ';
  const value=document.createElement('span');
  value.setAttribute('aria-hidden','true');
  value.textContent=fmt(achievements);
  const accessibleLabel=document.createElement('span');
  accessibleLabel.className='project-card-visually-hidden';
  accessibleLabel.textContent=t(achievements===1?'achievementOne':'achievementMany',{count:value.textContent});
  count.append(icon,value,accessibleLabel);
  text.append(count);
 }
 const action=document.createElement('span');
 action.className='project-card-action';
 action.textContent=current?t('currentProject'):t('openProject');
 button.append(preview,text,action);
 button.disabled=Boolean(record.invalid);
 button.onclick=()=>{
  if(current){$('projectsDialog').close();return;}
  changeProject(async()=>{
   await beforeLeave?.();
   await projects.activate(id);
   location.reload();
  });
 };
 const remove=document.createElement('button');
 remove.type='button';
 remove.className='project-delete';
 remove.textContent=t(record.deleting?'retryDelete':'deleteProject');
 remove.setAttribute('aria-label',t('deleteProjectNamed',{title:pkg.pattern.title}));
 remove.onclick=()=>{
  if(busy||$('deleteProjectDialog').open)return;
  deleteTarget={id,instance:record.instance,row:li,current};
  $('deleteProjectMessage').textContent=t('deleteProjectMessage',{title:pkg.pattern.title});
  $('deleteProjectError').textContent='';
  $('deleteProjectDialog').showModal();
 };
 li.className='project-row';
 li.append(button,remove);
 return li;
}
export async function openProjectList({activeId,beforeLeave:prepareSwitch,deleteCurrent,restoreCurrent}={}){
 const dialog=$('projectsDialog');
 if(dialog.open||busy)return;
 beforeLeave=prepareSwitch;
 deleteFromWorkspace=deleteCurrent;
 restoreInWorkspace=restoreCurrent;
 const generation=++listGeneration;
 $('projectList').replaceChildren();
 $('projectListError').textContent='';
 $('projectListStatus').textContent=t('loadingProjects');
 dialog.showModal();
 try{
  const records=await Promise.all(await projects.list(projectListRecord));
  recordDiagnostic('project-list',{count:records.length,unavailable:records.filter(record=>record.invalid).length});
  if(!dialog.open||generation!==listGeneration)return;
  records.sort((a,b)=>Number(b.id===activeId)-Number(a.id===activeId)||a.pkg.pattern.title.localeCompare(b.pkg.pattern.title,language));
  $('projectList').replaceChildren(...records.map(record=>projectRow(record,activeId)));
  $('projectListStatus').textContent=records.length?'':t('emptyLibrary');
 }catch(err){
  recordDiagnostic('project-list-failed',{error:diagnosticError(err)});
  if(dialog.open&&generation===listGeneration){
   $('projectListStatus').textContent='';
   $('projectListError').textContent=errorText(err);
  }
 }
}
async function removeProject(id,instance){
 if(typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,120}$/.test(id))throw new AppError('projectDeleteFailed');
 const remove=store=>projects.remove(id,instance,()=>store.removeProgress());
 if(deleteFromWorkspace?.id===id)return deleteFromWorkspace.run(remove);
 const store=new ProjectStore(localStorage,{id},{projects});
 try{
  if(!await store.acquireWriteLock())throw new AppError('projectDeleteLocked');
  await remove(store);
 }finally{store.releaseWriteLock();}
}

const deleteDialog=$('deleteProjectDialog');
const confirmDelete=$('confirmDeleteProject');
const cancelDelete=$('cancelDeleteProject');
cancelDelete.onclick=()=>deleteDialog.close();
deleteDialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
deleteDialog.addEventListener('close',()=>{if(!deleteDialog.open)deleteTarget=null;});
confirmDelete.onclick=async()=>{
 if(busy||!deleteTarget||!deleteDialog.open)return;
 const {id,instance,row,current}=deleteTarget;
 setBusy(true);
 confirmDelete.disabled=cancelDelete.disabled=true;
 $('deleteProjectError').textContent='';
 try{
  await removeProject(id,instance);
  recordDiagnostic('project-deleted',{current});
  if(current){location.reload();return;}
  deleteDialog.close();
  row.remove();
  $('projectListStatus').textContent=$('projectList').childElementCount?t('projectDeleted'):t('emptyLibrary');
 }catch(error){
  recordDiagnostic('project-delete-failed',{error:diagnosticError(error)});
  $('deleteProjectError').textContent=errorText(error,'projectDeleteFailed');
 }finally{
  setBusy(false);
  confirmDelete.disabled=cancelDelete.disabled=false;
  if(!deleteDialog.open)$('addProjectFile').focus();
 }
};

$('projectsDialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
$('addProjectFile').onclick=()=>$('localFile').click();
$('localFile').onchange=event=>{
 const file=event.target.files[0];
 event.target.value='';
 if(!file)return;
 const prepareSwitch=$('projectsDialog').open?beforeLeave:undefined;
 changeProject(()=>importProjectFile(file,prepareSwitch,restoreInWorkspace));
};
$('importPdf').onclick=()=>$('pdfFile').click();
$('pdfFile').onchange=event=>{
 const file=event.target.files[0];
 event.target.value='';
 if(file)changeProject(()=>importPdfFile(file));
};
$('chooseProject').onclick=()=>openProjectList();
function withinTimeout(task,milliseconds=10000){
 let timer;
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Timeout')),milliseconds);});
 return Promise.race([task,timeout]).finally(()=>clearTimeout(timer));
}

export async function prepareOffline(){
 const status=$('offlineStatus');
 if(!('serviceWorker' in navigator)){status.textContent=t('offlineUnsupported');return;}
 try{
  const worker=navigator.serviceWorker;
  const entry=new URL(document.querySelector('script[type="module"][src]').src);
  const version=entry.searchParams.get('v');
  const workerUrl=new URL('./sw.js',entry);
  workerUrl.search=entry.search;
  const active=await withinTimeout(worker.register(workerUrl.href).then(async registration=>{
   await worker.ready;
   const next=registration.installing??registration.waiting??registration.active;
   if(!next||next.scriptURL!==workerUrl.href)throw new Error('Wrong offline version');
   if(next.state==='activated')return next;
   return new Promise((resolve,reject)=>{
    function changed(){
     if(next.state!=='activated'&&next.state!=='redundant')return;
     next.removeEventListener('statechange',changed);
     if(next.state==='activated')resolve(next);
     else reject(new Error('Offline update failed'));
    }
    next.addEventListener('statechange',changed);
    changed();
   });
  }));
  const channel=new MessageChannel();
  try{
   const cached=new Promise((resolve,reject)=>{
    channel.port1.onmessage=event=>event.data?.ready&&event.data.version===version?resolve():reject(new Error('Offline cache incomplete'));
    active.postMessage({type:'CHECK_OFFLINE'},[channel.port2]);
   });
   await withinTimeout(cached);
  }finally{
   channel.port1.close();
   channel.port2.close();
  }
  status.textContent=t('offlineReady');
 }catch{status.textContent=t('offlineFailed');}
 if(navigator.storage?.persist){
  try{recordDiagnostic('storage-persistence',{granted:await navigator.storage.persist()});}
  catch(error){recordDiagnostic('storage-persistence-failed',{error:diagnosticError(error)});}
 }
}
