import test from 'node:test';
import assert from 'node:assert/strict';
import {extractChart} from '../public/pdf-import.mjs';

const OPS={save:10,restore:11,transform:12,stroke:20,fill:22,eoFill:23,setFillRGBColor:59,constructPath:91};
const engine={OPS,AnnotationMode:{DISABLE:0}};
const text=(str,x,y,width=3,height=5)=>({str,transform:[1,0,0,1,x,100-y],width,height});
const path=(paint,shape,bounds)=>[OPS.constructPath,[paint,[shape],bounds]];
const rectangle=(x,y,size,hex)=>[
 [OPS.setFillRGBColor,[hex]],
 path(OPS.fill,[0,x,y,1,x+size,y,1,x+size,y+size,1,x,y+size,4],[x,y,x+size,y+size]),
];
function page(operations,items){
 return {
  rotate:0,userUnit:1,view:[0,0,100,100],getAnnotations:async()=>[],cleanup(){},
  getOperatorList:async()=>({fnArray:operations.map(op=>op[0]),argsArray:operations.map(op=>op[1])}),
  getTextContent:async()=>({items}),
 };
}
function chart({wrongCount=false,annotation=false,missingCell=false,raster=false,reverse=false}={}){
 const operations=[];
 for(let i=0;i<5;i++){
  const x=20+i*6,y=56+i*6;
  operations.push(path(OPS.stroke,[0,20,y,1,44,y],[20,y,44,y]));
  operations.push(path(OPS.stroke,[0,x,56,1,x,80],[x,56,x,80]));
 }
 for(let y=0;y<4;y++){
  for(let x=0;x<4;x++){
   if(missingCell&&x===0&&y===0)continue;
   operations.push(...rectangle(20+x*6,77-y*6,3,(x<2)!==reverse?'#123456':'#654321'));
  }
 }
 if(raster)operations.push([85,[]]);
 const panel=page(operations,[text('1',21,17),text('4',39,17),text('1',45,24),text('4',45,42)]);
 if(annotation)panel.getAnnotations=async()=>[{}];
 const legend=page([...rectangle(10,60,11.4,'#123456'),...rectangle(10,42,11.4,'#654321')],[
  text('Synthetic chart',10,9),text('Stitch Count: 4w x 4h',10,13),
  text('Total 2 Colors',10,17),text('Color Table (DMC)',10,20),
  text('310',26,38),text(wrongCount?'(7 ct)':'(8 ct)',63,38),
  text('321',26,56),text(wrongCount?'(9 ct)':'(8 ct)',63,56),
 ]);
 return {numPages:2,getPage:async n=>[panel,legend][n-1]};
}

test('a complete numbered vector grid maps once to the original colours',async()=>{
 const pattern=await extractChart(chart(),engine);
 assert.deepEqual(pattern.cells,[0,0,1,1,0,0,1,1,0,0,1,1,0,0,1,1]);
 assert.deepEqual(pattern.palette.map(c=>[c.dmc,c.count]),[['310',8],['321',8]]);
});

test('mismatched colour counts, missing cells, annotations and image operators reject the entire import',async()=>{
 for(const issue of ['wrongCount','missingCell','annotation','raster']){
  await assert.rejects(extractChart(chart({[issue]:true}),engine),error=>error.code==='unsupportedPdf');
 }
});

test('overlapping grid cells are counted once, and conflicting repeats reject the chart',async()=>{
 const primary=chart();
 const overlap=second=>({numPages:3,getPage:n=>n===1?primary.getPage(1):n===2?second.getPage(1):primary.getPage(2)});
 const extracted=await extractChart(overlap(chart()),engine);
 assert.equal(extracted.cells.length,16);
 assert.equal(extracted.pages.length,2);
 await assert.rejects(extractChart(overlap(chart({reverse:true})),engine),error=>error.code==='unsupportedPdf');
});

function haedPack({conflict=false,hiddenText=false,backstitch=false}={}){
 const vendor='Heaven and Earth Designs',title='Test HAED';
 const operators={...OPS,setTextRenderingMode:38,eoFillStroke:25};
 const swatch=(baseline,color)=>{
  const [fill,shape]=rectangle(37.2,100-(baseline-3.22+4.225),8.45,color);
  shape[1][0]=operators.eoFillStroke;
  return [fill,shape];
 };
 const legend=page([...swatch(30,'#123456'),...swatch(50,'#987654')],[
  text('Symbol',51.6,18),text('A',64.68,29.16,8.97,9.94),text('DMC',137.61,30),text('310',176.08,30),
  text('B',64.68,49.16,8.97,9.94),text('DMC',137.61,50),text('321',176.08,50)
 ]);
 const usageRow=(baseline,dmc,count)=>[
  text('DMC',48.48,baseline),text(dmc,86.85,baseline),text(count,143.02,baseline),
  ...[180,217,261,296,339,383,431,470].map(x=>text(backstitch&&x===296?'1.0':'0',x,baseline))
 ];
 const usage=page([],[
  text('Full',139.92,16),text('Bead',455.4,16),...usageRow(30,'310','81'),...usageRow(50,'321','1')
 ]);
 const panel=(n,glyphs)=>page([[operators.setTextRenderingMode,[hiddenText?3:0]]],[
  text(`Page ${n} ${title}`,36,10),text(glyphs.join(' '),50.76,85.56,6.48*glyphs.length-1.2,5.86)
 ]);
 const pages=[
  page([],[text(vendor,10,10),text(title,10,15),text('Finished Design Size 82 W by 1 H',10,35),text('(This Chart Contains 2 Colors)',10,40)]),
  page([],[]),legend,usage,panel(1,Array(81).fill('A')),panel(2,[conflict?'B':'A','A','A','B'])
 ];
 return extractChart({numPages:pages.length,getPage:async n=>pages[n-1]},{...engine,OPS:operators});
}

test('HAED uses the source legend artwork, validates counts and merges matching margins',async()=>{
 const result=await haedPack();
 assert.deepEqual([result.width,result.height,result.pages.length],[82,1,2]);
 assert.deepEqual(result.cells,[...Array(81).fill(0),1]);
 assert.deepEqual(result.palette.map(({dmc,count})=>[dmc,count]),[['310',81],['321',1]]);
 assert.ok(result.swatches.every(swatch=>swatch.page===3&&swatch.inkOnly));
 for(const issue of ['conflict','hiddenText','backstitch']){
  await assert.rejects(haedPack({[issue]:true}),error=>error.code==='unsupportedPdf');
 }
});

test('unverified PDFs over the existing page limit are rejected before opening a page',async()=>{
 const pdf={numPages:116,getPage(){assert.fail('unexpected page access');}};
 await assert.rejects(extractChart(pdf,engine),error=>error.code==='unsupportedPdf');
});
