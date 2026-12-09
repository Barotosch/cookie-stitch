import {AppError} from './i18n.mjs?v=0.4.8';
import {Progress} from './progress.mjs?v=0.4.8';

const threadCode=/^(?:[a-z]{0,2}[0-9]{1,6}|ecru|blanc|white)$/i;
const near=(a,b,tolerance=.16)=>Math.abs(a-b)<=tolerance;
const unsupported=()=>new AppError('unsupportedPdf');

const drawingOperators=['save','restore','transform','setStrokeRGBColor','setFillRGBColor','beginText','dependency','setFont','setTextMatrix','showText','endText','setLineWidth','setFlatness','constructPath','moveText','setLeading','nextLine','setLineCap','setLineJoin'];

async function positionedText(page,disableNormalization=false){
 const {items}=await page.getTextContent({disableNormalization});
 return items.filter(item=>item.str?.trim()).map(item=>({
  value:item.str.trim(),left:item.transform[4],baseline:page.view[3]-item.transform[5],width:item.width,height:item.height
 }));
}

// Work in PDF points, with the origin at the upper left.
async function geometry(page,OPS,annotationMode,haedLegend=false){
 const {fnArray,argsArray}=await page.getOperatorList({annotationMode});
 const rectangles=[],horizontal=[],vertical=[],stack=[];
 let matrix=[1,1,0,0],color='#000000';
 const operators=haedLegend?[...drawingOperators,'setTextRenderingMode','setMiterLimit']:drawingOperators;
 const allowed=new Set(operators.map(name=>OPS[name]));
 for(let i=0;i<fnArray.length;i++){
  const op=fnArray[i],args=argsArray[i];
  if(!allowed.has(op))throw unsupported();
  if(op===OPS.save)stack.push([matrix,color]);
  if(op===OPS.restore){
   if(!stack.length)throw unsupported();
   [matrix,color]=stack.pop();
  }
  if(op===OPS.setFillRGBColor)color=args[0];
  if(op===OPS.transform){
   const [a,b,c,d,e,f]=args,[sx,sy,dx,dy]=matrix;
   if(b||c||a<=0||d===0||(!haedLegend&&d<0))throw unsupported();
   matrix=[sx*a,sy*d,dx+sx*e,dy+sy*f];
  }
  if(op!==OPS.constructPath)continue;
  const [paint,paths,bounds]=args;
  const path=paths?.[0];
  if(!bounds||!path||paths.length!==1)continue;
  const [sx,sy,dx,dy]=matrix;
  const left=bounds[0]*sx+dx,right=bounds[2]*sx+dx;
  const top=page.view[3]-(bounds[sy<0?1:3]*sy+dy),bottom=page.view[3]-(bounds[sy<0?3:1]*sy+dy);
  const width=right-left,height=bottom-top;
  if(paint===OPS.stroke&&path.length===6){
   if(width>=20&&height<.001)horizontal.push([top,left,right]);
   if(height>=20&&width<.001)vertical.push([left,top,bottom]);
  }
  if((paint===OPS.fill||paint===OPS.eoFill||(haedLegend&&paint===OPS.eoFillStroke))&&path.length===13&&path[0]===0&&path[3]===1&&path[6]===1&&path[9]===1&&path[12]===4&&near(width,height)&&width>1&&width<15){
   rectangles.push({left,top,width,height,color});
  }
 }
 if(stack.length)throw unsupported();
 const text=await positionedText(page,haedLegend);
 return {text,rectangles,horizontal,vertical};
}

