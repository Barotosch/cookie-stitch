const key='cookie-stitch:diagnostics';
const limit=160;
const session=globalThis.crypto?.randomUUID?.();
let pending=[];
let memoryOnly=false;

function storedEvents(storage){
 const events=JSON.parse(storage.getItem(key)??'[]');
 return Array.isArray(events)?events.slice(-limit):[];
}

export function recordDiagnostic(event,details={}){
 pending=[...pending,{at:new Date().toISOString(),session,event,...details}].slice(-limit);
 if(memoryOnly)return;
 try{
  const storage=globalThis.localStorage;
  let previous=[];
  try{previous=storedEvents(storage);}catch(error){if(!(error instanceof SyntaxError))throw error;}
  const events=[...previous,...pending].slice(-limit);
  storage.setItem(key,JSON.stringify(events));
  pending=[];
 }catch{} // Diagnostics must not interfere with saving a project.
}

export const diagnosticError=error=>typeof error?.code==='string'?error.code:error?.name??'Error';

// Give verified project writes priority if both stores compete for quota.
export function releaseDiagnosticStorage(){
 try{
  const storage=globalThis.localStorage;
  if(storage.getItem(key)===null)return false;
  let previous=[];
  try{previous=storedEvents(storage);}catch{}
  storage.removeItem(key);
  pending=[...previous,...pending].slice(-limit);
  memoryOnly=true;
  return true;
 }catch{return false;}
}

export function progressInventory(){
 const inventory={current:0,previous:0};
 try{
  const storage=globalThis.localStorage;
  for(let i=0;i<storage.length;i++){
   const name=storage.key(i);
   if(/^stichzeit:[\w-]+$/.test(name))inventory.current++;
   if(/^stichzeit:[\w-]+:previous-valid$/.test(name))inventory.previous++;
  }
  return inventory;
 }catch(error){return {error:diagnosticError(error)};}
}

export function fileTimestamp(now=new Date()){
 const local=new Date(now.getTime()-now.getTimezoneOffset()*60000);
 return local.toISOString().slice(0,-1).replace(/[:.]/g,'-');
}

export function downloadDiagnostics(version){
 let events=[],readError;
 try{events=storedEvents(globalThis.localStorage);}catch(error){readError=diagnosticError(error);}
 const report={version,exportedAt:new Date().toISOString(),origin:location.origin,inventory:progressInventory(),readError,unpersistedEvents:pending.length,events:[...events,...pending].slice(-limit)};
 const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
 const link=document.createElement('a');
 link.href=url;
 link.download=`cookie-stitch-diagnostics-${fileTimestamp()}.json`;
 try{link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),2000);}
}
