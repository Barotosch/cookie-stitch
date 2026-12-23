import {AppError} from './i18n.mjs?v=0.5.4';
import {Progress} from './progress.mjs?v=0.5.4';
import {LocalProjects,samePair} from './local-project.mjs?v=0.5.4';
import {packProgress,unpackProgress,checkLegacyFields} from './compact-progress.mjs?v=0.5.4';

export class StorageConflict extends AppError {
 constructor(){super('storageConflict');}
}

function different(a,b){
 for(let i=0;i<a.length;i++)if(a[i]!==b[i])return true;
 return a.length!==b.length;
}

// Compare the decoded values in address order, including outlines and strands.
// List order in a JSON backup has no bearing on the location of a stitch.
async function convert(pattern,data){
 const bytes=await packProgress(pattern,data);
 const copy=await unpackProgress(pattern,bytes);
 const validator=new Progress(pattern);
 const {next,incoming,view}=validator.decode(data);
 const check=validator.decode(copy);
 if(different(next,check.next)||data.version!==copy.version||
    data.savedAt!==copy.savedAt||data.localProject!==copy.localProject||
    JSON.stringify([incoming,view])!==JSON.stringify([check.incoming,check.view]))
  throw new AppError('saveVerify');
 return bytes;
}

export class ProjectStore {
 constructor(storage,pattern,{projects=new LocalProjects(),instance}={}){
  this.storage=storage;this.pattern=pattern;this.key=`stichzeit:${pattern.id}`;
  this.recoveryKey=this.key+':previous-valid';
  this.projects=projects;this.instance=instance;
  this.lockHeld=false;
  this.legacy=storage.getItem(this.key);
  this.legacyPrevious=storage.getItem(this.recoveryKey);
 }
 checkLegacy(){
  if(this.storage.getItem(this.key)!==this.legacy||this.storage.getItem(this.recoveryKey)!==this.legacyPrevious)
   throw new StorageConflict();
 }
 async unchanged(){
  const pair=await this.projects.progressPair(this.pattern.id,this.instance);
  this.checkLegacy();
  return samePair(this.pair,pair);
 }
 // Read-only on welcome, in the project picker and in secondary windows.
 async load(initial){
  const pair=await this.projects.progressPair(this.pattern.id,this.instance);
  this.checkLegacy();
  const {head,current,previous}=pair;
  if(head===undefined){
   if(current!==undefined||previous!==undefined)throw new StorageConflict();
  }else if(!head||head.instance!==this.instance||typeof head.revision!=='string'){
   throw new StorageConflict();
  }
  this.pair=pair;
  this.current=this.previous=null;
  this.previousError=this.damaged=false;
  try{
   if(head){
    if(previous!==undefined)this.previous=await unpackProgress(this.pattern,previous);
    else if(head.hasPrevious)throw new AppError('recoveryVerify');
   }else if(this.legacyPrevious!==null){
    this.previous=JSON.parse(this.legacyPrevious);
    new Progress(this.pattern).decode(this.previous);
    checkLegacyFields(this.previous);
   }
  }catch{this.previous=null;this.previousError=true;}
  try{
   if(head){
    if(current===undefined)throw new AppError('missingProgress');
    this.current=await unpackProgress(this.pattern,current);
   }else if(this.legacy!==null){
    this.current=JSON.parse(this.legacy);
    new Progress(this.pattern).decode(this.current);
   }else if(this.legacyPrevious!==null)throw new AppError('missingProgress');
   return this.current??initial;
  }catch(error){this.current=null;this.damaged=true;throw error;}
 }
 recovery(){
  if(this.previousError)throw new AppError('recoveryVerify');
  return this.previous;
 }
 // Read state belongs to this installation. Keep it in the same transaction
 // as progress, outside the compact records and portable project backups.
 get unreadCookies(){
  const unread=this.pair?.head?.unread;
  if(!Array.isArray(unread)||!this.current?.achievements?.discovered)return [];
  return this.current.achievements.unlocked.filter(id=>unread.includes(id));
 }
 async write(current,previous,unread=[]){
  const head={instance:this.instance,revision:crypto.randomUUID(),hasPrevious:previous!==undefined||this.previousError};
  if(unread.length)head.unread=unread;
  this.pair=await this.projects.progressPair(this.pattern.id,this.instance,pair=>{
   if(!this.lockHeld)throw new AppError('lockedSave');
   this.checkLegacy();
   if(!samePair(pair,this.pair))throw new StorageConflict();
   return {head,current,previous};
  });
 }
 // Only run after loading under the project lock. Never rewrite a legacy key.
 async migrate(){
  if(!this.lockHeld)throw new AppError('lockedSave');
  if(this.pair.head||!this.current)return;
  // A malformed legacy fallback remains untouched and flagged until the
  // next stitch edit creates a valid fallback from the verified main copy.
  const previous=this.previous;
  const currentBytes=await convert(this.pattern,this.current);
  const previousBytes=previous?await convert(this.pattern,previous):undefined;
  await this.write(currentBytes,previousBytes);
 }
 async save(data,{replaceCorrupt=false,unread=this.unreadCookies}={}){
  if(!this.lockHeld)throw new AppError('lockedSave');
  if(!this.pair)throw new StorageConflict();
  if(this.damaged&&!replaceCorrupt)throw new AppError('missingProgress');
  await this.migrate();
  const validator=new Progress(this.pattern);
  const {next,incoming}=validator.decode(data);
  // A change of colour, view or achievements alone never rotates recovery.
  const rotate=this.current&&different(validator.decode(this.current).next,next);
  const bytes=await packProgress(this.pattern,data);
  let previous=rotate?this.pair.current:this.pair.previous;
  if(!this.pair.head&&this.previous&&!this.previousError)
   previous=await convert(this.pattern,this.previous);
  await this.write(bytes,previous,incoming.unlocked.filter(id=>unread.includes(id)));
  if(rotate){this.previous=this.current;this.previousError=false;}
  this.current=data;
  this.damaged=false;
 }
 async acquireWriteLock(locks=globalThis.navigator?.locks){
  if(this.lockHeld)return true;
  if(!locks?.request)throw new AppError('locksUnsupported');
  if(this.lockRequest)return this.lockRequest;
  this.lockRequest=new Promise((resolve,reject)=>{
   locks.request(this.key,{ifAvailable:true},async lock=>{
    if(!lock){resolve(false);return;}
    this.lockHeld=true;
    await new Promise(release=>{this.releaseLock=release;resolve(true);});
    this.lockHeld=false;
   }).catch(reject);
  });
  const acquired=await this.lockRequest;
  if(!acquired)this.lockRequest=null;
  return acquired;
 }
 releaseWriteLock(){this.lockHeld=false;this.releaseLock?.();this.releaseLock=null;this.lockRequest=null;}
 removeProgress(){
  if(!this.lockHeld)throw new AppError('lockedSave');
  this.storage.removeItem(this.recoveryKey);
  this.storage.removeItem(this.key);
 }
}
