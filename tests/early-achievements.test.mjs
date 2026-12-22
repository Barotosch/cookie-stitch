import test from 'node:test';
import assert from 'node:assert/strict';
import {availableRules,updateAchievements,validateAchievements,fileAchievements} from '../public/achievements.mjs';
import {Progress} from '../public/progress.mjs';
import {packProgress,unpackProgress} from '../public/compact-progress.mjs';
import {exportProject,validateProject} from '../public/local-project.mjs';
import {fixture} from './fixture.mjs';

const pattern={...fixture.pattern,width:100,height:100,cells:Array.from({length:10000},(_,i)=>i%3),
 palette:[{count:3334,dmc:'310'},{count:3333,dmc:'300'},{count:3333,dmc:'600'}]};
const earn=(p,action={})=>updateAchievements(p,{ownAction:true,...action}).map(r=>r.id);

test('early milestones trigger once on reaching or crossing a threshold, never on import or redo',()=>{
 for(const n of [13,42,250,500]){
  const p=new Progress(pattern),id='stitches-'+n;
  p.states.fill(2,0,n-1);
  updateAchievements(p);
  assert.ok(!p.achievements.unlocked.includes(id));
  p.begin();
  for(let i=n-1;i<=n;i++)p.set(i,2,pattern.cells[i]);
  p.commit();
  assert.ok(earn(p).includes(id));
  p.undo();p.redo();
  assert.deepEqual(earn(p),[]);
  const q=new Progress(pattern);
  q.restore({...p.backup(),achievements:new Progress(pattern).achievements},{initial:true});
  assert.equal(q.achievements.discovered,false);
  assert.ok(q.achievements.unlocked.includes(id));
  assert.deepEqual(earn(q),[]);
 }
});

test('three scoops counts only actual completed stitches in three colours',()=>{
 const p=new Progress(pattern);
 p.states.set([2,2,4,0,0,1,0,0,3]);
 for(const viewedColor of [0,1,2])assert.ok(!earn(p,{viewedColor}).includes('started-3'));
 p.states[2]=2;
 assert.deepEqual(earn(p),['started-3']);
 const eligible=availableRules(fixture.pattern).map(r=>r.id);
 for(const id of ['started-3','stitches-250','stitches-500'])assert.ok(!eligible.includes(id));
});

test('first parking can reveal the collection alone and survives file and compact backups',async()=>{
 const p=new Progress(fixture.pattern);
 p.states[0]=3;
 assert.deepEqual(earn(p,{parked:true}),['parking-1']);
 assert.deepEqual(earn(p),[]);
 assert.equal(p.achievements.parkEvents,1);
 for(const mixed of [false,true]){
  if(mixed){p.states.fill(2,1,44);earn(p);}
  const data=p.backup();
  const file=JSON.parse(exportProject(fixture,data));
  const {extraCookies,...legacy}=file.progress.achievements;
  assert.ok(extraCookies);
  assert.ok(!legacy.unlocked.includes('parking-1')&&!legacy.unlocked.includes('stitches-42'));
  if(!mixed)assert.equal(legacy.discovered,false);
  assert.deepEqual(validateProject(file).progress.achievements,p.achievements);
  const bytes=await packProgress(fixture.pattern,data);
  assert.deepEqual((await unpackProgress(fixture.pattern,bytes)).achievements,p.achievements);
 }
});

test('bonus metadata rejects undeclared, duplicate or out of bounds entries',()=>{
 const a=fileAchievements({...new Progress(pattern).achievements,unlocked:['stitches-1','stitches-13'],discovered:true});
 for(const unlocked of [[[0,'unknown']],[[0,'stitches-1']],[[0,'parking-1'],[1,'parking-1']],[[3,'stitches-42']],[],[null]]){
  assert.throws(()=>validateAchievements({...a,extraCookies:{unlocked,discovered:true}}),{code:'invalidAchievements'});
 }
});

test('every cookie has an explanation matching the actual threshold',async()=>{
 const {RULES}=await import('../public/achievements.mjs');
 const {cookieReason}=await import('../public/collection.mjs');
 for(const rule of RULES){
  const reason=cookieReason(rule);
  assert.ok(reason&&!reason.includes('{'),rule.id);
  if(rule.n>1)assert.ok(reason.includes(rule.n.toLocaleString('en-US')),rule.id);
 }
});
