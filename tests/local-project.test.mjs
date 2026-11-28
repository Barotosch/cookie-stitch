import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';import {exportProject,sameBackupTemplate,validateProject} from '../public/local-project.mjs';import {Progress} from '../public/progress.mjs';
import {PUBLIC_FILES} from '../package-tools.mjs';
import {fixture as pkg} from './fixture.mjs';
test('synthetic project round trips with exact progress, parking and collection metadata',()=>{const project=validateProject(pkg),p=new Progress(project.pattern);p.restore(project.progress);const b=validateProject(JSON.parse(JSON.stringify({...project,progress:p.backup()})));assert.deepEqual(b.progress.done,project.progress.done);assert.deepEqual(b.progress.parked,project.progress.parked||[]);assert.equal(b.pattern.cells.length,120);assert.equal(b.progress.review.length,1);assert.equal(b.progress.done.length,3);});
test('malformed pattern, injection, mismatched progress, and external images are rejected',()=>{for(const edit of [p=>p.pattern.width++,p=>p.pattern.palette[0].dmc='<img>',p=>p.pattern.palette[0].count++,p=>p.pattern.cells[0]=999,p=>p.symbols='https://example.com/image.png',p=>p.progress.sourceHash='wrong',p=>p.pattern.id='../escape']){const p=structuredClone(pkg);edit(p);assert.throws(()=>validateProject(p));}});
test('public upload is an explicit allowlist and contains no PDFs, project data, scans or personal exports',()=>{const files=readdirSync(new URL('../public/',import.meta.url));assert.deepEqual(files.sort(),PUBLIC_FILES);assert.ok(files.includes('index.html'));for(const f of files){assert.ok(!/\.pdf$|pattern\.json|symbols\.png|overview\.png|comparison|fairy|PRIVATE|\.openai/.test(f));if(f.endsWith('.png'))continue;const t=readFileSync(new URL('../public/'+f,import.meta.url),'utf8');assert.ok(!/stichzeit-pokemon|epic-pokemon|@icloud|115200/.test(t),f);}});

test('project export and import preserve alphanumeric and named DMC codes',()=>{
 for(const dmc of ['B5200','ECRU','BLANC','White','e310','310']){
  const project=structuredClone(pkg);
  project.pattern.palette[0].dmc=dmc;
  const saved=JSON.parse(exportProject(project,project.progress));
  assert.equal(validateProject(saved).pattern.palette[0].dmc,dmc);
 }
 for(const dmc of [' B5200','5200B','B-5200','1234567','<svg>','blue']){
  const project=structuredClone(pkg);
  project.pattern.palette[0].dmc=dmc;
  assert.throws(()=>validateProject(project));
 }
});

test('backstitch geometry round trips and must agree when restoring the same PDF',()=>{
 const project=structuredClone(pkg),pattern=project.pattern;
 project.version=3;
 pattern.id='pdf-'+pattern.sourceHash;
 pattern.backstitches=[{x1:0,y1:1,x2:2.5,y2:3,color:0}];
 project.progress=new Progress(pattern).backup();
 const incoming=validateProject(JSON.parse(exportProject(project,project.progress)));
 assert.deepEqual(incoming.pattern.backstitches,pattern.backstitches);
 assert.equal(sameBackupTemplate(project,incoming),true);
 incoming.pattern.backstitches[0].x2=2;
 assert.equal(sameBackupTemplate(project,incoming),false);
 for(const [key,value] of [['x1',-1],['y2',pattern.height+1],['color',pattern.palette.length],['x2','2.5']]){
  const invalid=structuredClone(project);
  invalid.pattern.backstitches[0][key]=value;
  assert.throws(()=>validateProject(invalid),error=>error.code==='invalidPattern');
 }
 assert.throws(()=>validateProject({...project,version:2}),error=>error.code==='invalidPattern');
 assert.throws(()=>validateProject({...project,pattern:{...pattern,backstitches:[]}}),error=>error.code==='invalidPattern');
});

test('backstitch work round trips by segment and older backups preserve it',()=>{
 const project=structuredClone(pkg),{pattern}=project;
 project.version=3;
 const first={x1:0,y1:1,x2:2.5,y2:3,color:0},reversed={x1:2.5,y1:3,x2:0,y2:1,color:0};
 const second={x1:2,y1:1,x2:3,y2:3,color:1};
 pattern.backstitches=[first,reversed,second];
 const older=validateProject(project).progress;
 assert.equal(older.version,4);
 const progress=new Progress(pattern);
 progress.restore(older);
 assert.equal(progress.segments.length,2);
 progress.begin();progress.setBackstitch(0,true);progress.commit();
 progress.begin();progress.setStrands(0,2);progress.commit();
 assert.equal(progress.undo(),true);
 assert.deepEqual(progress.backup().backstitchStrands,[]);
 assert.equal(progress.redo(),true);
 const saved=JSON.parse(exportProject(project,progress.backup())).progress;
 assert.deepEqual(saved.backstitchDone,['0:0:1:2.5:3']);
 assert.deepEqual(saved.backstitchStrands,[[0,2]]);
 const reopened=new Progress({...pattern,backstitches:[second,reversed]});
 reopened.restore(saved);
 assert.deepEqual([...reopened.backstitchStates],[0,1]);
 reopened.restore({...older,done:[]});
 assert.deepEqual(reopened.backup().done,[]);
 assert.deepEqual(reopened.backup().backstitchDone,saved.backstitchDone);
 assert.deepEqual(reopened.backup().backstitchStrands,saved.backstitchStrands);
 for(const malformed of [{backstitchDone:['unknown']},{backstitchDone:[...saved.backstitchDone,...saved.backstitchDone]},
  {backstitchStrands:[[0,7]]},{backstitchStrands:[[0,1],[0,2]]}]){
  assert.throws(()=>reopened.restore({...saved,...malformed}),error=>error.code==='invalidBackstitchProgress');
 }
 reopened.restore({...saved,backstitchDone:[],backstitchStrands:[]});
 assert.deepEqual(reopened.backup().backstitchDone,[]);
 assert.deepEqual(reopened.backup().backstitchStrands,[]);
 assert.equal(reopened.undo(),true);
 assert.deepEqual(reopened.backup().backstitchDone,saved.backstitchDone);
 assert.deepEqual(reopened.backup().backstitchStrands,saved.backstitchStrands);
});
