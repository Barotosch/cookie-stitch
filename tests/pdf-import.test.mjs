import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractChart,vectorArtwork} from '../public/pdf-import.mjs';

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

test('Artecy Remember imports from the original source file', {skip:!process.env.COOKIE_STITCH_ARTECY_PDF},async()=>{
 // The PDF stays outside the repository and is passed in locally when available.
 globalThis.DOMMatrix ??= class {};
 globalThis.Path2D ??= class {};
 globalThis.ImageData ??= class {};
 const pdfjs=await import('../public/pdf-engine.mjs');
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('../public/pdf-worker.mjs',import.meta.url).href;
 const data=new Uint8Array(await readFile(process.env.COOKIE_STITCH_ARTECY_PDF));
 const task=pdfjs.getDocument({data,verbosity:0});
 try{
  const {width,height,cells,palette,pages,symbolPage}=await extractChart(await task.promise,pdfjs);
  assert.deepEqual([width,height,pages.length,symbolPage],[303,207,15,18]);
  assert.deepEqual(palette.map(c=>[c.dmc,c.count]),[['304',1957],['310',5724],['3842',2038],['3865',2988]]);
  assert.equal(cells.filter(c=>c!==null).length,12707);
  // Cell order reference from the standalone extraction with fixed original-page geometry.
  assert.equal(createHash('sha256').update(JSON.stringify(cells)).digest('hex'),'4b5f703526e66fee208ac466de06b2131b482e5c4c26c8962c1742a2aeea5422');
 }finally{await task.destroy();}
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

test('HAED Gingerbread Cottage matches the full grid from the independent source check', {skip:!process.env.COOKIE_STITCH_HAED_PDF},async()=>{
 globalThis.DOMMatrix ??= class {};
 globalThis.Path2D ??= class {};
 globalThis.ImageData ??= class {};
 const pdfjs=await import('../public/pdf-engine.mjs');
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('../public/pdf-worker.mjs',import.meta.url).href;
 const data=new Uint8Array(await readFile(process.env.COOKIE_STITCH_HAED_PDF));
 const task=pdfjs.getDocument({data,verbosity:0,stopAtErrors:true});
 try{
  const {title,width,height,cells,palette,pages,swatches}=await extractChart(await task.promise,pdfjs);
  assert.equal(title,'Gingerbread Cottage');
  assert.deepEqual([width,height,cells.length,palette.length,pages.length],[650,487,316550,87,54]);
  assert.equal(palette.reduce((total,color)=>total+color.count,0),316550);
  assert.deepEqual([...new Set(swatches.map(swatch=>swatch.page))],[3,4,5]);
  assert.equal(createHash('sha256').update(JSON.stringify(cells)).digest('hex'),'a0e1e671722871490943c68be131d2f00f13a9fe0164e23b927bc0262deb324d');
 }finally{await task.destroy();}
});

test('Fat Quarter Shop Haunted Halloween matches the complete source chart', {skip:!process.env.COOKIE_STITCH_FAT_QUARTER_PDF},async()=>{
 globalThis.DOMMatrix ??= class {};
 globalThis.Path2D ??= class {};
 globalThis.ImageData ??= class {};
 const pdfjs=await import('../public/pdf-engine.mjs');
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('../public/pdf-worker.mjs',import.meta.url).href;
 const data=new Uint8Array(await readFile(process.env.COOKIE_STITCH_FAT_QUARTER_PDF));
 const task=pdfjs.getDocument({data,verbosity:0,stopAtErrors:true});
 try{
  const {title,width,height,cells,palette,pages,backstitches,strandSettings}=await extractChart(await task.promise,pdfjs);
  assert.equal(title,'Haunted Halloween');
  assert.deepEqual(strandSettings,[[3,2]]);
  assert.deepEqual([width,height,pages[0].page],[109,109,6]);
  assert.deepEqual(palette.map(({dmc,count})=>[dmc,count]),[
   ['722',3056],['19',783],['3862',165],['310',2131],['535',363],['B5200',81]
  ]);
  assert.equal(cells.filter(color=>color===null).length,5302);
  assert.equal(createHash('sha256').update(JSON.stringify(cells)).digest('hex'),'38dae5e61bafd6b0e0abba72936668354d9cd7d98f08d89c2b0b9aeae359c466');
  assert.deepEqual(backstitches,[
   {x1:95.195,y1:81,x2:97,y2:81,color:3},
   {x1:95.195,y1:81,x2:97,y2:80,color:3},
   {x1:95.195,y1:81,x2:97,y2:82,color:3},
   {x1:83.806,y1:81,x2:82,y2:81,color:3},
   {x1:83.806,y1:81,x2:82,y2:82,color:3},
   {x1:83.806,y1:81,x2:82,y2:80,color:3},
  ]);
  const pdf=await task.promise,page=await pdf.getPage(6),{OPS}=pdfjs;
  for(const [widthOperator,widthArgs] of [[OPS.setLineWidth,[1.5]],[OPS.setGState,[[['LW',1.5]]]]]){
   const unexpectedOutline={
    rotate:page.rotate,userUnit:page.userUnit,view:page.view,
    getAnnotations:()=>page.getAnnotations(),getTextContent:options=>page.getTextContent(options),cleanup:()=>page.cleanup(),
    async getOperatorList(options){
     const {fnArray,argsArray}=await page.getOperatorList(options);
     return {fnArray:[...fnArray,OPS.save,OPS.setStrokeRGBColor,OPS.setLineWidth,widthOperator,OPS.constructPath,OPS.restore],argsArray:[
      ...argsArray,null,['#2c2e35'],[.12],widthArgs,[OPS.stroke,[[0,61.2,366.92,1,85.9,366.92]],[61.2,366.92,85.9,366.92]],null
     ]};
    }
   };
   await assert.rejects(extractChart({numPages:6,getPage:n=>n===6?unexpectedOutline:pdf.getPage(n)},pdfjs),
    error=>error.code==='unsupportedPdf');
  }
 }finally{await task.destroy();}
});

async function readCb85ReferencePage(pdf,pageNumber,engine,{left,top,right,bottom,x,y,width,height}){
 const page=await pdf.getPage(pageNumber),dx=(right-left)/width,dy=(bottom-top)/height;
 const {paths}=await vectorArtwork(page,engine.OPS,engine.AnnotationMode.DISABLE);
 const {items}=await page.getTextContent({disableNormalization:true});
 const lineInks=new Set(['#0000ff','#00ffff','#ff0000']);
 const segments=new Set();
 for(const {paint,ends,color,width:strokeWidth} of paths){
  if(paint!==engine.OPS.stroke||!lineInks.has(color)||strokeWidth/dx<.18)continue;
  assert.ok(ends,'reference outline must be a straight line');
  const points=[];
  for(let i=0;i<ends.length;i+=2){
   const u=(ends[i]-left)/dx,v=(ends[i+1]-top)/dy;
   const col=Math.round(u*2)/2,row=Math.round(v*2)/2;
   assert.ok(Math.abs(u-col)<.03&&Math.abs(v-row)<.03,'reference line must be on the half-cell lattice');
   points.push([x+col,y+row]);
  }
  points.sort(([x1,y1],[x2,y2])=>x1-x2||y1-y2);
  segments.add(JSON.stringify([...points,color,Math.round(strokeWidth/dx*10)]));
 }
 const cells=Array(width*height).fill(null);
 for(const {str,transform,width:runWidth,height:glyphHeight} of items){
  if(!str?.trim()||Math.abs(glyphHeight/dy-.88)>.02)continue;
  const column=Math.floor((transform[4]-left)/dx),row=Math.floor((page.view[3]-transform[5]-top)/dy);
  const glyphs=str.trim().split(/\s+/);
  assert.ok(row>=0&&row<height&&column>=0&&column+glyphs.length<=width);
  assert.ok(Math.abs(runWidth/dx-glyphs.length+.2)<.06);
  for(const [i,glyph] of glyphs.entries()){
   const index=row*width+column+i;
   assert.equal(cells[index],null);
   assert.equal(Array.from(glyph).length,1);
   cells[index]=glyph;
  }
 }
 page.cleanup();
 return {segments,cells};
}

test('CB85 reference exports agree on cross-stitch cells and backstitches across overlapping pages',{
 skip:!(process.env.COOKIE_STITCH_CB85_TILES_PDF&&process.env.COOKIE_STITCH_CB85_SINGLE_PDF)
},async()=>{
 globalThis.DOMMatrix ??= class {};
 globalThis.Path2D ??= class {};
 globalThis.ImageData ??= class {};
 const pdfjs=await import('../public/pdf-engine.mjs');
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('../public/pdf-worker.mjs',import.meta.url).href;
 const [singleBytes,tileBytes]=await Promise.all([process.env.COOKIE_STITCH_CB85_SINGLE_PDF,process.env.COOKIE_STITCH_CB85_TILES_PDF].map(path=>readFile(path)));
 const tasks=[singleBytes,tileBytes].map(bytes=>pdfjs.getDocument({data:new Uint8Array(bytes),verbosity:0,stopAtErrors:true}));
 try{
  const [single,tiled]=await Promise.all(tasks.map(task=>task.promise));
  assert.deepEqual([single.numPages,tiled.numPages],[4,16]);
  const width=83,height=72;
  // Frames measured in PDF points on the original coloured pages with outlines.
  const expected=await readCb85ReferencePage(single,2,pdfjs,{left:48.48,top:177.96,right:546.48,bottom:609.96,x:0,y:0,width,height});
  const tiles=[
   {left:66,top:193.44,right:528.84,bottom:594.48,x:0,y:0,width:45,height:39},
   {left:86.64,top:193.44,right:508.32,bottom:594.48,x:42,y:0,width:41,height:39},
   {left:66,top:208.8,right:528.84,bottom:579,x:0,y:36,width:45,height:36},
   {left:86.64,top:208.8,right:508.32,bottom:579,x:42,y:36,width:41,height:36},
  ];
  const cells=Array(width*height),segments=new Map();
  for(const [i,area] of tiles.entries()){
   const tile=await readCb85ReferencePage(tiled,i+5,pdfjs,area);
   for(const [index,glyph] of tile.cells.entries()){
    const cell=(area.y+Math.floor(index/area.width))*width+area.x+index%area.width;
    if(cells[cell]!==undefined)assert.equal(cells[cell],glyph,'overlapping glyphs must agree');
    cells[cell]=glyph;
   }
   for(const line of tile.segments)segments.set(line,(segments.get(line)??0)+1);
  }
  assert.deepEqual(cells,expected.cells);
  assert.equal(cells.filter(glyph=>glyph!==null).length,3484);
  assert.deepEqual(new Set(segments.keys()),expected.segments);
  assert.equal(segments.size,610);
  assert.equal([...segments.values()].filter(copies=>copies>1).length,105);
  const lengths=[...segments.keys()].map(line=>{
   const [[x1,y1],[x2,y2]]=JSON.parse(line);
   return Math.hypot(x2-x1,y2-y1);
  });
  assert.equal(lengths.filter(length=>length>0&&length<1).length,10);
 }finally{await Promise.all(tasks.map(task=>task.destroy()));}
});

test('unverified PDFs over the existing page limit are rejected before opening a page',async()=>{
 const pdf={numPages:116,getPage(){assert.fail('unexpected page access');}};
 await assert.rejects(extractChart(pdf,engine),error=>error.code==='unsupportedPdf');
});

test('Pulvis 18ct matches the independently reconstructed DMC grid and printed swatches',{
 skip:!process.env.COOKIE_STITCH_PULVIS_PDF
},async()=>{
 globalThis.DOMMatrix ??= class {};
 globalThis.Path2D ??= class {};
 globalThis.ImageData ??= class {};
 const pdfjs=await import('../public/pdf-engine.mjs');
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('../public/pdf-worker.mjs',import.meta.url).href;
 const data=new Uint8Array(await readFile(process.env.COOKIE_STITCH_PULVIS_PDF));
 const hash=value=>createHash('sha256').update(value).digest('hex');
 const sourceHash=hash(data);
 const task=pdfjs.getDocument({data,verbosity:0,stopAtErrors:true,isOffscreenCanvasSupported:false});
 try{
  const {width,height,cells,palette,pages,swatches,flossUsage}=await extractChart(await task.promise,pdfjs,sourceHash);
  assert.deepEqual([width,height,cells.length,pages.length,palette.length,swatches.length],[507,700,354900,110,56,56]);
  // Reference from original PDF character codes in column-major paint order and the printed key.
  assert.equal(hash(cells.map(i=>palette[i].dmc).join(',')),'55285fa4ee547e4653c3b378cf345c4e1e3becb0384375bb3a4a305916bdc59d');
  assert.equal(hash(palette.map(c=>c.dmc+'='+c.hex).join(',')),'3e1e23d542d827791ff9d1c72049b58ac0112fab802d9f3f9fd8f1d160fc0084');
  const {decimetres,...settings}=flossUsage;
  assert.deepEqual(settings,{fabricCount:18,strands:2,over:1});
  // All 56 DMC/length pairs transcribed from the printed Total column on pages 115–116.
  assert.equal(hash(palette.map((c,i)=>c.dmc+':'+decimetres[i]).sort().join(',')),
   'ac2db013f078fd0825bd62aef506343bae8155dc50b9f3ccc6f73317d3859baa');
 }finally{await task.destroy();}
});