function legendOf({text,rectangles}){
 const count=text.find(({value})=>/(?:# of colors:|Total)\s*\d+\s+Colors/i.test(value));
 const dimensions=text.find(({value})=>/^Stitch Count:\s*\d+w\s*x\s*\d+h$/i.test(value));
 if(!count||!dimensions||!text.some(({value})=>value==='Color Table (DMC)'))throw unsupported();
 const colors=Number(count.value.match(/\d+/)[0]);
 const [width,height]=dimensions.value.match(/\d+/g).map(Number);
 if(width<1||height<1||width*height>1_000_000||colors<1||colors>105)throw unsupported();
 const swatches=rectangles.filter(rect=>rect.width>11&&rect.width<12&&rect.height>11&&rect.height<12);
 if(swatches.length!==colors)throw unsupported();
 const palette=swatches.map(rect=>{
  const line=text.filter(({left,baseline})=>left>rect.left+rect.width+2&&left<rect.left+80&&baseline>rect.top+5&&baseline<rect.top+12);
  const codes=line.filter(({value,left})=>threadCode.test(value)&&left<rect.left+40);
  const counts=line.filter(({value})=>/^\(\d+ ct\)$/.test(value));
  if(codes.length!==1||counts.length!==1)throw unsupported();
  // Some KG-Chart exports contain a star that PDF.js can extract but cannot paint.
  rect.hasOutlineStar=text.some(({value,left,baseline})=>value==='☆'&&left>rect.left&&left<rect.left+rect.width&&baseline>rect.top&&baseline<rect.top+rect.height);
  return {dmc:codes[0].value,hex:rect.color,count:Number(counts[0].value.match(/\d+/)[0])};
 });
 if(new Set(palette.map(c=>c.dmc.toUpperCase())).size!==colors||new Set(palette.map(c=>c.hex)).size!==colors||palette.reduce((sum,c)=>sum+c.count,0)!==width*height)throw unsupported();
 return {title:text[0].value,width,height,palette,swatches};
}

function gridLines(lines){
 const spans=new Map();
 for(const [position,start,end] of lines){
  const key=`${start.toFixed(2)},${end.toFixed(2)}`;
  if(!spans.has(key))spans.set(key,new Set());
  spans.get(key).add(Number(position.toFixed(2)));
 }
 const linesBySpan=[...spans.entries()].sort((a,b)=>b[1].size-a[1].size);
 if(!linesBySpan.length)throw unsupported();
 const [span,positions]=linesBySpan[0];
 const [start,end]=span.split(',').map(Number);
 const axis=[...positions].sort((a,b)=>a-b), first=axis[0],last=axis.at(-1);
 const pitch=(last-first)/(axis.length-1);
 if(!(pitch>4&&pitch<12)||axis.some((position,i)=>!near(position,first+i*pitch)))throw unsupported();
 return {start,end,first,last,pitch,length:axis.length-1};
}

function axisOrigin(labels,axis,position){
 const mapped=labels.map(label=>({
  number:Number(label.value),index:Math.floor((position(label)-axis.first)/axis.pitch)
 }));
 if(!mapped.some(label=>label.index===0)||!mapped.some(label=>label.index===axis.length-1))throw unsupported();
 const origin=mapped[0].number-mapped[0].index-1;
 if(origin<0||mapped.some(({number,index})=>index<0||index>=axis.length||number-index-1!==origin))throw unsupported();
 return origin;
}

function readTile(data,page,lookup){
 const x=gridLines(data.vertical),y=gridLines(data.horizontal);
 if(!near(x.start,y.first)||!near(x.end,y.last)||!near(y.start,x.first)||!near(y.end,x.last)||!near(x.pitch,y.pitch))throw unsupported();
 const numbers=data.text.filter(({value})=>/^\d{1,4}$/.test(value));
 const col=axisOrigin(numbers.filter(n=>n.baseline<y.first&&n.baseline>y.first-8),x,n=>n.left+n.width/2);
 const row=axisOrigin(numbers.filter(n=>n.left>x.last&&n.left<x.last+8),y,n=>n.baseline-n.height*.3);
 const width=x.length,height=y.length,cells=Array(width*height).fill(-1);
 // The first half-cell rectangle at the upper-left corner is the stitch background.
 for(const rect of data.rectangles){
  if(!near(rect.width,x.pitch/2)||!near(rect.height,y.pitch/2))continue;
  const fx=(rect.left-x.first)/x.pitch,fy=(rect.top-y.first)/y.pitch;
  const cx=Math.round(fx),cy=Math.round(fy);
  if(cx<0||cy<0||cx>=width||cy>=height||!near(fx,cx,.035)||!near(fy,cy,.035))continue;
  const index=cy*width+cx;
  if(cells[index]===-1){
   if(!lookup.has(rect.color))throw unsupported();
   cells[index]=lookup.get(rect.color);
  }
 }
 if(cells.includes(-1))throw unsupported();
 return {area:{page,x:col,y:row,width,height},cells};
}

function placeTile(cells,width,height,{area,cells:tile}){
 if(area.x<0||area.y<0||area.x+area.width>width||area.y+area.height>height)throw unsupported();
 for(let i=0;i<tile.length;i++){
  const index=(area.y+Math.floor(i/area.width))*width+area.x+i%area.width;
  if(cells[index]!==undefined&&cells[index]!==tile[i])throw unsupported();
  cells[index]=tile[i];
 }
}

function verifyChart(cells,palette){
 const counts=Array(palette.length).fill(0);
 for(const cell of cells){
  if(cell===undefined)throw unsupported();
  if(cell!==null)counts[cell]++;
 }
 if(palette.some((color,i)=>color.count!==counts[i]))throw unsupported();
}

async function readKgChart(pdf,readPage,legend){
 const {title,width,height,palette,swatches}=legend;
 const lookup=new Map(palette.map(({hex},i)=>[hex,i]));
 const cells=Array(width*height),pages=[];
 for(let n=1;n<pdf.numPages;n++){
  const tile=readTile(await readPage(n),n,lookup);
  placeTile(cells,width,height,tile);
  pages.push(tile.area);
 }
 verifyChart(cells,palette);
 return {title,width,height,palette,cells,pages,swatches};
}

function threadRows(text,numberX,dmcX){
 return text.filter(item=>item.value==='DMC'&&near(item.left,dmcX)).map(label=>{
  const number=text.find(item=>near(item.left,numberX)&&near(item.baseline,label.baseline)&&threadCode.test(item.value));
  if(!number)throw unsupported();
  return {dmc:number.value,baseline:number.baseline};
 });
}

function artecyLegend(legend,usage){
 const header=legend.text;
 if(!header.some(item=>item.value==='Symbol')||!usage.text.map(item=>item.value).join(' ').includes('Usage Summary'))throw unsupported();
 const counts=new Map(threadRows(usage.text,81.03,48.52).map(({dmc,baseline})=>{
  const item=usage.text.find(item=>near(item.left,132.15)&&near(item.baseline,baseline)&&/^\d+$/.test(item.value));
  if(!item)throw unsupported();
  return [dmc,Number(item.value)];
 }));
 const rows=threadRows(header,176.07,143.55);
 if(!rows.length||rows.length>105||rows.length!==counts.size||new Set(rows.map(row=>row.dmc)).size!==rows.length)throw unsupported();
 const symbols=new Map(),swatches=[],palette=[];
 for(const {dmc,baseline} of rows){
  const glyph=header.find(item=>near(item.left,65.32)&&near(item.baseline,baseline,.6)&&Array.from(item.value).length===1);
  const swatch=legend.rectangles.find(rect=>near(rect.left,37.24)&&near(rect.top+rect.height/2,baseline-2.52,.2));
  if(!glyph||!swatch||symbols.has(glyph.value)||!counts.get(dmc))throw unsupported();
  symbols.set(glyph.value,palette.length);
  palette.push({dmc,hex:swatch.color,count:counts.get(dmc)});
  swatches.push({left:glyph.left-1,top:glyph.baseline-8.7,width:glyph.width+2,height:10.4,color:swatch.color,inkOnly:true});
 }
 return {palette,swatches,symbols};
}

function artecyAxis(lines,pitch){
 const positions=lines.map(line=>line[0]);
 const first=Math.min(...positions),last=Math.max(...positions);
 const length=Math.round((last-first)/pitch);
 if(!Number.isInteger(length)||length<1||!near(last-first,length*pitch,.25))throw unsupported();
 for(let i=0;i<=length;i++)if(!positions.some(position=>near(position,first+i*pitch,.25)))throw unsupported();
 return {first,last,length};
}

function readArtecyTile(data,page,symbols){
 // This export has the same print scale on all pages. Lines are split at shaded repeats.
 const pitch=8.1593,x=artecyAxis(data.vertical,pitch),y=artecyAxis(data.horizontal,pitch);
 const numbers=data.text.filter(({value,height})=>/^\d{1,4}$/.test(value)&&near(height,8));
 const origins=(labels,index)=>{
  const offsets=new Set(labels.map(label=>Number(label.value)-index(label)));
  if(labels.length<2||offsets.size!==1)throw unsupported();
  return offsets.values().next().value;
 };
 const col=origins(numbers.filter(n=>n.baseline<y.first&&n.baseline>y.first-8),n=>Math.round((n.left+n.width/2-x.first)/pitch));
 const row=origins(numbers.filter(n=>n.left<x.first&&n.left>x.first-8),n=>Math.floor((n.baseline-y.first)/pitch));
 const width=x.length,height=y.length,tile=Array(width*height).fill(null);
 for(const {value,left,baseline,width:runWidth} of data.text){
  if(left<x.first||left>=x.last||baseline<=y.first+1||baseline>=y.last)continue;
  const cx=Math.round((left-x.first)/pitch),cy=Math.floor((baseline-y.first)/pitch);
  const glyphs=value.split(/\s+/);
  if(cx+glyphs.length>width||!near(runWidth,(glyphs.length-1)*pitch+7.2,.3))throw unsupported();
  for(const [i,glyph] of glyphs.entries()){
   const index=cy*width+cx+i;
   if(!symbols.has(glyph)||tile[index]!==null)throw unsupported();
   tile[index]=symbols.get(glyph);
  }
 }
 return {area:{page,x:col,y:row,width,height},cells:tile};
}

async function readArtecyChart(pdf,readPage,cover){
 const size=cover.find(line=>/^Completed Size = \d+w X \d+h Stitches$/.test(line));
 if(pdf.numPages<5||!size||!cover.includes('Copyright of Artecy Cross Stitch')||!cover.some(line=>line.endsWith('Only full cross stitches are used in this pattern.')))throw unsupported();
 const instructions=await readPage(2);
 if(instructions.text[0]?.value!=='Pattern Instructions')throw unsupported();
 const [width,height]=size.match(/\d+/g).map(Number);
 const columns=width+2,rows=height+2;
 if(width<1||height<1||columns*rows>1_000_000)throw unsupported();
 const symbolPage=pdf.numPages-1;
 const {palette,swatches,symbols}=artecyLegend(await readPage(symbolPage),await readPage(pdf.numPages));
 const framed=Array(columns*rows),pages=[];
 for(let n=3;n<symbolPage;n++){
  const tile=readArtecyTile(await readPage(n),n,symbols);
  placeTile(framed,columns,rows,tile);
  const area=tile.area,x=Math.max(1,area.x),y=Math.max(1,area.y);
  pages.push({page:n,x:x-1,y:y-1,width:Math.min(width+1,area.x+area.width)-x,height:Math.min(height+1,area.y+area.height)-y});
 }
 verifyChart(framed,palette);
 // Artecy prints a blank one-cell frame outside the dimensions stated on the cover.
 const cells=[];
 for(let y=0;y<rows;y++){
  for(let x=0;x<columns;x++){
   const cell=framed[y*columns+x];
   if(x===0||y===0||x===columns-1||y===rows-1){if(cell!==null)throw unsupported();}
   else cells.push(cell);
  }
 }
 return {title:cover[0],width,height,palette,cells,pages,swatches,symbolPage};
}

function haedLegendRows({text,rectangles},page){
 const labels=text.filter(item=>item.value==='DMC'&&near(item.left,137.61,.4));
 if(!labels.length||!text.some(item=>item.value==='Symbol'))throw unsupported();
 return labels.map(({baseline})=>{
  const number=text.find(item=>near(item.left,176.08,.4)&&near(item.baseline,baseline)&&threadCode.test(item.value));
  const glyph=text.find(item=>near(item.left,64.68,.4)&&near(item.baseline,baseline-.84,.4)&&Array.from(item.value).length===1);
  const swatch=rectangles.find(rect=>near(rect.left,37.2)&&near(rect.top+rect.height/2,baseline-3.22,.35));
  if(!number||!glyph||!swatch)throw unsupported();
  return {
   dmc:number.value,glyph:glyph.value,hex:swatch.color,
   swatch:{page,left:glyph.left-1,top:glyph.baseline-9,width:glyph.width+2,height:11.8,color:swatch.color,inkOnly:true}
  };
 });
}

function haedUsage(text){
 const full=text.find(item=>item.value==='Full'&&near(item.left,139.92));
 const labels=text.filter(item=>item.value==='DMC'&&near(item.left,48.48));
 // The eight numeric columns after Full are other stitch types, through Bead.
 if(!full||!labels.length||!text.some(item=>item.value==='Bead'))throw unsupported();
 return labels.map(({baseline})=>{
  const row=text.filter(item=>near(item.baseline,baseline,.12));
  const number=row.find(item=>near(item.left,86.85)&&threadCode.test(item.value));
  const count=row.find(item=>item.left>133&&item.left<160&&/^\d+$/.test(item.value));
  const other=row.filter(item=>item.left>160&&item.left<482);
  if(!number||!count||other.length!==8||other.some(item=>!/^0(?:\.0+)?$/.test(item.value)))throw unsupported();
  return [number.value,Number(count.value)];
 });
}

function readHaedTile(text,area,symbols){
 const {width,height}=area,pitch=6.48,cells=Array(width*height).fill(-1);
 for(const {value,left,baseline,height:fontHeight,width:runWidth} of text){
  if(!near(fontHeight,5.86,.12))continue;
  const dx=(left-50.76)/pitch,dy=(baseline-85.56)/pitch;
  const col=Math.round(dx),row=Math.round(dy),glyphs=value.split(/\s+/);
  if(!near(dx,col,.04)||!near(dy,row,.04)||col<0||row<0||col+glyphs.length>width||row>=height
   ||!near(runWidth,glyphs.length*pitch-1.2,.32))throw unsupported();
  for(const [i,glyph] of glyphs.entries()){
   const index=row*width+col+i;
   if(!symbols.has(glyph)||cells[index]!==-1)throw unsupported();
   cells[index]=symbols.get(glyph);
  }
 }
 if(cells.includes(-1))throw unsupported();
 return {area,cells};
}

async function readHaedChart(pdf,openPage,engine,cover){
 const size=cover.find(line=>/^Finished Design Size \d+ W by \d+ H\b/i.test(line));
 const colorCount=cover.find(line=>/^\(This Chart Contains \d+ Colors\)$/i.test(line));
 if(!size||!colorCount)throw unsupported();
 const [width,height]=size.match(/\d+/g).slice(0,2).map(Number);
 const colors=Number(colorCount.match(/\d+/)[0]),title=cover[1];
 if(!title||width<1||height<1||width*height>1_000_000||colors<1||colors>105)throw unsupported();

 // This chart pack has 3 repeated stitches between 81×99 panels.
 const stepX=78,stepY=96,overlap=3;
 const columns=Math.max(1,Math.ceil((width-overlap)/stepX)),rows=Math.max(1,Math.ceil((height-overlap)/stepY));
 const firstTile=pdf.numPages-rows*columns+1;
 if(firstTile<5)throw unsupported();

 const {OPS,AnnotationMode}=engine;
 const legend=[],usage=new Map();
 for(let page=3;page<firstTile;page++){
  const sheet=await openPage(page);
  try{
   if(usage.size||legend.length===colors){
    const text=await positionedText(sheet,true);
    for(const [dmc,count] of haedUsage(text)){
     if(usage.has(dmc)||count<1)throw unsupported();
     usage.set(dmc,count);
    }
   }else{
    const data=await geometry(sheet,OPS,AnnotationMode.DISABLE,true);
    legend.push(...haedLegendRows(data,page));
   }
  }finally{sheet.cleanup();}
 }
 if(legend.length!==colors||usage.size!==colors||new Set(legend.map(row=>row.dmc)).size!==colors
  ||new Set(legend.map(row=>row.glyph)).size!==colors)throw unsupported();
 const symbols=new Map(legend.map(({glyph},i)=>[glyph,i]));
 const palette=legend.map(({dmc,hex})=>({dmc,hex,count:usage.get(dmc)}));
 const swatches=legend.map(row=>row.swatch),cells=Array(width*height),pages=[];
 const allowed=new Set([...drawingOperators,'setTextRenderingMode','setMiterLimit'].map(name=>OPS[name]));
 for(let page=firstTile;page<=pdf.numPages;page++){
  const sheet=await openPage(page);
  let text;
  try{
   const {fnArray,argsArray}=await sheet.getOperatorList({annotationMode:AnnotationMode.DISABLE});
   if(fnArray.some((op,i)=>!allowed.has(op)||(op===OPS.setTextRenderingMode&&argsArray[i][0]!==0)))throw unsupported();
   text=await positionedText(sheet,true);
  }finally{sheet.cleanup();}
  const panel=page-firstTile;
  if(text[0]?.value!==`Page ${panel+1} ${title}`)throw unsupported();
  const x=panel%columns*stepX,y=Math.floor(panel/columns)*stepY;
  const area={page,x,y,width:Math.min(stepX+overlap,width-x),height:Math.min(stepY+overlap,height-y)};
  placeTile(cells,width,height,readHaedTile(text,area,symbols));
  pages.push(area);
 }
 verifyChart(cells,palette);
 return {title,width,height,palette,cells,pages,swatches};
}

// These digital charts draw symbols as paths, with a white rectangle behind each stitch.
export async function vectorArtwork(page,OPS,annotationMode){
 const {fnArray,argsArray}=await page.getOperatorList({annotationMode});
 const stack=[],paths=[],images=[];
 let matrix=[1,0,0,-1,0,page.view[3]],fill='#000000',stroke='#000000',lineWidth=1;
 const point=(x,y)=>[matrix[0]*x+matrix[2]*y+matrix[4],matrix[1]*x+matrix[3]*y+matrix[5]];
 const bounds=([x,y,right,bottom])=>{
  const points=[point(x,y),point(right,y),point(x,bottom),point(right,bottom)];
  return [Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),
   Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];
 };
 function transform([a,b,c,d,e,f]){
  const [u,v,w,z,x,y]=matrix;
  matrix=[u*a+w*b,v*a+z*b,u*c+w*d,v*c+z*d,u*e+w*f+x,v*e+z*f+y];
 }
 const imageOps=new Set(['paintImageXObject','paintInlineImageXObject','paintImageMaskXObject','paintSolidColorImageMask',
  'paintInlineImageXObjectGroup','paintImageMaskXObjectGroup','paintImageXObjectRepeat','paintImageMaskXObjectRepeat'].map(name=>OPS[name]));
 for(let i=0;i<fnArray.length;i++){
  const op=fnArray[i],args=argsArray[i];
  if(op===OPS.save||op===OPS.paintFormXObjectBegin)stack.push([matrix,fill,stroke,lineWidth]);
  if(op===OPS.restore||op===OPS.paintFormXObjectEnd){
   if(!stack.length)throw unsupported();
   [matrix,fill,stroke,lineWidth]=stack.pop();
  }
  if(op===OPS.transform)transform(args);
  if(op===OPS.paintFormXObjectBegin&&args[0])transform(args[0]);
  if(op===OPS.setFillRGBColor)fill=args[0];
  if(op===OPS.setStrokeRGBColor)stroke=args[0];
  if(op===OPS.setLineWidth)lineWidth=args[0];
  if(op===OPS.setGState){
   const width=args[0].find(([key])=>key==='LW');
   if(width)lineWidth=width[1];
  }
  if(imageOps.has(op))images.push(bounds([0,0,1,1]));
  if(op!==OPS.constructPath||args[0]===OPS.endPath)continue;
  const [paint,shapes,box]=args,shape=shapes?.length===1?shapes[0]:null;
  if(!box||!shape)throw unsupported();
  const [a,b,c,d]=matrix;
  const upright=a>0&&d<0&&near(a,-d,a*.01)&&near(b,0,.00001)&&near(c,0,.00001);
  paths.push({paint,color:paint===OPS.stroke?stroke:fill,box:bounds(box),shape,upright,width:lineWidth*Math.hypot(a,b),
   ends:shape.length===6&&shape[0]===0&&shape[3]===1?[...point(shape[1],shape[2]),...point(shape[4],shape[5])]:null});
 }
 if(stack.length)throw unsupported();
 return {paths,images};
}

const intersects=([x,y,r,b],[a,c,s,d])=>x<s&&r>a&&y<d&&b>c;
const insideBox=(box,[x,y,r,b],margin=0)=>box[0]>=x-margin&&box[1]>=y-margin&&box[2]<=r+margin&&box[3]<=b+margin;
const rectanglePath=({shape})=>shape.length===13&&shape[0]===0&&shape[3]===1&&shape[6]===1&&shape[9]===1&&shape[12]===4;
const boxSize=([x,y,r,b])=>[r-x,b-y];

function vectorSymbolMatches(candidate,reference,scale){
 if(!candidate.upright||!reference.upright||candidate.paint!==reference.paint||candidate.color!==reference.color)return false;
 if(!boxSize(candidate.box).every((value,i)=>near(value,boxSize(reference.box)[i]*scale,.035)))return false;
 const length=Math.min(candidate.shape.length,reference.shape.length);
 for(let i=0;i<length;){
  const command=reference.shape[i];
  if(command!==candidate.shape[i++])return false;
  const size=[2,2,6,4,0][command];
  if(size===undefined||i+size>length)return false;
  for(const end=i+size;i<end;i++)if(!near(candidate.shape[i],reference.shape[i]*scale,.012))return false;
 }
 // Filling implicitly closes a subpath in PDF.
 const longer=candidate.shape.length>reference.shape.length?candidate.shape:reference.shape;
 return longer.length===length||(longer.length===length+1&&longer[length]===4);

}

async function readFatQuarterChart(pdf,openPage,{OPS,AnnotationMode},cover){
 const publisher='FAT QUARTER SHOP EXCLUSIVE STITCH ALONG';
 const dimensionLabel=cover.find(item=>item.value==='Stitch Count');
 const dimensions=cover.find(item=>item.left>dimensionLabel?.left&&near(item.baseline,dimensionLabel.baseline)
  &&/^\d+w\s*x\s*\d+h$/i.test(item.value));
 const hashtag=cover.find(item=>/^#[A-Za-z][A-Za-z0-9]*SAL$/.test(item.value));
 const symbolsHeader=cover.find(item=>item.value==='Symbols'),dmcHeader=cover.find(item=>item.value==='DMC');
 if(!dimensions||!hashtag||!symbolsHeader||!dmcHeader||!cover.some(item=>item.value===publisher)
  ||!cover.some(item=>item.value==='Classic Colorworks'&&near(item.baseline,symbolsHeader.baseline)))throw unsupported();
 const [width,height]=dimensions.value.match(/\d+/g).map(Number);
 if(width<2||height<2||width*height>1_000_000)throw unsupported();
 const dmcCenter=dmcHeader.left+dmcHeader.width/2;
 const rows=cover.filter(item=>item.baseline>symbolsHeader.baseline&&threadCode.test(item.value)
  &&near(item.left+item.width/2,dmcCenter,1)).sort((a,b)=>a.baseline-b.baseline);
 if(!rows.length||rows.length>105||new Set(rows.map(row=>row.value.toUpperCase())).size!==rows.length)throw unsupported();

 const legendPage=await openPage(1);
 let legend;
 try{legend=await vectorArtwork(legendPage,OPS,AnnotationMode.DISABLE);}
 finally{legendPage.cleanup();}
 const whiteTile=path=>path.paint===OPS.fill&&path.color==='#ffffff'&&rectanglePath(path);
 const palette=[],swatches=[],references=[];
 let backstitchColor=-1;
 for(const row of rows){
  const center=symbolsHeader.left+symbolsHeader.width/2;
  const side=Math.min(18,(rows[1]?.baseline-rows[0].baseline||22.5)*.8);
  const box=[center-side/2,row.baseline-side*.69,center+side/2,row.baseline+side*.31];
  const ink=legend.paths.filter(path=>insideBox(path.box,box)&&!whiteTile(path));
  const colorName=cover.find(item=>item.left<symbolsHeader.left&&near(item.baseline,row.baseline));
  if(!colorName||!ink.length||ink.length>4||ink.some(path=>path.paint!==OPS.fill&&!path.ends))throw unsupported();
  if(colorName.value.endsWith('*')){
   if(backstitchColor!==-1||!/^Black\s*\*$/i.test(colorName.value)
    ||!cover.some(item=>/^Backstitch is illustrated as a straight line\./i.test(item.value)))throw unsupported();
   backstitchColor=palette.length;
  }
  const hex=/^white$/i.test(colorName.value)?'#ffffff':ink.at(-1).color;
  references.push({ink,side});
  swatches.push({page:1,left:box[0],top:box[1],width:side,height:side,color:hex,inkOnly:true,coloredInk:true});
  palette.push({dmc:row.value,hex,count:0});
 }

 const page=await openPage(pdf.numPages);
 const pageNumberMatches=(items,n)=>{
  const of=items.find(item=>item.value==='of'&&item.left<page.view[2]*.12&&item.baseline>page.view[3]*.9);
  return of&&items.some(item=>item.value===String(n)&&item.left<of.left&&near(item.baseline,of.baseline))
   &&items.some(item=>item.value===String(pdf.numPages)&&item.left>of.left&&item.left<page.view[2]*.15&&near(item.baseline,of.baseline));
 };
 let artwork,pageText;
 try{
  artwork=await vectorArtwork(page,OPS,AnnotationMode.DISABLE);
  pageText=await positionedText(page,true);
 }finally{page.cleanup();}
 if(!pageNumberMatches(cover,1)||!pageNumberMatches(pageText,pdf.numPages)
  ||!pageText.some(item=>item.value===publisher)||!pageText.some(item=>item.value===hashtag.value))throw unsupported();
 const frames=artwork.paths.filter(path=>{
  const [w,h]=boxSize(path.box);
  return path.paint===OPS.stroke&&rectanglePath(path)&&w>=width*2&&h>=height*2&&near(w/width,h/height,.02);
 });
 if(frames.length!==1)throw unsupported();
 const frame=frames[0], [left,top,right,bottom]=frame.box,sx=(right-left)/width,sy=(bottom-top)/height;
 if(artwork.images.some(box=>intersects(box,frame.box))||pageText.some(item=>intersects(
  [item.left,item.baseline-item.height,item.left+item.width,item.baseline],frame.box)))throw unsupported();
 const coordinates=([x,y])=>[(x-left)/sx,(y-top)/sy];
 const nearInteger=value=>near(value,Math.round(value),.04);
 const grid=[new Set([0,width]),new Set([0,height])];
 const layers=new Map(),backstitches=[];
 for(const path of artwork.paths){
  if(path===frame||!intersects(path.box,frame.box))continue;
  if(!insideBox(path.box,frame.box,.05))throw unsupported();
  const [x,y]=coordinates(path.box),[r,b]=coordinates(path.box.slice(2));
  const [column,row]=[Math.floor((x+r)/2),Math.floor((y+b)/2)];
  const cell=row*width+column;
  // The printed grid is thin even at its major divisions. Heavier strokes on
  // a grid coordinate still need to be classified as artwork.
  if(path.paint===OPS.stroke&&path.color===frame.color&&path.width<Math.min(sx,sy)*.2){
   const axis=near(x,r,.001)?0:near(y,b,.001)?1:-1;
   const line=[x,y][axis];
   if(axis!==-1&&nearInteger(line)){
    grid[axis].add(Math.round(line));
    continue;
   }
  }
  if(whiteTile(path)&&[x,y,r,b].every(nearInteger)&&Math.round(r-x)===1&&Math.round(b-y)===1){
   if(!layers.has(cell))layers.set(cell,[]);
   layers.get(cell).push([]);
  }else if(path.paint===OPS.stroke&&path.ends&&path.upright&&path.width>Math.min(sx,sy)*.25
   &&backstitchColor!==-1&&path.color==='#43454b'){
   const [x1,y1,x2,y2]=[...coordinates(path.ends),...coordinates(path.ends.slice(2))].map(v=>Math.round(v*1000)/1000);
   if(x1===x2&&y1===y2)throw unsupported();
   backstitches.push({x1,y1,x2,y2,color:backstitchColor});
  }else{
   if(!layers.has(cell)||!insideBox([x,y,r,b],[column,row,column+1,row+1]))throw unsupported();
   layers.get(cell).at(-1).push(path);
  }
 }
 if(grid[0].size!==width+1||grid[1].size!==height+1||backstitches.length>10_000
  ||Boolean(backstitches.length)!==(backstitchColor!==-1))throw unsupported();
 const cells=Array(width*height).fill(null);
 for(const [cell,paints] of layers){
  let stitch=-1;
  for(const paths of paints){
   const matches=references.flatMap(({ink,side},index)=>ink.length===paths.length
    &&ink.every((ref,i)=>vectorSymbolMatches(paths[i],ref,sx/side))?[index]:[]);
   if(matches.length!==1||(stitch!==-1&&matches[0]!==stitch))throw unsupported();
   stitch=matches[0];
  }
  cells[cell]=stitch;
  palette[stitch].count++;
 }
 if(palette.some(color=>!color.count))throw unsupported();
 const title=hashtag.value.slice(1,-3).replace(/([a-z0-9])([A-Z])/g,'$1 $2');
 const whiskerNote=cover.map(item=>item.value).find(line=>/^Backstitch is illustrated as a straight line\. Use two strands for the Cat Whiskers\.$/i.test(line));
 const strandSettings=title==='Haunted Halloween'&&backstitches.length&&whiskerNote?[[backstitchColor,2]]:[];
 return {title,width,height,palette,cells,pages:[{page:pdf.numPages,x:0,y:0,width,height}],swatches,
  sourceFrame:frame.box,strandSettings,...(backstitches.length?{backstitches}:{})};
}

// The checked 18ct edition prints 110 overlapping panels and a two-column key.
// Scope this layout (and its page-limit exception) to the verified original.
const pulvis18Hash='8fc75b5a00cafcefad32b06db23f8c9305188cef347fa43900732d264f278b89';

async function pulvisLegend(page,OPS,usage){
 const text=await positionedText(page,true);
 const glyphs=text.filter(item=>near(item.left,73.5)||near(item.left,339.75));
 const {fnArray,argsArray}=await page.getOperatorList();
 const images=argsArray.filter((_,i)=>fnArray[i]===OPS.paintImageXObject);
 if(glyphs.length!==56||images.length!==glyphs.length||usage.size!==glyphs.length)throw unsupported();
 const symbols=new Map(),swatches=[],palette=[];
 // This key paints one solid RGB image per floss, in the same row/column order as the symbols.
 for(const [i,glyph] of glyphs.entries()){
  const number=text.find(item=>near(item.baseline,glyph.baseline+3)&&item.left>glyph.left+20&&item.left<glyph.left+40&&threadCode.test(item.value));
  if(!number||!usage.has(number.value)||symbols.has(glyph.value))throw unsupported();
  const image=await new Promise(resolve=>page.objs.get(images[i][0],resolve));
  if(image?.kind!==2||image.data?.length!==90*45*3)throw unsupported();
  const rgb=image.data.subarray(0,3);
  if(!image.data.every((byte,j)=>byte===rgb[j%3]))throw unsupported();
  const hex='#'+Array.from(rgb,byte=>byte.toString(16).padStart(2,'0')).join('');
  palette.push({dmc:number.value,hex,count:usage.get(number.value).count});
  symbols.set(glyph.value,i);
  swatches.push({page:114,left:glyph.left-1.5,top:glyph.baseline-7.5,width:12,height:12,color:hex,inkOnly:true});
 }
 return {symbols,swatches,palette};
}

async function readPulvisChart(openPage,OPS){
 const readText=async n=>{
  const page=await openPage(n);
  try{return await positionedText(page,true);}
  finally{page.cleanup();}
 };
 const usage=new Map();
 for(const n of [115,116]){
  const text=await readText(n);
  for(const thread of text.filter(item=>near(item.left,93.09)&&threadCode.test(item.value))){
   const row=text.filter(item=>near(item.baseline,thread.baseline));
   const count=row.find(item=>item.left>245&&item.left<280&&/^\d+$/.test(item.value));
   const totals=row.filter(item=>item.left>470&&item.left<500&&/^\d+\.\d$/.test(item.value));
   const fullLength=row.find(item=>item.left>350&&item.left<395&&/^\d+\.\d$/.test(item.value));
   if(!count||totals.length!==1||totals[0].value!==fullLength?.value||usage.has(thread.value)
    ||!row.some(item=>near(item.left,340.38)&&item.value==='0')
    ||!row.some(item=>near(item.left,419.37)&&item.value==='0.0'))throw unsupported();
   usage.set(thread.value,{count:Number(count.value),decimetres:Number(totals[0].value.replace('.',''))});
  }
 }
 const key=await openPage(114);
 let legend;
 try{legend=await pulvisLegend(key,OPS,usage);}
 finally{key.cleanup();}
 const {symbols,palette,swatches}=legend,width=507,height=700,cells=Array(width*height),pages=[];
 for(let panel=0;panel<110;panel++){
  const page=panel+2,text=await readText(page);
  const x=panel%10*51,y=Math.floor(panel/10)*66;
  const area={page,x,y,width:Math.min(54,width-x),height:Math.min(69,height-y)};
  const tile=Array(area.width*area.height).fill(-1);
  if(!text.some(item=>item.value==='Page '+(panel+1)))throw unsupported();
  for(const item of text.filter(item=>near(item.height,8.16))){
   const col=Math.round((item.left-20.4)/(72/7)),row=Math.round((item.baseline-62.8)/(72/7));
   const index=row*area.width+col;
   if(col<0||col>=area.width||row<0||row>=area.height||tile[index]!==-1||!symbols.has(item.value))throw unsupported();
   tile[index]=symbols.get(item.value);
  }
  if(tile.includes(-1))throw unsupported();
  placeTile(cells,width,height,{area,cells:tile});
  pages.push(area);
 }
 verifyChart(cells,palette);
 // The key prints horizontal table rules against several glyphs. Render its text in isolation.
 const symbolFilter=(index,list)=>list.fnArray[index]!==OPS.constructPath&&list.fnArray[index]!==OPS.paintImageXObject;
 const flossUsage={fabricCount:18,strands:2,over:1,decimetres:palette.map(colour=>usage.get(colour.dmc).decimetres)};
 return {title:'Pulvis (2 over 1)',width,height,palette,cells,pages,swatches,symbolFilter,flossUsage};
}

export async function extractChart(pdf,{OPS,AnnotationMode},sourceHash){
 const openPage=async n=>{
  const page=await pdf.getPage(n);
  if(page.rotate!==0||page.userUnit!==1||page.view[0]!==0||page.view[1]!==0||page.view[2]>900||page.view[3]>900||(await page.getAnnotations()).length)throw unsupported();
  return page;
 };
 if(sourceHash===pulvis18Hash&&pdf.numPages===116)return readPulvisChart(openPage,OPS);
 if(pdf.numPages<2||pdf.numPages>100)throw unsupported();
 const readPage=async n=>{
  const page=await openPage(n);
  try{return await geometry(page,OPS,AnnotationMode.DISABLE);}
  finally{page.cleanup();}
 };
 let legend;
 try{legend=legendOf(await readPage(pdf.numPages));}
 catch(error){
  if(error.code!=='unsupportedPdf')throw error;
  const first=await openPage(1);
  let coverText;
  try{coverText=await positionedText(first,true);}
  finally{first.cleanup();}
  const cover=coverText.map(item=>item.value);
  if(cover.includes('FAT QUARTER SHOP EXCLUSIVE STITCH ALONG'))return readFatQuarterChart(pdf,openPage,{OPS,AnnotationMode},coverText);
  if(cover[0]==='Heaven and Earth Designs')return readHaedChart(pdf,openPage,{OPS,AnnotationMode},cover);
  return readArtecyChart(pdf,readPage,cover);
 }
 return readKgChart(pdf,readPage,legend);
}

function canvas(width,height){
 const element=document.createElement('canvas');
 element.width=width;
 element.height=height;
 return element;
}

function verifySymbol(context,x,y,hex){
 const data=context.getImageData(x+2,y+2,44,44).data;
 const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
 let same=0,contrast=0;
 for(let i=0;i<data.length;i+=4){
  const difference=Math.max(Math.abs(rgb[0]-data[i]),Math.abs(rgb[1]-data[i+1]),Math.abs(rgb[2]-data[i+2]));
  if(difference<12)same++;
  if(difference>55)contrast++;
 }
 return {background:same>=32,visible:contrast>=8};
}

function colorizeInk(context,x,y,hex,coloredInk){
 const image=context.getImageData(x,y,48,48),{data}=image;
 const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
 const ink=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]<135?255:0;
 let painted=0;
 for(let i=0;i<data.length;i+=4){
  const opacity=1-(coloredInk?Math.min(data[i],data[i+1],data[i+2]):data[i])/255;
  if(opacity>.3)painted++;
  for(let channel=0;channel<3;channel++)data[i+channel]=rgb[channel]+(ink-rgb[channel])*opacity;
 }
 if(painted<8||painted>data.length/8)throw unsupported();
 context.putImageData(image,x,y);
}

async function drawSymbols(pdf,swatches,defaultPage,annotationMode,operationsFilter){
 const scale=4,atlas=canvas(720,336),context=atlas.getContext('2d'),byPage=new Map();
 for(const [index,rect] of swatches.entries()){
  const n=rect.page??defaultPage;
  if(!byPage.has(n))byPage.set(n,[]);
  byPage.get(n).push([index,rect]);
 }
 for(const [n,tiles] of byPage){
  const page=await pdf.getPage(n),viewport=page.getViewport({scale});
  const sheet=canvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
  try{
   await page.render({canvas:sheet,viewport,annotationMode,operationsFilter}).promise;
   for(const [i,rect] of tiles){
    const x=(i%15)*48,y=Math.floor(i/15)*48;
    context.drawImage(sheet,Math.round(rect.left*scale),Math.round(rect.top*scale),Math.round(rect.width*scale),Math.round(rect.height*scale),x,y,48,48);
    if(rect.inkOnly){
     colorizeInk(context,x,y,rect.color,rect.coloredInk);
     continue;
    }
    const {background,visible}=verifySymbol(context,x,y,rect.color);
    if(!background||(!visible&&!rect.hasOutlineStar))throw unsupported();
    if(!visible){
     context.fillStyle='#000000';
     context.font='32px sans-serif';
     context.textAlign='center';
     context.textBaseline='middle';
     context.fillText('☆',x+24,y+24);
     if(!verifySymbol(context,x,y,rect.color).visible)throw unsupported();
    }
   }
  }finally{
   sheet.width=sheet.height=0;
   page.cleanup();
  }
 }
 return atlas.toDataURL();
}

function nearBackstitch(x,y,{x1,y1,x2,y2}){
 const dx=x2-x1,dy=y2-y1;
 const offset=Math.max(0,Math.min(1,((x-x1)*dx+(y-y1)*dy)/(dx*dx+dy*dy)));
 return Math.hypot(x-x1-offset*dx,y-y1-offset*dy)<.24;
}

// Check rendered ink against the vector extraction. Clipping and invisible paths can
// otherwise make a cell look empty even when its operators match a legend symbol.
async function verifyVisibleGrid(pdf,chart,frame,annotationMode){
 const {width,height,cells,pages,backstitches=[]}=chart;
 const page=await pdf.getPage(pages[0].page);
 const full=page.getViewport({scale:1});
 const scale=Math.min(5,2600/Math.max(full.width,full.height));
 const [left,top,right,bottom]=frame;
 const viewport=page.getViewport({scale,offsetX:-left*scale,offsetY:-top*scale});
 const sheet=canvas(Math.ceil((right-left)*scale),Math.ceil((bottom-top)*scale));
 const pitchX=(right-left)*scale/width,pitchY=(bottom-top)*scale/height;
 try{
  await page.render({canvas:sheet,viewport,annotationMode}).promise;
  const context=sheet.getContext('2d'),{data}=context.getImageData(0,0,sheet.width,sheet.height);
  const darkness=(x,y)=>{
   const column=Math.floor(x*pitchX),row=Math.floor(y*pitchY);
   if(column<0||column>=sheet.width||row<0||row>=sheet.height)throw unsupported();
   const offset=(row*sheet.width+column)*4;
   return (255-Math.min(data[offset],data[offset+1],data[offset+2]))/255;
  };
  for(const {x1,y1,x2,y2} of backstitches){
   const dx=x2-x1,dy=y2-y1,length=Math.hypot(dx,dy);
   const offsetX=-dy/length*.1,offsetY=dx/length*.1;
   // Sample both sides of the stroke so a thin grid line cannot by itself
   // validate a clipped outline that happens to follow the grid.
   const samples=Math.max(10,Math.ceil(Math.hypot(dx*pitchX,dy*pitchY)));
   for(let i=0;i<samples;i++){
    const t=(i+.5)/samples;
    const x=x1+t*dx,y=y1+t*dy;
    if(darkness(x+offsetX,y+offsetY)<.35||darkness(x-offsetX,y-offsetY)<.35)throw unsupported();
   }
  }
  for(let i=0;i<cells.length;i++){
   const column=i%width,row=Math.floor(i/width);
   const nearby=backstitches.filter(line=>column+1.24>Math.min(line.x1,line.x2)&&column-.24<Math.max(line.x1,line.x2)
    &&row+1.24>Math.min(line.y1,line.y2)&&row-.24<Math.max(line.y1,line.y2));
   let energy=0,samples=0;
   // Stay inside the cell so the printed grid lines do not count as stitch ink.
   for(let r=0;r<9;r++)for(let c=0;c<9;c++){
    const x=column+.18+c*.08,y=row+.18+r*.08;
    if(nearby.some(line=>nearBackstitch(x,y,line)))continue;
    energy+=darkness(x,y)**2;
    samples++;
   }
   if(!samples||(energy/samples>.018)!==(cells[i]!==null))throw unsupported();
  }
 }finally{
  sheet.width=sheet.height=0;
  page.cleanup();
 }
}

function drawOverview({width,height,cells,palette,backstitches}){
 const preview=canvas(width,height),context=preview.getContext('2d');
 const image=context.createImageData(width,height);
 const colors=palette.map(({hex})=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
 for(const [i,color] of cells.entries())image.data.set(color===null?[255,250,241,255]:[...colors[color],255],i*4);
 context.putImageData(image,0,0);
 const overview=canvas(512,900),target=overview.getContext('2d');
 target.imageSmoothingEnabled=false;
 target.drawImage(preview,0,0,512,900);
 for(const {x1,y1,x2,y2,color} of backstitches??[]){
  target.lineWidth=2;
  target.strokeStyle=palette[color].hex;
  target.beginPath();
  target.moveTo(x1*512/width,y1*900/height);
  target.lineTo(x2*512/width,y2*900/height);
  target.stroke();
 }
 return overview.toDataURL();
}

export async function readChartPdf(file){
 const engine=await import('./pdf-engine.mjs?v=0.4.8');
 engine.GlobalWorkerOptions.workerSrc=new URL('./pdf-worker.mjs?v=0.4.8',import.meta.url).href;
 const data=new Uint8Array(await file.arrayBuffer());
 if(new TextDecoder().decode(data.subarray(0,5))!=='%PDF-')throw unsupported();
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
 const sourceHash=Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
 const task=engine.getDocument({data,...(sourceHash===pulvis18Hash?{isOffscreenCanvasSupported:false}:{}),stopAtErrors:true,useWasm:false,useWorkerFetch:true,wasmUrl:new URL('./',import.meta.url).href,disableFontFace:true,maxImageSize:4_000_000});
 try{
  const pdf=await task.promise;
  const {swatches,symbolFilter,symbolPage=pdf.numPages,sourceFrame,strandSettings=[],flossUsage,...chart}=await extractChart(pdf,engine,sourceHash);
  const pattern={...chart,id:'pdf-'+sourceHash,sourceHash,sourceName:file.name.slice(0,255)};
  if(sourceFrame)await verifyVisibleGrid(pdf,chart,sourceFrame,engine.AnnotationMode.DISABLE);
  const symbols=await drawSymbols(pdf,swatches,symbolPage,engine.AnnotationMode.DISABLE,symbolFilter);
  const initialProgress=new Progress(pattern).backup();
  if(strandSettings.length)initialProgress.backstitchStrands=strandSettings;
  return {app:'cookie-stitch-project',version:chart.backstitches?3:chart.cells.includes(null)?2:1,pattern,symbols,overview:drawOverview(pattern),progress:initialProgress,...(flossUsage?{flossUsage}:{})};
 }catch{throw unsupported();}
 finally{await task.destroy();}
}
