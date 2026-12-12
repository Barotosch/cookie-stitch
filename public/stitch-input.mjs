// Match the canvas clip, including its two 24px rulers.
export function visibleCell(point,pattern,view,width,height){
 const {x,y}=point;
 if(x<24||y<24||x>=width||y>=height)return null;
 const col=Math.floor((x-view.x)/view.size),row=Math.floor((y-view.y)/view.size);
 if(col<0||col>=pattern.width||row<0||row>=pattern.height)return null;
 return {x:col,y:row,index:row*pattern.width+col};
}

// Pointer capture can deliver a final point far outside the visible chart.
// Finish at the first crossed edge, then break the line until re-entry.
function exitPoint(from,to,pattern,view,width,height){
 const dx=to.x-from.x,dy=to.y-from.y;
 const left=Math.max(24,view.x),top=Math.max(24,view.y);
 const right=Math.min(width,view.x+pattern.width*view.size);
 const bottom=Math.min(height,view.y+pattern.height*view.size);
 const tx=dx===0?Infinity:((dx>0?right:left)-from.x)/dx;
 const ty=dy===0?Infinity:((dy>0?bottom:top)-from.y)/dy;
 const t=Math.max(0,Math.min(1,tx,ty)-1e-8);
 return {x:from.x+t*dx,y:from.y+t*dy};
}

export function paintStroke(progress,tool,color,view,width,height){
 if(tool!=='done'&&tool!=='erase')throw new Error('Invalid stitch tool');
 const state=tool==='done'?2:0,pattern=progress.pattern;
 const cell=point=>visibleCell(point,pattern,view,width,height);
 let previous=null;
 progress.begin();
 return point=>{
  const current=cell(point);
  const a=previous?cell(previous):current;
  const b=current??(previous&&cell(exitPoint(previous,point,pattern,view,width,height)));
  previous=current?point:null;
  if(!a||!b)return;
  const dx=b.x-a.x,dy=b.y-a.y,steps=Math.max(Math.abs(dx),Math.abs(dy));
  for(let i=0;i<=steps;i++){
   const fraction=steps?i/steps:0;
   const x=Math.round(a.x+dx*fraction),y=Math.round(a.y+dy*fraction);
   progress.set(y*pattern.width+x,state,color);
  }
 };
}
