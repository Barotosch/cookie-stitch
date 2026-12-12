import {AppError} from './i18n.mjs?v=0.5.1';
import {emptyAchievements,validateAchievements,mergeAchievements,updateAchievements,stitchCount} from './achievements.mjs?v=0.5.1';
import {safeSkeinSettings} from './skein-calculator.mjs?v=0.5.1';
// Keep only view settings the workspace can use, including on direct backup restore.
function safeView(view,colourCount){
 const result={};
 if(!view||typeof view!=='object'||Array.isArray(view))return result;
 if(Number.isFinite(view.size)&&view.size>=.5&&view.size<=64)result.size=view.size;
 for(const axis of ['x','y']){
  if(Number.isFinite(view[axis])&&Math.abs(view[axis])<1e7)result[axis]=view[axis];
 }
 if(Number.isInteger(view.color)&&view.color>=0&&view.color<colourCount)result.color=view.color;
 if(typeof view.isolate==='boolean')result.isolate=view.isolate;
 const skein=safeSkeinSettings(view.skein);
 if(skein)result.skein=skein;
 return result;
}

function backstitchId({x1,y1,x2,y2,color}){
 const forward=x1<x2||(x1===x2&&y1<y2);
 return (forward?[color,x1,y1,x2,y2]:[color,x2,y2,x1,y1]).join(':');
}

