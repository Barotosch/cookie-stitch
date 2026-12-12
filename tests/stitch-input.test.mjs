import test from 'node:test';
import assert from 'node:assert/strict';
import {paintStroke} from '../public/stitch-input.mjs';
import {Progress} from '../public/progress.mjs';

const pattern={width:10,height:10,cells:Array(100).fill(0),palette:[{count:100}]};
const view={x:-16,y:-16,size:20};
test('captured strokes stop at all four visible edges and never bridge re-entry',()=>{
 for(const [x,y,edge] of [[250,74,[44,45,46]],[-50,74,[42,43,44]],[74,250,[44,54,64]],[74,-50,[24,34,44]]]){
  for(const mode of ['done','erase']){
   const p=new Progress(pattern);
   if(mode==='erase')p.states.fill(2);
   const move=paintStroke(p,mode,0,view,124,124);
   move({x:74,y:74});move({x,y});move({x:34,y:34});p.commit();
   const changed=Array.from(p.states.keys()).filter(i=>p.states[i]===(mode==='done'?2:0));
   assert.deepEqual(changed,[22,...edge]);
   assert.equal(p.undo(),true);
   assert.ok(p.states.every(s=>s===(mode==='done'?0:2)));
  }
 }
});
test('paint respects colour, blank fabric and explicit tools',()=>{
 const p=new Progress({...pattern,cells:[0,1,null,0],width:4,height:1,palette:[{count:2},{count:1}]});
 assert.throws(()=>paintStroke(p,'pan',0,view,200,200));
 const move=paintStroke(p,'done',0,{x:30,y:30,size:20},200,200);
 move({x:35,y:35});move({x:95,y:35});p.commit();
 assert.deepEqual(p.backup().done,[0,3]);
});
