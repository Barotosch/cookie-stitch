import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {packProgress,unpackProgress} from '../public/compact-progress.mjs';
import {Progress} from '../public/progress.mjs';
import {exportProject,validateProject} from '../public/local-project.mjs';
import {fixture} from './fixture.mjs';

const line = {x1:0, y1:1, x2:2.5, y2:3, color:0};
const other = {x1:2, y1:4, x2:7, y2:5.25, color:1};
const reversed = {x1:2.5, y1:3, x2:0, y2:1, color:0};
const pattern = {...fixture.pattern, backstitches:[line, other, reversed]};
const view = {size:32, x:-23.5, y:42, color:1, isolate:false, skein:{fabricCount:28, strands:3, over:2}};
const achievements = {version:1, unlocked:['stitches-1','parking-10'], discovered:true, parkEvents:12, seenColors:[1,0]};

// Hand-built legacy inputs exercise the actual fields of each schema, without
// relying on the current exporter to generate the expected old records.
function legacy(version) {
  const b = {app:'stichzeit', version, patternId:pattern.id, sourceHash:pattern.sourceHash,
    planned:[0,6], done:[1,2], view:structuredClone(view)};
  if (version>=2) b.parked=[4,5];
  if (version>=3) b.achievements=structuredClone(achievements);
  if (version>=4) b.review=[7];
  if (version===5) {
    b.backstitchDone=['0:0:1:2.5:3'];
    b.backstitchStrands=[[0,2],[1,6]];
  }
  return b;
}

for (const version of [1,2,3,4,5]) {
  test('compact round trip retains v'+version+' semantics, including legacy outline behavior',async()=>{
    const backup=legacy(version);
    const original=structuredClone(backup);
    const bytes=await packProgress(pattern,backup);
    assert.deepEqual(backup,original);
    const restored=await unpackProgress({...pattern,backstitches:[other,reversed]},structuredClone(bytes));
    assert.deepEqual(restored,original);
    assert.equal('savedAt' in restored,false);
    const target=new Progress(pattern);
    target.begin();
    target.setBackstitch(1,true);
    target.setStrands(1,3);
    target.commit();
    const settings=target.restore(restored);
    assert.deepEqual(settings,view);
    assert.deepEqual([...target.backstitchStates],version===5?[1,0]:[0,1]);
    assert.deepEqual([...target.backstitchStrands],version===5?[2,6]:[0,3]);
    assert.ok(target.undo());
    assert.deepEqual([...target.backstitchStates],[0,1]);
    assert.ok(target.states.every(v=>v===0));
  });
}

test('explicit empty outlines, local flags and dates survive without exposing storage fields in files',async()=>{
  const backup={...legacy(5),localProject:true,savedAt:'2026-11-12T10:00:00.000Z',backstitchDone:[],backstitchStrands:[]};
  const bytes=await packProgress(pattern,backup);
  const restored=await unpackProgress(pattern,bytes);
  assert.deepEqual(restored,backup);
  const target=new Progress(pattern);
  target.restore(legacy(5));
  target.restore(restored);
  assert.deepEqual([...target.backstitchStates],[0,0]);
  assert.deepEqual([...target.backstitchStrands],[0,0]);
  const pkg={...fixture,pattern,version:3};
  const exported=JSON.parse(exportProject(pkg,restored));
  assert.equal('localProject' in exported.progress,false);
  assert.deepEqual(validateProject(exported),validateProject({...pkg,progress:backup}));
});

test('older achievement data and unsorted indexes normalize like the regular reader',async()=>{
  const backup=legacy(3);
  delete backup.achievements.seenColors;
  backup.done.reverse();
  backup.view.extra='ignore';
  const restored=await unpackProgress(pattern,await packProgress(pattern,backup));
  const expected=legacy(3);
  expected.achievements.seenColors=[];
  assert.deepEqual(restored,expected);
});

test('packing rejects invalid identity, overlaps, invalid references, bad metadata and invalid outlines',async()=>{
  for(const change of [
    {version:6},{sourceHash:'b'.repeat(64)},{patternId:'different'},{planned:[1]},{parked:[-1]},
    {review:[120]},{done:[1,1]},{backstitchDone:['bogus']},{backstitchStrands:[[0,7]]},
    {achievements:{...achievements,seenColors:[2]}}
  ]) await assert.rejects(packProgress(pattern,{...legacy(5),...change}));
  const fabric={...pattern,cells:[null,...pattern.cells.slice(1)]};
  await assert.rejects(packProgress(fabric,legacy(5)),{code:'invalidStitch'});
});

test('rejects wrong charts, invalid storage revisions, wrong lengths and single-byte corruption',async()=>{
  const bytes=await packProgress(pattern,legacy(5));
  for (const change of [{width:10,height:12},{id:'other'},{sourceHash:'e'.repeat(64)},{backstitches:[other]},
    {cells:pattern.cells.map(c=>1-c)}, {palette:[...pattern.palette].reverse()},
    {backstitches:[line,{...other,x1:1}]}]) {
    await assert.rejects(unpackProgress({...pattern,...change},bytes));
  }
  for(const value of [undefined,{},bytes.buffer,Array.from(bytes),bytes.slice(0,-1),new Uint8Array(bytes.length+1)]){
    await assert.rejects(unpackProgress(pattern,value),{code:'invalidProgress'});
  }
  for(const i of [0,3,7,10,bytes.length-33,bytes.length-1]){
    const broken=bytes.slice();
    broken[i]^=1;
    await assert.rejects(unpackProgress(pattern,broken),{code:'invalidProgress'});
  }
});

