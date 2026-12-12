import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractChart,vectorArtwork} from '../public/pdf-import.mjs';

let pdfjs;
test.before(async()=>{
 if(!Object.keys(process.env).some(k=>/^COOKIE_STITCH_.*_PDF$/.test(k)&&process.env[k]))return;
 globalThis.DOMMatrix ??= class {};
 globalThis.Path2D ??= class {};
 globalThis.ImageData ??= class {};
 pdfjs=await import('../public/pdf-engine.mjs');
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('../public/pdf-worker.mjs',import.meta.url).href;
});

test('Artecy Remember imports from the original source file', {skip:!process.env.COOKIE_STITCH_ARTECY_PDF},async()=>{
 // The PDF stays outside the repository and is passed in locally when available.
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


test('HAED Gingerbread Cottage matches the full grid from the independent source check', {skip:!process.env.COOKIE_STITCH_HAED_PDF},async()=>{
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


test('Pulvis 18ct matches the independently reconstructed DMC grid and printed swatches',{
 skip:!process.env.COOKIE_STITCH_PULVIS_PDF
},async()=>{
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
