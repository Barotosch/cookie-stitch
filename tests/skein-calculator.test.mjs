import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {calculateSkeins,defaultSkeinSettings} from '../public/skein-calculator.mjs';
import {exportProject,LocalProjects,validateProject} from '../public/local-project.mjs';
import {fixture} from './fixture.mjs';

const settings={fabricCount:18,strands:2,over:1};
const black=count=>({dmc:'310',hex:'#050505',count});

test('settings default to 18ct and the known Epic Pokémon original defaults to 14ct',()=>{
 assert.deepEqual(defaultSkeinSettings(fixture.pattern),settings);
 const sourceHash='2cf92f68eefea57248b2f2c10027e7582abbdf69488fd100c264a48f04d0032c';
 assert.deepEqual(defaultSkeinSettings({sourceHash}),{...settings,fabricCount:14});
});

test('whole skeins round the unrounded estimate once per DMC colour',()=>{
 const chosen={...settings,fabricCount:28,over:2};
 const result=calculateSkeins([black(1750),black(1)],[0,0],chosen);
 assert.equal(result.stitchesPerInch,14);
 assert.deepEqual(result.rows,[{dmc:'310',hex:'#050505',stitches:1751,amount:1751/1750,whole:2}]);
 assert.equal(calculateSkeins([black(1750)],[0],chosen).rows[0].whole,1);
 assert.equal(calculateSkeins([black(1750)],[0],{...chosen,strands:3}).rows[0].amount,1.5);
 assert.equal(calculateSkeins([black(1750)],[0],{...chosen,over:1}).supported,false);
});

test('pattern metre figures apply only to their fabric and strand settings',()=>{
 const palette=[black(100),{dmc:'Ecru',hex:'#eee8d8',count:10}];
 const flossUsage={...settings,decimetres:[2707,160]};
 const whole=calculateSkeins(palette,[75,5],settings,{flossUsage});
 assert.equal(whole.usesMetres,true);
 assert.deepEqual(whole.rows.map(row=>[row.amount,row.whole]),[[270.7,34],[16,2]]);
 const rest=calculateSkeins(palette,[75,5],settings,{remaining:true,flossUsage});
 assert.deepEqual(rest.rows.map(row=>[row.stitches,row.amount,row.whole]),[[25,67.675,9],[5,8,1]]);
 assert.deepEqual(calculateSkeins(palette,[100,10],settings,{remaining:true,flossUsage}).rows,[]);
 assert.equal(calculateSkeins(palette,[75,5],{...settings,strands:1},{flossUsage}).usesMetres,false);
});

test('old template enrichment preserves its identity and initial progress, and figures round-trip in a backup',async()=>{
 const projects=new LocalProjects(new IDBFactory());
 await projects.put(fixture);
 const id=fixture.pattern.id, installed=await projects.get(id);
 const progress=structuredClone(fixture.progress);
 progress.done=[];
 const flossUsage={...settings,decimetres:[100,240]};
 const incoming={...fixture,progress,flossUsage};
 await assert.rejects(projects.addFlossUsage(incoming,'stale-id'),error=>error.code==='projectDeleteChanged');
 await assert.rejects(projects.addFlossUsage({...incoming,pattern:{...incoming.pattern,title:'Wrong chart'}},installed.instance),
  error=>error.code==='projectMismatch');
 await projects.addFlossUsage(incoming,installed.instance);
 const enriched=await projects.get(id);
 assert.equal(enriched.instance,installed.instance);
 assert.deepEqual(enriched.pkg.progress,installed.pkg.progress);
 assert.deepEqual(JSON.parse(exportProject(enriched.pkg,enriched.pkg.progress)).flossUsage,flossUsage);
 assert.equal(validateProject({...incoming,flossUsage:{...flossUsage,decimetres:[160]}}).flossUsage,undefined);
 await assert.rejects(projects.addFlossUsage(incoming,installed.instance),error=>error.code==='pdfAlreadyOpen');
});
