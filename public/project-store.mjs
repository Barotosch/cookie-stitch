import {AppError} from './i18n.mjs?v=0.5.1';
import {Progress} from './progress.mjs?v=0.5.1';

export class StorageConflict extends AppError {
 constructor(){super('storageConflict');}
}

export class ProjectStore {
 constructor(storage,pattern,{requireLock=false}={}){
  this.storage=storage;this.pattern=pattern;this.key=`stichzeit:${pattern.id}`;
  this.recoveryKey=this.key+':previous-valid';this.requireLock=requireLock;
  this.lockHeld=false;this.expectedRaw=storage.getItem(this.key);
 }
 // Observe only when explicitly loading. Saving must compare against that baseline.
 read(){return this.expectedRaw=this.storage.getItem(this.key);}
 hasRecovery(){return this.storage.getItem(this.recoveryKey)!==null;}
 // A missing main record with a recovery point is never a first launch.
 load(initial){
  const raw=this.read();
  if(raw===null&&this.hasRecovery())throw new AppError('missingProgress');
  return raw===null?initial:JSON.parse(raw);
 }
 validate(data){new Progress(this.pattern).decode(data);return data;}
 recovery(){const raw=this.storage.getItem(this.recoveryKey);return raw===null?null:this.validate(JSON.parse(raw));}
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
 save(data,{replaceCorrupt=false}={}){
  if(this.requireLock&&!this.lockHeld)throw new AppError('lockedSave');
  const validator=new Progress(this.pattern);
  const next=validator.decode(data).next;
  const raw=JSON.stringify(data),old=this.storage.getItem(this.key);
  if(old!==this.expectedRaw)throw new StorageConflict();
  if(old===null&&this.hasRecovery()&&!replaceCorrupt)throw new AppError('missingProgress');
  let previous;
  if(old!==null){
   try{previous=validator.decode(JSON.parse(old)).next;}
   catch(error){if(!replaceCorrupt)throw error;}
  }
  // Compare stitch, outline and strand values only. Navigation and achievements
  // are saved, but must never displace the last meaningful recovery point.
  const rotate=previous?.some((value,index)=>value!==next[index]);
  const prior=rotate?this.storage.getItem(this.recoveryKey):null;
  try{
   if(rotate){
    this.storage.setItem(this.recoveryKey,old);
    if(this.storage.getItem(this.recoveryKey)!==old)throw new AppError('recoveryVerify');
   }
   this.storage.setItem(this.key,raw);
   if(this.storage.getItem(this.key)!==raw)throw new AppError('saveVerify');
  }catch(error){
   // localStorage has no transaction. Undo only our own rotation if the
   // primary write failed and both keys still match the attempted save.
   if(rotate&&this.storage.getItem(this.key)===old&&this.storage.getItem(this.recoveryKey)===old){
    if(prior===null)this.storage.removeItem(this.recoveryKey);
    else this.storage.setItem(this.recoveryKey,prior);
   }
   throw error;
  }
  this.expectedRaw=raw;
 }
}