export class Progress {
  constructor(pattern) {
    this.pattern = pattern;
    this.totalStitches = stitchCount(pattern);
    this.achievements=emptyAchievements();
    this.segments=[];
    this.segmentIndices=new Map();
    for(const line of pattern.backstitches??[]){
      const id=backstitchId(line);
      if(this.segmentIndices.has(id))continue;
      this.segmentIndices.set(id,this.segments.length);
      this.segments.push({...line,id});
    }
    this.backstitchColors=[...new Set(this.segments.map(line=>line.color))];
    this.strandOffset=pattern.cells.length+this.segments.length;
    this.values=new Uint8Array(this.strandOffset+this.backstitchColors.length);
    this.states=this.values.subarray(0,pattern.cells.length);
    this.backstitchStates=this.values.subarray(pattern.cells.length,this.strandOffset);
    this.backstitchStrands=this.values.subarray(this.strandOffset);
    this.undoStack = [];
    this.redoStack = [];
    this.pending = null;
  }
  begin() { if (this.pending) throw new AppError('changeRunning'); this.pending = new Map(); }
  set(index, state, color) {
    if (!this.pending) throw new AppError('noActiveChange');
    if (!Number.isInteger(index) || index < 0 || index >= this.states.length || ![0,1,2,3,4].includes(state)) return false;
    if (this.pattern.cells[index] === null || this.pattern.cells[index] !== color || ([1,3].includes(state) && this.states[index] === 2)) return false;
    return this.write(index,state);
  }
  setBackstitch(index,done){
    if(!Number.isInteger(index)||index<0||index>=this.segments.length||typeof done!=='boolean')return false;
    return this.write(this.states.length+index,Number(done));
  }
  setStrands(color,strands){
    const index=this.backstitchColors.indexOf(color);
    if(index<0||!Number.isInteger(strands)||strands<0||strands>6)return false;
    return this.write(this.strandOffset+index,strands);
  }
  write(index,state){
    if(!this.pending)throw new AppError('noActiveChange');
    if(this.values[index]===state)return false;
    if(!this.pending.has(index))this.pending.set(index,this.values[index]);
    this.values[index]=state;
    return true;
  }
  commit() {
    if (!this.pending) return false;
    const changes = [...this.pending].filter(([i, before]) => before !== this.values[i]).map(([i,before]) => [i,before,this.values[i]]);
    this.pending = null;
    if (!changes.length) return false;
    this.undoStack.push(changes);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
    return true;
  }
  cancel() { if (this.pending) for (const [i,before] of this.pending) this.values[i] = before; this.pending = null; }
  undo() { this.cancel(); const c = this.undoStack.pop(); if (!c) return false; for (const [i,before] of c) this.values[i]=before; this.redoStack.push(c); return true; }
  redo() { this.cancel(); const c = this.redoStack.pop(); if (!c) return false; for (const [i,,after] of c) this.values[i]=after; this.undoStack.push(c); return true; }
  finishPlanned(color) { this.begin(); for (let i=0;i<this.states.length;i++) if (this.states[i]===1) this.set(i,2,color); return this.commit(); }
  counts() {
    const planned = Array(this.pattern.palette.length).fill(0), done = [...planned], parked=[...planned];
    for (let i=0;i<this.states.length;i++) { if (this.states[i]===1) planned[this.pattern.cells[i]]++; if (this.states[i]===2) done[this.pattern.cells[i]]++; if (this.states[i]===3) parked[this.pattern.cells[i]]++; }
    return {planned,done,parked,totalParked:parked.reduce((a,b)=>a+b,0),totalDone:done.reduce((a,b)=>a+b,0),totalPlanned:planned.reduce((a,b)=>a+b,0)};
  }
  backup(view={}, {includeBackstitch=true}={}) {
    const planned=[], done=[], parked=[], review=[];
    this.states.forEach((s,i)=>{if(s===1)planned.push(i);if(s===2)done.push(i);if(s===3)parked.push(i);if(s===4)review.push(i);});
    const backup={app:'stichzeit',version:4,patternId:this.pattern.id,sourceHash:this.pattern.sourceHash,savedAt:new Date().toISOString(),planned,done,parked,review,achievements:structuredClone(this.achievements),view:safeView(view,this.pattern.palette.length)};
    if(includeBackstitch&&this.segments.length){
      backup.version=5;
      backup.backstitchDone=this.segments.filter((_,index)=>this.backstitchStates[index]).map(line=>line.id).sort();
      backup.backstitchStrands=this.backstitchColors.flatMap((color,index)=>this.backstitchStrands[index]?[[color,this.backstitchStrands[index]]]:[]).sort((a,b)=>a[0]-b[0]);
    }
    return backup;
  }
  decode(data) {
    if (!data || data.app!=='stichzeit' || ![1,2,3,4,5].includes(data.version) || data.patternId!==this.pattern.id || data.sourceHash!==this.pattern.sourceHash || !Array.isArray(data.planned) || !Array.isArray(data.done)||(data.version>=2&&!Array.isArray(data.parked))||(data.version>=4&&!Array.isArray(data.review))) throw new AppError('invalidProgress');
    const next=new Uint8Array(this.values.length);
    for (const [list,state] of [[data.planned,1],[data.done,2],[(data.version>=2?data.parked:[]),3],[(data.version>=4?data.review:[]),4]]) {
      if (list.length>this.states.length) throw new AppError('invalidStitchList');
      for (const i of list) { if (!Number.isInteger(i)||i<0||i>=this.states.length||this.pattern.cells[i]===null||next[i]) throw new AppError('invalidStitch'); next[i]=state; }
    }
    if(data.version===5){
      const {backstitchDone,backstitchStrands}=data;
      if(!this.segments.length||!Array.isArray(backstitchDone)||backstitchDone.length>this.segments.length
        ||!Array.isArray(backstitchStrands)||backstitchStrands.length>this.backstitchColors.length)throw new AppError('invalidBackstitchProgress');
      for(const id of backstitchDone){
        const index=this.segmentIndices.get(id);
        if(index===undefined||next[this.states.length+index])throw new AppError('invalidBackstitchProgress');
        next[this.states.length+index]=1;
      }
      for(const entry of backstitchStrands){
        if(!Array.isArray(entry)||entry.length!==2)throw new AppError('invalidBackstitchProgress');
        const [color,count]=entry,index=this.backstitchColors.indexOf(color);
        if(index<0||!Number.isInteger(count)||count<1||count>6||next[this.strandOffset+index])throw new AppError('invalidBackstitchProgress');
        next[this.strandOffset+index]=count;
      }
    }
    const incoming=data.version>=3?validateAchievements(data.achievements):emptyAchievements();
    if(incoming.seenColors.some(i=>i>=this.pattern.palette.length))throw new AppError('invalidSeenColor');
    return {next,incoming,view:safeView(data.view,this.pattern.palette.length)};
  }
  restore(data,{initial=false}={}) {
    const {next,incoming,view}=this.decode(data);
    const achievements=mergeAchievements(this.achievements,incoming);
    this.cancel();
    // Earlier backups contain no decision about the project's backstitches.
    if(data.version<5)next.set(this.values.subarray(this.states.length),this.states.length);
    if(initial){
      this.values.set(next);
      this.undoStack.length=this.redoStack.length=0;
    }else{
      this.begin();
      for(let i=0;i<next.length;i++)this.write(i,next[i]);
      this.commit();
    }
    this.achievements=achievements;updateAchievements(this);
    return view;
  }
}

// Supplement only genuinely open cells. Existing completed, planned and parked work wins.
export function supplementProgress(pattern,current,incoming){
 const existing=new Progress(pattern);existing.restore(current,{initial:true});const source=new Progress(pattern);source.restore(incoming,{initial:true});
 const next=existing.backup(current.view);const occupied=new Set([...next.done,...next.planned,...next.parked]);
 for(const i of source.backup().done)if(!occupied.has(i)){next.done.push(i);occupied.add(i);}
 next.review=[...new Set([...next.review,...source.backup().review])].filter(i=>!occupied.has(i));
 next.done.sort((a,b)=>a-b);next.review.sort((a,b)=>a-b);return next;
}