// Checksum correctness alone cannot make semantically invalid data valid.
function seal(bytes,chart=pattern,lines=['0:0:1:2.5:3','1:2:4:7:5.25']){
  const payload=bytes.subarray(0,-32);
  const digest=createHash('sha256').update(payload)
    .update(Buffer.from(chart.cells.map(c=>c??255)))
    .update(JSON.stringify([chart.palette.map(c=>c.dmc),lines])).digest();
  bytes.set(digest,payload.length);
  return bytes;
}
test('checks blank cells, invalid states, legacy-only fields and metadata even with a matching digest',async()=>{
  const data=await packProgress(pattern,legacy(1));
  const start=data.length-32-pattern.cells.length;
  assert.equal(data[0],0x43);
  assert.deepEqual([...data.slice(start,start+8)],[1,2,2,0,0,0,1,0]);
  for(const state of [3,4,5,255]){
    const broken=data.slice();
    broken[start]=state;
    await assert.rejects(unpackProgress(pattern,seal(broken)));
  }
  const fabric={...pattern,cells:[null,...pattern.cells.slice(1)]};
  await assert.rejects(unpackProgress(fabric,seal(data.slice(),fabric)),{code:'invalidStitch'});
  const invalidJson=data.slice();
  invalidJson[8]=255;
  await assert.rejects(unpackProgress(pattern,seal(invalidJson)),{code:'invalidProgress'});
  const badView=data.slice();
  const index=Buffer.from(data).indexOf('"size":32');
  assert.ok(index>=8);
  badView.set(Buffer.from('"size":99'),index);
  await assert.rejects(unpackProgress(pattern,seal(badView)),{code:'invalidProgress'});
});

test('conversion snapshots inputs before asynchronous hashing and accepts byte views with offsets',async()=>{
  const backup=legacy(5);
  const packing=packProgress(pattern,backup);
  backup.done.length=0;
  backup.backstitchStrands[0][1]=5;
  const bytes=await packing;
  const buffer=new Uint8Array(bytes.length+17);
  buffer.set(bytes,10);
  const reading=unpackProgress(pattern,buffer.subarray(10,-7));
  buffer.fill(0);
  assert.deepEqual(await reading,legacy(5));
});

test('one million cells preserve every address, including empty fabric and all five states',async()=>{
  const n=1_000_000;
  const cells=Array.from({length:n},(_,i)=>i%17===0?null:i%2);
  const large={...pattern,width:1000,height:1000,cells};
  const state=new Progress(large);
  for(let i=0;i<n;i++)if(cells[i]!==null)state.states[i]=i%5;
  state.backstitchStates.set([1,0]);
  state.backstitchStrands.set([2,5]);
  state.achievements=structuredClone(achievements);
  const before=state.backup(view);
  const bytes=await packProgress(large,before);
  assert.ok(bytes.byteLength>=n&&bytes.byteLength<n+1024);
  const after=await unpackProgress(large,bytes);
  assert.deepEqual(after,before);
  assert.deepEqual(new Progress(large).decode(after).next,state.values);
});

test('migration stops on populated fields newer than the declared backup version',async()=>{
  for (const [version,extra] of [
    [1,{parked:[4]}], [2,{achievements}], [3,{review:[7]}],
    [4,{backstitchDone:['0:0:1:2.5:3']}], [4,{backstitchStrands:[[0,2]]}]
  ]) {
    const source={...legacy(version),...extra};
    const original=structuredClone(source);
    await assert.rejects(packProgress(pattern,source),{code:'invalidProgress'});
    assert.deepEqual(source,original);
  }
  const empty={...legacy(1),parked:[],review:[],backstitchDone:[],backstitchStrands:[]};
  assert.deepEqual(await unpackProgress(pattern,await packProgress(pattern,empty)),legacy(1));
});

test('revision 1 remains readable independently of the current writer',async()=>{
  const tiny={id:'tiny',width:2,height:2,sourceHash:'1'.repeat(64),cells:[0,0,0,0],palette:[{count:4,dmc:'310'}]};
  const json='{"width":2,"height":2,"data":{"app":"stichzeit","version":1,"patternId":"tiny","sourceHash":"'+tiny.sourceHash+'","view":{}}}';
  const record=seal(Buffer.concat([Buffer.from([67,83,80,1,0,0,0,170]),Buffer.from(json),
    Buffer.from([2,0,0,1]),Buffer.alloc(32)]),tiny,[]);
  const source={app:'stichzeit',patternId:'tiny',sourceHash:tiny.sourceHash,version:1,view:{},planned:[3],done:[0]};
  assert.deepEqual(await unpackProgress(tiny,record),source);
  assert.deepEqual(await packProgress(tiny,source),new Uint8Array(record));
});
