import {visibleCell,paintStroke} from './stitch-input.mjs?v=0.5.3';
import {MilestoneCelebration} from './celebrations.mjs?v=0.5.3';
import {renderCollection} from './collection.mjs?v=0.5.3';
import {updateAchievements} from './achievements.mjs?v=0.5.3';
import {Progress,supplementProgress} from './progress.mjs?v=0.5.3';
import {ProjectStore,StorageConflict} from './project-store.mjs?v=0.5.3';
import {loadLocalProject,isProjectInstalled,openProjectList,prepareOffline} from './local-boot.mjs?v=0.5.3';
import {validateProject,sameBackupTemplate,readBackupFile,exportProject,minimapRect} from './local-project.mjs?v=0.5.3';
import {AppError,errorText,fmt,language,localizePage,percent,rememberLanguage,t} from './i18n.mjs?v=0.5.3';
import {recordDiagnostic,diagnosticError,progressInventory,downloadDiagnostics,fileTimestamp,releaseDiagnosticStorage} from './diagnostics.mjs?v=0.5.3';
import {calculateSkeins,defaultSkeinSettings,fabricCounts} from './skein-calculator.mjs?v=0.5.3';

const $=id=>document.getElementById(id);
localizePage(document);
let currentPackage, projectInstance, projectStore, pattern, progress, symbols, overview, key, selected=0, mode='pan', isolate=true;
let view={size:22,x:38,y:45}, cw=0,ch=0, frame=0, saveTimer, toastTimer, restoredBackup, stale=false, recoveryNeeded=false, workspaceDeleting=false;
let progressSavePending=false,migrationFailed=false,skeinSettings,unavailableProgress=null;
const canvas=$('chart'),ctx=canvas.getContext('2d'),mini=$('minimap'),mctx=mini.getContext('2d');
let achievementTimer,noticeId,celebrations,celebrationReveal=0;
let unreadCookies=new Set();
function updateCollection(){
 const revealed=progress.achievements.discovered,brand=document.querySelector('.brand');
 const count=revealed?unreadCookies.size:0;
 const label=t('collectionOpen')+(count?' · '+t(count===1?'cookieUnreadOne':'cookieUnreadMany',{count:fmt(count)}):'');
 for(const badge of [$('brandUnread'),$('focusUnread')]){
  badge.hidden=!count;
  badge.textContent=count?fmt(count):'';
 }
 $('focusCollection').hidden=!revealed;
 $('focusCollection').setAttribute('aria-label',label);
 brand.classList.toggle('collection-ready',revealed);
 if(revealed){
  brand.setAttribute('role','button');brand.setAttribute('tabindex','0');brand.setAttribute('aria-label',label);
 }else{
  brand.removeAttribute('role');brand.removeAttribute('tabindex');brand.setAttribute('aria-label','Cookie Stitch');
 }
}
function hideCookieNotice(){
 clearTimeout(achievementTimer);
 $('achievementNotice').hidden=true;
 noticeId=undefined;
}
function collect(parked=false,viewedColor=null,cellIndex=null){
 const fresh=updateAchievements(progress,{ownAction:true,parked,viewedColor});
 if(!fresh.length)return;
 for(const rule of fresh)unreadCookies.add(rule.id);
 updateCollection();
 hideCookieNotice();
 const origin=Number.isInteger(cellIndex)?{x:view.x+(cellIndex%pattern.width+.5)*view.size,y:view.y+(Math.floor(cellIndex/pattern.width)+.5)*view.size,color:pattern.palette[pattern.cells[cellIndex]].hex}:{};
 try{
  if(celebrations?.show(fresh,{...origin,crossStitchesOnly:Boolean(pattern.backstitches)}))return;
  celebrations?.sparkle({...origin,size:view.size},focused?$('focusCollection'):document.querySelector('.brand-icon'));
 }catch{celebrations?.dismiss();}
 noticeId=fresh.length===1?fresh[0].id:undefined;
 const message=noticeId?fresh[0].name:t('cookiesNew',{count:fmt(fresh.length)});
 $('cookieName').textContent=message;
 $('cookieAnnouncement').textContent=noticeId?t('cookieUnlocked')+' · '+message:message;
 $('achievementNotice').hidden=false;
 achievementTimer=setTimeout(hideCookieNotice,6500);
}
function openCollection(showId){
 if(!progress?.achievements.discovered||pointers.size||applying||$('infoDialog').open)return;
 celebrations?.dismiss();
 hideCookieNotice();
 info(t('collection'),t('collectionIntro')+'<div class="achievement-grid"></div>');
 const grid=$('dialogContent').querySelector('.achievement-grid');
 renderCollection(grid,progress,unreadCookies,id=>{
  if(stale||!unreadCookies.delete(id))return;
  updateCollection();
  clearTimeout(saveTimer);
  $('saveStatus').textContent=t('saving');
  save('cookie-read');
 },showId);
}
let focused=false, centerOnResize=null;
let counts, paletteButtons=[], pointers=new Map(), gesture=null;
let backstitchColor=0;
const modes={pan:t('panHint'),park:t('parkHint'),done:t('doneHint'),erase:t('eraseHint'),backstitch:t('backstitchHint')};
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4200);}
function info(title,body){$('dialogContent').innerHTML=`<h2>${title}</h2>${body}`;$('infoDialog').showModal();}
function setMode(next){
 if(!modes[next]||(next==='backstitch'&&!progress?.segments.length))return;
 celebrations?.dismiss();mode=next;canvas.dataset.mode=mode;
 document.body.classList.toggle('backstitch-mode',mode==='backstitch');
 document.querySelectorAll('[data-mode]').forEach(b=>{b.classList.toggle('active',b.dataset.mode===mode);b.setAttribute('aria-pressed',String(b.dataset.mode===mode));});
 $('modeHint').textContent=modes[mode];$('focusToolName').textContent=t(mode);
 updateBackstitchUI();requestDraw();
}
function updateBackstitchUI(){
 const {segments,backstitchStates,backstitchColors,backstitchStrands}=progress;
 $('backstitchPanel').hidden=mode!=='backstitch';
 $('backstitchTotal').hidden=!segments.length;
 if(!segments.length)return;
 let selectedTotal=0,selectedDone=0,totalDone=0;
 segments.forEach(({color},index)=>{
  const done=backstitchStates[index];
  totalDone+=done;
  if(color===backstitchColor){selectedTotal++;selectedDone+=done;}
 });
 $('backstitchTotal').textContent=t('backstitchProgress',{done:fmt(totalDone),total:fmt(segments.length)});
 $('backstitchCount').textContent=t('backstitchProgress',{done:fmt(selectedDone),total:fmt(selectedTotal)});
 $('backstitchColor').value=String(backstitchColor);
 $('backstitchStrands').value=String(backstitchStrands[backstitchColors.indexOf(backstitchColor)]);
 $('backstitchStrands').disabled=stale;
 $('backstitchUndo').disabled=stale||!progress.undoStack.length;
}
function updateSymbol(el,index,size){el.style.backgroundPosition=`-${index%15*size}px -${Math.floor(index/15)*size}px`;}
function buildPalette(){
  const frag=document.createDocumentFragment();
  pattern.palette.forEach((p,i)=>{const b=document.createElement('button');b.className='color-row';b.dataset.color=String(i);b.setAttribute('aria-pressed','false');b.innerHTML=`<span class="symbol"></span><span class="color-name">DMC ${p.dmc}<span class="color-label">${t(pattern.backstitches?'paletteCrossTotal':'paletteTotal',{count:fmt(p.count)})}</span></span><span class="remaining"></span>`;updateSymbol(b.firstElementChild,i,32);b.onclick=()=>chooseColor(i);frag.append(b);paletteButtons.push(b);});
  $('palette').append(frag);
}
function chooseColor(i){if(pointers.size||!Number.isInteger(i)||i<0||i>=pattern.palette.length)return;celebrations?.dismiss();selected=i;if(!stale)collect(false,i);updateUI();requestDraw();queueSave();}
function updateUI(){
 if(stale&&$('skeinDialog').open)$('skeinDialog').close();
 counts=progress.counts();const p=pattern.palette[selected];const remain=p.count-counts.done[selected];
 $('activeDmc').textContent=`DMC ${p.dmc}`;updateSymbol($('activeSymbol'),selected,36);
 $('activeRemaining').textContent=fmt(remain);$('activeParked').textContent=fmt(counts.parked[selected]);$('activeDone').textContent=fmt(counts.done[selected]);
 $('totalPercent').textContent=unavailableProgress?'–':percent(counts.totalDone/progress.totalStitches,2);
 $('totalCount').textContent=unavailableProgress?t('checkProgress'):t(pattern.backstitches?'crossProgressDone':'progressDone',{done:fmt(counts.totalDone),total:fmt(progress.totalStitches)});
 $('progressFill').style.width=`${counts.totalDone/progress.totalStitches*100}%`;
 const pendingReview=progress.states.reduce((n,s)=>n+(s===4),0);$('reviewNext').hidden=!pendingReview;$('reviewNext').textContent=t('reviewCount',{count:fmt(pendingReview)});
 $('undo').disabled=!progress.undoStack.length||stale;$('redo').disabled=!progress.redoStack.length||stale;
 paletteButtons.forEach((b,i)=>{const p=pattern.palette[i],left=p.count-counts.done[i];b.classList.toggle('selected',i===selected);b.setAttribute('aria-pressed',String(i===selected));b.querySelector('.remaining').textContent=left?fmt(left):'✓';b.setAttribute('aria-label',t(pattern.backstitches?'paletteCrossColor':'paletteColor',{dmc:p.dmc,left:fmt(left),parked:fmt(counts.parked[i])}));});
 updateBackstitchUI();
}
function snapshotView(){return {size:view.size,x:view.x,y:view.y,color:selected,isolate,...(skeinSettings?{skein:skeinSettings}:{})};}
let saveTail=Promise.resolve(),queuedSave,strokeQueued=false,generation=0,applying=false,leaving;
function queueSave(){
 clearTimeout(saveTimer);
 if(stale||applying)return;
 generation++;
 $('saveStatus').textContent=t('saving');
 // Capture a completed stroke immediately after its achievements are updated.
 // View-only events can wait until the user finishes moving the chart.
 if(strokeQueued){
  const ticket=generation;
  Promise.resolve().then(()=>{
   strokeQueued=false;
   if(ticket===generation)save();
  });
 }else saveTimer=setTimeout(save,300);
}
function changedProgress(action){
 if(!progressSavePending)recordDiagnostic('progress-awaiting-save',{action});
 progressSavePending=strokeQueued=true;
 queueSave();
}
async function persistProgress(data,reason,options){
 try{
  try{await projectStore.save(data,options);}
  catch(error){
   if(error?.name!=='QuotaExceededError'||!releaseDiagnosticStorage())throw error;
   recordDiagnostic('save-retry-after-quota',{reason});
   await projectStore.save(data,options);
  }
 }
 catch(error){recordDiagnostic('save-failed',{reason,error:diagnosticError(error),pending:progressSavePending});throw error;}
 if(progressSavePending||reason!=='timer')recordDiagnostic('save-verified',{reason,done:data.done.length,parked:data.parked.length});
}
function saved(){
 progressSavePending=false;
 $('saveStatus').textContent=t('saved');
 $('saveStatus').classList.remove('error');
 $('storageWarning').hidden=true;
}
function save(reason='timer'){
 if(stale||applying||!progress||progress.pending)return saveTail;
 // Keep at most one waiting snapshot, even during rapid edits on a large chart.
 const waiting=Boolean(queuedSave);
 queuedSave={ticket:++generation,reason,unread:[...unreadCookies],data:{...progress.backup(snapshotView()),localProject:true}};
 if(waiting)return saveTail;
 saveTail=saveTail.then(async()=>{
  const {ticket,reason,data,unread}=queuedSave;
  queuedSave=null;
  if(stale)return;
  try{
   await persistProgress(data,reason,{unread});
   if(ticket===generation&&!stale)saved();
  }catch(error){
   if(error instanceof StorageConflict||error.code==='projectDeleteChanged'){
    stale=true;progress.cancel();pointers.clear();gesture=null;updateUI();requestDraw();
   }
   $('storageWarning').hidden=false;
   $('saveStatus').textContent=t('saveFailed');
   $('saveStatus').classList.add('error');
  }
 });
 return saveTail;
}
async function saveBeforeProjectChange(){
 if(pointers.size||progress.pending||applying)throw new AppError('finishMarking');
 if(stale&&!recoveryNeeded){if((!projectStore.lockHeld||migrationFailed)&&!progressSavePending)return;throw new AppError('changedElsewhere');}
 if(recoveryNeeded)return;
 clearTimeout(saveTimer);
 await save('project-change');
 if(stale||progressSavePending||!$('storageWarning').hidden)throw new AppError('saveBeforeSwitch');
}
async function deleteCurrentProject(remove){
 if(pointers.size||progress.pending)throw new AppError('finishMarking');
 if(!projectStore.lockHeld)throw new AppError('projectDeleteLocked');
 const wasStale=stale,neededRecovery=recoveryNeeded;
 // Stop this workspace from saving again, including during pagehide.
 clearTimeout(saveTimer);
 stale=workspaceDeleting=true;
 recoveryNeeded=false;
 $('saveStatus').textContent=t('pleaseReload');
 updateUI();
 try{await saveTail;await remove(projectStore);}
 catch(error){
  if(await isProjectInstalled(pattern.id,projectInstance).catch(()=>false)
    && projectStore.lockHeld && await projectStore.unchanged().catch(()=>false)){
   stale=wasStale;
   recoveryNeeded=neededRecovery;
   if(!stale)queueSave();
   updateUI();
  }
  throw error;
 }finally{workspaceDeleting=false;}
}
function applyView(v){
 if(Number.isFinite(v.size)&&v.size>=.5&&v.size<=64)view.size=v.size;
 if(Number.isFinite(v.x)&&Math.abs(v.x)<1e7)view.x=v.x;
 if(Number.isFinite(v.y)&&Math.abs(v.y)<1e7)view.y=v.y;
 if(Number.isInteger(v.color)&&v.color>=0&&v.color<pattern.palette.length)selected=v.color;
 if(typeof v.isolate==='boolean')isolate=v.isolate;
 if(v.skein)skeinSettings=v.skein;
 $('isolate').checked=isolate;$('focusIsolate').checked=isolate;
}
function requestDraw(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;draw();});}
function clampView(){if(!pattern)return;view.x=Math.max(40-pattern.width*view.size,Math.min(cw-40,view.x));view.y=Math.max(40-pattern.height*view.size,Math.min(ch-40,view.y));}
function setFocused(value){if(pointers.size||!pattern)return;centerOnResize={x:(cw/2-view.x)/view.size,y:(ch/2-view.y)/view.size};focused=value;document.body.classList.toggle('focus-mode',focused);$('focusToggle').setAttribute('aria-pressed',String(focused));$('focusLabel').textContent=focused?t('controls'):t('focus');$('focusToggle').title=focused?t('focusShow'):t('focusHide');$('sidebar').classList.remove('open');$('paletteToggle').setAttribute('aria-expanded','false');showProjectMenu(false);resize();queueSave();}
function resize(){
 celebrations?.dismiss();const r=$('chartWrap').getBoundingClientRect();
 if(pointers.size&&(cw!==r.width||ch!==r.height)){
  progress.cancel();gesture={kind:'blocked'};
 }
 cw=r.width;ch=r.height;if(centerOnResize){view.x=cw/2-centerOnResize.x*view.size;view.y=ch/2-centerOnResize.y*view.size;centerOnResize=null;}const dpr=Math.min(window.devicePixelRatio||1,2);canvas.width=Math.round(cw*dpr);canvas.height=Math.round(ch*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);clampView();requestDraw();}
// Visual trial threshold against the cream canvas, not a progress classification.
function needsHighlightOutline(hex){
 const rgb=hex.slice(1).match(/.{2}/g).map(v=>{const c=parseInt(v,16)/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;});
 const luminance=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
 const cream=.2126*1+.7152*((250/255+.055)/1.055)**2.4+.0722*((241/255+.055)/1.055)**2.4;
 return (Math.max(cream,luminance)+.05)/(Math.min(cream,luminance)+.05)<1.8;
}
function draw(){
 if(!pattern||!symbols)return;
 const workingBackstitch=mode==='backstitch';
 const s=view.size;ctx.clearRect(0,0,cw,ch);ctx.fillStyle='#f1e8d9';ctx.fillRect(0,0,cw,ch);
 const x0=Math.max(0,Math.floor((24-view.x)/s)),y0=Math.max(0,Math.floor((24-view.y)/s));
 const x1=Math.min(pattern.width,Math.ceil((cw-view.x)/s)),y1=Math.min(pattern.height,Math.ceil((ch-view.y)/s));
 ctx.save();ctx.beginPath();ctx.rect(24,24,cw-24,ch-24);ctx.clip();
 ctx.fillStyle='#fffaf1';ctx.fillRect(view.x,view.y,pattern.width*s,pattern.height*s);
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
  const idx=y*pattern.width+x,c=pattern.cells[idx],state=progress.states[idx],px=view.x+x*s,py=view.y+y*s;
  if(c===null)continue;
  const dim=isolate&&c!==selected,alpha=workingBackstitch?(isolate?.24:.48):state===2?(s>=9?.23:.3):dim?.18:1;
  if(s>=9){ctx.globalAlpha=alpha+(1-alpha)*celebrationReveal;ctx.drawImage(symbols,(c%15)*48,Math.floor(c/15)*48,48,48,px,py,s+.2,s+.2);ctx.globalAlpha=1;}
  else{ctx.fillStyle=pattern.palette[c].hex;ctx.globalAlpha=alpha+(1-alpha)*celebrationReveal;ctx.fillRect(px,py,s+.2,s+.2);ctx.globalAlpha=1;}
  if(!workingBackstitch&&state===1){ctx.fillStyle='#e3b74b55';ctx.fillRect(px,py,s,s);ctx.strokeStyle='#b88321';ctx.lineWidth=s>=12?1.7:.8;ctx.strokeRect(px+1,py+1,s-2,s-2);if(s>=16){ctx.fillStyle='#b88321';ctx.beginPath();ctx.moveTo(px+s-1,py+1);ctx.lineTo(px+s-1,py+7);ctx.lineTo(px+s-7,py+1);ctx.fill();}}
  if(!workingBackstitch&&state===2&&s>=10){ctx.globalAlpha=1-celebrationReveal;ctx.strokeStyle='#6b472d';ctx.lineWidth=Math.max(1.5,s/12);ctx.beginPath();ctx.moveTo(px+s*.24,py+s*.53);ctx.lineTo(px+s*.43,py+s*.72);ctx.lineTo(px+s*.78,py+s*.29);ctx.stroke();ctx.globalAlpha=1;}
 }
 if(s>=8){ctx.beginPath();for(let x=x0;x<=x1;x++){const px=view.x+x*s;ctx.moveTo(px,Math.max(24,view.y+y0*s));ctx.lineTo(px,view.y+y1*s);}for(let y=y0;y<=y1;y++){const py=view.y+y*s;ctx.moveTo(Math.max(24,view.x+x0*s),py);ctx.lineTo(view.x+x1*s,py);}ctx.lineWidth=s>=32?2.6:2;ctx.strokeStyle='#fffdf4b3';ctx.stroke();ctx.lineWidth=s>=32?1.3:1;ctx.strokeStyle='#493726a6';ctx.stroke();}
 ctx.beginPath();for(let x=Math.ceil(x0/10)*10;x<=x1;x+=10){const px=view.x+x*s;ctx.moveTo(px,view.y+y0*s);ctx.lineTo(px,view.y+y1*s);}for(let y=Math.ceil(y0/10)*10;y<=y1;y+=10){const py=view.y+y*s;ctx.moveTo(view.x+x0*s,py);ctx.lineTo(view.x+x1*s,py);}ctx.lineWidth=s>=32?5:s>=8?3.8:1.6;ctx.strokeStyle='#fffdf4dd';ctx.stroke();ctx.lineWidth=s>=32?3:s>=8?2.2:.8;ctx.strokeStyle=s>=8?'#38261ee6':'#795a3d99';ctx.stroke();
 if(!workingBackstitch&&isolate&&s>=4&&needsHighlightOutline(pattern.palette[selected].hex)){
  ctx.strokeStyle='#f00024';ctx.lineWidth=Math.max(.8,Math.min(1.8,s*.065));const inset=Math.max(1,s*.08);
  ctx.beginPath();for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const i=y*pattern.width+x;if(pattern.cells[i]!==selected||![0,3].includes(progress.states[i]))continue;ctx.rect(view.x+x*s+inset,view.y+y*s+inset,s-2*inset,s-2*inset);}ctx.stroke();
 }
 if(progress.segments.length){
  ctx.save();
  ctx.lineCap='round';
  const activeColor=workingBackstitch?backstitchColor:selected;
  for(const layer of workingBackstitch?['done','open']:['all']){
   ctx.setLineDash(layer==='done'?[Math.max(2,s*.19),Math.max(2,s*.24)]:[]);
   for(const [index,{x1:ax,y1:ay,x2:bx,y2:by,color}] of progress.segments.entries()){
    if(layer!=='all'&&Boolean(progress.backstitchStates[index])!==(layer==='done'))continue;
    if(Math.max(ax,bx)<x0||Math.min(ax,bx)>x1||Math.max(ay,by)<y0||Math.min(ay,by)>y1)continue;
    ctx.globalAlpha=isolate&&color!==activeColor?.25:layer==='done'?.6:1;
    ctx.beginPath();
    ctx.moveTo(view.x+ax*s,view.y+ay*s);
    ctx.lineTo(view.x+bx*s,view.y+by*s);
    ctx.strokeStyle='#fffaf1';
    ctx.lineWidth=Math.max(2,s*.39);
    ctx.stroke();
    ctx.strokeStyle=layer==='done'?'#426c58':pattern.palette[color].hex;
    ctx.lineWidth=Math.max(1,s*.23);
    ctx.stroke();
   }
  }
  ctx.restore();
 }
 if(!workingBackstitch){
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const i=y*pattern.width+x;if(progress.states[i]!==3)continue;const px=view.x+(x+.5)*s,py=view.y+(y+.5)*s,r=Math.max(3,Math.min(s*.35,11));ctx.fillStyle=pattern.palette[pattern.cells[i]].hex;ctx.strokeStyle='#fff';ctx.lineWidth=3;ctx.beginPath();ctx.arc(px,py,r,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.strokeStyle='#38261e';ctx.lineWidth=1.5;ctx.stroke();if(s>=18){ctx.fillStyle='#fff';ctx.strokeStyle='#38261e';ctx.lineWidth=2;ctx.font=`bold ${Math.min(16,s*.6)}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.strokeText('⚑',px,py);ctx.fillText('⚑',px,py);}}
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){if(progress.states[y*pattern.width+x]!==4)continue;const px=view.x+x*s,py=view.y+y*s;ctx.strokeStyle='#fff';ctx.lineWidth=5;ctx.strokeRect(px+2,py+2,Math.max(1,s-4),Math.max(1,s-4));ctx.strokeStyle='#d47600';ctx.lineWidth=2;ctx.strokeRect(px+2,py+2,Math.max(1,s-4),Math.max(1,s-4));if(s>=18){ctx.fillStyle='#d47600';ctx.font='bold 14px sans-serif';ctx.textAlign='center';ctx.fillText('?',px+s/2,py+s*.7);}}
 }
 ctx.restore();
 ctx.fillStyle='#fbf6edf5';ctx.fillRect(0,0,cw,24);ctx.fillRect(0,0,24,ch);ctx.font='9px -apple-system, sans-serif';ctx.fillStyle='#a08569';ctx.textAlign='center';ctx.textBaseline='middle';
 const step=s<3?100:s<9?50:10;
 for(let x=Math.max(step,Math.ceil(x0/step)*step);x<=x1;x+=step){const px=view.x+(x-.5)*s;if(px>30&&px<cw-10)ctx.fillText(String(x),px,12);}
 for(let y=Math.max(step,Math.ceil(y0/step)*step);y<=y1;y+=step){const py=view.y+(y-.5)*s;if(py>30&&py<ch-10)ctx.fillText(String(y),12,py);}
 $('zoomLabel').textContent=percent(s/22);drawMini();
}
function drawMini(){
 if(!overview)return;
 const scale=Math.min(128/pattern.width,225/pattern.height);
 const width=Math.max(1,Math.round(pattern.width*scale)),height=Math.max(1,Math.round(pattern.height*scale));
 if(mini.width!==width||mini.height!==height){mini.width=width;mini.height=height;mini.style.aspectRatio=`${width} / ${height}`;mini.style.height='auto';}
 mctx.clearRect(0,0,width,height);mctx.drawImage(overview,0,0,width,height);
 mctx.fillStyle='#fffaf255';mctx.fillRect(0,0,width,height);
 const {x,y,w,h}=minimapRect(pattern,view,cw,ch,width,height);
 if(w>0&&h>0){mctx.save();mctx.beginPath();mctx.rect(x,y,w,h);mctx.clip();mctx.drawImage(overview,0,0,width,height);mctx.restore();mctx.strokeStyle='#704326';mctx.lineWidth=2;mctx.strokeRect(x,y,Math.max(2,w),Math.max(2,h));}
}
function localPoint(e){const r=canvas.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
function cellAt(p){return visibleCell(p,pattern,view,cw,ch);}
function markBackstitch(p){
 if(stale){toast(t('changedElsewhere'));return;}
 if(p.x<24||p.y<24||p.x>=cw||p.y>=ch)return;
 if(view.size<12){toast(t('zoomToMark'));return;}
 const x=(p.x-view.x)/view.size,y=(p.y-view.y)/view.size;
 let closest=-1,distance=Infinity,second=Infinity;
 for(const [index,{x1,y1,x2,y2,color}] of progress.segments.entries()){
  if(color!==backstitchColor)continue;
  const dx=x2-x1,dy=y2-y1;
  const along=Math.max(0,Math.min(1,((x-x1)*dx+(y-y1)*dy)/(dx*dx+dy*dy)));
  const d=Math.hypot(x-x1-along*dx,y-y1-along*dy)*view.size;
  if(d<distance){second=distance;distance=d;closest=index;}
  else if(d<second)second=d;
 }
 if(distance>Math.min(9,view.size*.36)||second-distance<2){toast(t('backstitchAim'));return;}
 progress.begin();
 progress.setBackstitch(closest,!progress.backstitchStates[closest]);
 if(progress.commit()){changedProgress('backstitch');updateUI();}
}
function pinchStart(){const pts=[...pointers.values()];if(pts.length<2)return;if(progress.pending)progress.cancel();const a=pts[0],b=pts[1];const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};gesture={kind:'pinch',distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),size:view.size,anchorX:(mid.x-view.x)/view.size,anchorY:(mid.y-view.y)/view.size};requestDraw();}
canvas.addEventListener('pointerdown',e=>{
 if(!pattern||e.button>0)return;celebrations?.dismiss();e.preventDefault();canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);const p=localPoint(e);pointers.set(e.pointerId,p);
 if(pointers.size>1){pinchStart();return;}
 if(gesture?.kind==='blocked')return;
 if(mode==='pan'||mode==='backstitch'){gesture={kind:'pan',tool:mode,start:p,origin:{...view},moved:false};canvas.style.cursor='grabbing';return;}
 if(stale){toast(t('changedElsewhere'));gesture={kind:'blocked'};return;}
 if(view.size<12){toast(t('zoomToMark'));gesture={kind:'blocked'};return;}
 if(mode==='park'){gesture={kind:'park',color:selected,start:p,cell:cellAt(p),moved:false};return;}
 gesture={kind:'paint',move:paintStroke(progress,mode,selected,{...view},cw,ch)};
 gesture.move(p);requestDraw();
});
canvas.addEventListener('pointermove',e=>{
 if(!pattern)return;const p=localPoint(e),cell=cellAt(p);if(cell)$('coordinates').textContent=t('coordinates',{x:fmt(cell.x+1),y:fmt(cell.y+1)});
 if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,p);
 if(gesture?.kind==='pinch'&&pointers.size>=2){const[a,b]=[...pointers.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};view.size=Math.max(.5,Math.min(64,gesture.size*Math.hypot(a.x-b.x,a.y-b.y)/gesture.distance));view.x=mid.x-gesture.anchorX*view.size;view.y=mid.y-gesture.anchorY*view.size;clampView();requestDraw();return;}
 if(gesture?.kind==='pan'){const dx=p.x-gesture.start.x,dy=p.y-gesture.start.y;if(Math.hypot(dx,dy)>5)gesture.moved=true;if(gesture.moved){view.x=gesture.origin.x+dx;view.y=gesture.origin.y+dy;clampView();requestDraw();}}
 if(gesture?.kind==='park'&&Math.hypot(p.x-gesture.start.x,p.y-gesture.start.y)>6)gesture.moved=true;
 if(gesture?.kind==='paint'){gesture.move(p);requestDraw();}
});
function pointerEnd(e,cancelled=false){
 if(!pointers.has(e.pointerId))return;
 const p=localPoint(e);
 pointers.delete(e.pointerId);
 if(gesture?.kind==='paint'){
  if(cancelled)progress.cancel();
  else{
   gesture.move(p);
   if(progress.commit()){
    changedProgress('paint');
    collect(false,null,progress.undoStack.at(-1)?.at(-1)?.[0]);
    updateUI();
   }else toast(t('noOpenStitches'));
  }
 }
 if(!cancelled&&gesture?.start&&!gesture.moved){
  const distance=Math.hypot(p.x-gesture.start.x,p.y-gesture.start.y);
  const cell=cellAt(p);
  if(gesture.kind==='park'&&distance<=6&&cell&&cell.index===gesture.cell?.index){
   progress.begin();
   const parked=progress.states[cell.index]===3;
   progress.set(cell.index,parked?0:3,gesture.color);
   if(progress.commit()){
    changedProgress('park');
    collect(!parked,null,cell.index);
    updateUI();
    toast(parked?t('threadPickedUp'):t('threadParked'));
   }else toast(t('chooseOpenSquare'));
  }
  if(gesture.kind==='pan'&&distance<=5){
   if(gesture.tool==='backstitch')markBackstitch(p);
   else if(cell)chooseColor(pattern.cells[cell.index]);
  }
 }
 if(pointers.size){gesture={kind:'blocked'};}else{gesture=null;canvas.style.cursor='';queueSave();}
 requestDraw();
}
canvas.addEventListener('pointerup',e=>pointerEnd(e));canvas.addEventListener('pointercancel',e=>pointerEnd(e,true));canvas.addEventListener('lostpointercapture',e=>{if(pointers.has(e.pointerId))pointerEnd(e,true);});
canvas.addEventListener('contextmenu',e=>e.preventDefault());
function zoom(factor,p={x:cw/2,y:ch/2}){if(!pattern||pointers.size)return;celebrations?.dismiss();const old=view.size;view.size=Math.max(.5,Math.min(64,old*factor));view.x=p.x-(p.x-view.x)/old*view.size;view.y=p.y-(p.y-view.y)/old*view.size;clampView();requestDraw();queueSave();}
canvas.addEventListener('wheel',e=>{e.preventDefault();if(!pattern||pointers.size)return;celebrations?.dismiss();if(e.ctrlKey||e.metaKey)zoom(Math.exp(-e.deltaY*.012),localPoint(e));else{view.x-=e.deltaX;view.y-=e.deltaY;clampView();requestDraw();queueSave();}},{passive:false});
function fit(){if(!pattern||pointers.size)return;if(mode!=='backstitch')setMode('pan');view.size=Math.max(.5,Math.min((cw-80)/pattern.width,(ch-80)/pattern.height));view.x=(cw-pattern.width*view.size)/2+12;view.y=(ch-pattern.height*view.size)/2+12;requestDraw();queueSave();}
function navigateMini(e){if(pointers.size)return;celebrations?.dismiss();const r=mini.getBoundingClientRect(),x=Math.max(0,Math.min(pattern.width,(e.clientX-r.left)/r.width*pattern.width)),y=Math.max(0,Math.min(pattern.height,(e.clientY-r.top)/r.height*pattern.height));view.x=cw/2-x*view.size;view.y=ch/2-y*view.size;clampView();requestDraw();queueSave();}
mini.addEventListener('pointerdown',e=>{if(!pattern)return;e.preventDefault();mini.setPointerCapture(e.pointerId);navigateMini(e);});mini.addEventListener('pointermove',e=>{if(mini.hasPointerCapture(e.pointerId))navigateMini(e);});
function changeHistory(kind){if(stale||!progress||pointers.size)return;celebrations?.dismiss();if(progress[kind]()){changedProgress(kind);updateUI();requestDraw();}}
function nextColor(){if(pointers.size)return;const start=selected;for(let j=1;j<=pattern.palette.length;j++){const i=(start+j)%pattern.palette.length;if(pattern.palette[i].count-counts.done[i]>0){chooseColor(i);paletteButtons[i].scrollIntoView({block:'nearest'});toast(t('continueDmc',{dmc:pattern.palette[i].dmc}));return;}}toast(t(pattern.backstitches?'allCrossesDone':'allDone'));}
let backupForDownload;
function downloadBackupFile(file){
 const url=URL.createObjectURL(file.slice(0,file.size,'application/octet-stream'));
 const link=document.createElement('a');
 link.href=url;
 link.download=file.name;
 document.body.append(link);
 try{link.click();}finally{
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
 }
 recordDiagnostic('backup-download-requested');
 toast(t('backupDownloadRequested'));
}
function backupExportError(error){
 recordDiagnostic('backup-export-failed',{error:diagnosticError(error)});
 toast(errorText(error,'backupExportFailed'));
}
function backupTitle({title,id}){
 const safe=(title||'').normalize('NFC').replace(/[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]+/g,' ')
  .trim().replace(/\s+/g,'-');
 return [...safe].slice(0,44).join('').replace(/^[.-]+|[.-]+$/g,'')||id;
}
async function saveProjectBackup(backup,prefix='cookie-stitch-project',direct=false){
 const file=new File([exportProject(currentPackage,backup)],`${prefix}-${backupTitle(pattern)}-${fileTimestamp()}.json`,{type:'application/json'});
 // iPad Safari can identify itself as a Mac when using its desktop site mode.
 const appleMobile=/iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const data={files:[file]};
 if(direct||!appleMobile||!navigator.share||!navigator.canShare?.(data)){
  downloadBackupFile(file);
  return;
 }
 try{await navigator.share(data);}
 catch(error){
  if(error.name==='AbortError')return;
  recordDiagnostic('backup-share-incomplete',{error:diagnosticError(error)});
  // Sharing consumes the tap. The fallback needs its own user gesture.
  backupForDownload=file;
  $('backupDownloadDialog').showModal();
 }
}
// IndexedDB writes do not fire storage events. A viewer must recheck the
// revision before exporting. Never block a rescue of unsaved local edits.
async function viewerStillCurrent(){
 if(migrationFailed&&projectStore.lockHeld)return true;
 try{if(await projectStore.unchanged())return true;}catch{}
 $('saveStatus').textContent=t('pleaseReload');
 $('saveStatus').classList.add('error');
 toast(t('progressChangedElsewhere'));
 return false;
}
async function saveBackup(direct=false){
 if(!progress||unavailableProgress)return;
 if(stale&&!progressSavePending&&!await viewerStillCurrent())return;
 try{
  if(progress.pending||pointers.size){progress.cancel();pointers.clear();gesture=null;requestDraw();}
  await saveProjectBackup(progress.backup(snapshotView()),undefined,direct);
 }catch(error){backupExportError(error);}
}
async function saveRecoveryBackup(direct=false){
 if(stale&&!await viewerStillCurrent())return;
 let backup;
 try{backup=projectStore.recovery();}
 catch{toast(t('recoveryUnreadable'));return;}
 if(!backup){toast(t('noRecovery'));return;}
 showProjectMenu(false);
 try{await saveProjectBackup(backup,'cookie-stitch-previous-project',direct);}
 catch(error){backupExportError(error);}
}
function exportDiagnostics(){
 try{downloadDiagnostics(document.querySelector('.welcome-version').textContent);}
 catch(error){toast(errorText(error));}
}
function loadImage(src){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new AppError('imagesLoadFailed'));img.src=src;});}
function showProjectMenu(open){
 if(open){
  const prepared=currentPackage?.progress;
  const states=progress.states;
  const canAdd=prepared?.done.some(i=>states[i]===0||states[i]===4)
   ||prepared?.review?.some(i=>states[i]===0);
  $('supplementProgress').hidden=stale||!canAdd;
 }else{
  $('projectRecovery').open=false;
 }
 $('projectMenu').hidden=!open;
 $('menuButton').setAttribute('aria-expanded',String(open));
}
function bindSkeinCalculator(){
 const dialog=$('skeinDialog'), fabric=$('skeinFabricCount'), strands=$('skeinStrands'), over=$('skeinOver');
 const whole=$('skeinWhole'), remainingButton=$('skeinRemaining'), copy=$('skeinCopy');
 const fallback=$('skeinCopyFallback'), fallbackText=fallback.querySelector('textarea'), status=$('skeinStatus');
 const oneDecimal=new Intl.NumberFormat(language,{minimumFractionDigits:1,maximumFractionDigits:1});
 let settings,done,remaining,list;
 fabric.replaceChildren(...fabricCounts.map(count=>{
  const option=document.createElement('option');
  option.value=String(count);option.textContent=count+' ct';
  return option;
 }));
 function render(){
  const {stitchesPerInch,usesMetres,supported,rows}=calculateSkeins(pattern.palette,done,settings,{
   remaining,flossUsage:currentPackage?.flossUsage
  });
  $('skeinDensity').textContent=t('skeinDensity',{count:fmt(stitchesPerInch)});
  $('skeinSource').textContent=t(usesMetres?(remaining?'skeinPatternRemaining':'skeinPatternMetres'):
   supported?'skeinEstimate':'skeinUnavailable',{count:fmt(settings.fabricCount)});
  $('skeinStitchHeading').textContent=t(remaining?'skeinStitchesLeft':'skeinCrosses');
  $('skeinAmountHeading').textContent=t(usesMetres?(remaining?'skeinEstMetres':'skeinMetres'):'skeinEstSkeins');
  whole.setAttribute('aria-pressed',String(!remaining));
  remainingButton.setAttribute('aria-pressed',String(remaining));
  $('skeinTable').hidden=!rows.length;
  $('skeinEmpty').hidden=Boolean(rows.length);
  const fragment=document.createDocumentFragment();
  for(const row of rows){
   const tr=document.createElement('tr'),heading=document.createElement('th'),swatch=document.createElement('span');
   heading.scope='row';
   swatch.className='skein-swatch';swatch.style.backgroundColor=row.hex;
   swatch.setAttribute('aria-hidden','true');
   heading.append(swatch,row.dmc);
   tr.append(heading);
   for(const value of [fmt(row.stitches),supported?oneDecimal.format(row.amount):'–',supported?fmt(row.whole):'–']){
    const td=document.createElement('td');td.textContent=value;tr.append(td);
   }
   fragment.append(tr);
  }
  $('skeinRows').replaceChildren(fragment);
  copy.disabled=!supported||!rows.length;
  list=copy.disabled?'':rows.map(row=>'DMC '+row.dmc+' · '+t(row.whole===1?'skeinOneSkein':'skeinManySkeins',{count:fmt(row.whole)})).join('\n');
  status.textContent='';fallback.hidden=true;
 }
 $('openSkeinCalculator').onclick=()=>{
  if(pointers.size||progress.pending||dialog.open)return;
  showProjectMenu(false);
  settings=skeinSettings??defaultSkeinSettings(pattern);
  fabric.value=String(settings.fabricCount);strands.value=String(settings.strands);over.value=String(settings.over);
  done=progress.counts().done;remaining=false;
  $('skeinProject').textContent=pattern.title;
  $('skeinCrossesOnly').hidden=!pattern.backstitches?.length;
  $('skeinProgressUnavailable').hidden=!stale;
  remainingButton.disabled=stale;
  render();dialog.showModal();
 };
 fabric.onchange=strands.onchange=over.onchange=()=>{
  settings={fabricCount:Number(fabric.value),strands:Number(strands.value),over:Number(over.value)};
  render();
  if(stale)status.textContent=t('skeinReadOnly');
  else{skeinSettings=settings;queueSave();}
 };
 whole.onclick=()=>{remaining=false;render();};
 remainingButton.onclick=()=>{if(!stale){remaining=true;render();}};
 copy.onclick=async()=>{
  if(!list||(remaining&&stale))return;
  const text=list;
  try{
   await navigator.clipboard.writeText(text);
   if(dialog.open&&text===list)status.textContent=t('skeinCopied');
  }catch{
   if(!dialog.open||text!==list)return;
   fallback.hidden=false;fallbackText.value=text;fallbackText.focus();fallbackText.select();
  }
 };
 dialog.addEventListener('close',()=>$('menuButton').focus());
}
function bindLanguage(id,onChange){
 const select=$(id);
 select.value=language;
 select.onchange=async()=>{
  if(select.value===language)return;
  if(onChange)$('appShell').inert=true;
  try{
   await onChange?.();
   try{rememberLanguage(select.value);}catch{throw new AppError('languageFailed');}
   location.reload();
  }catch(error){
   if(onChange)$('appShell').inert=false;
   select.value=language;
   if(id==='welcomeLanguage')$('localError').textContent=errorText(error);
   else toast(errorText(error));
  }
 };
}
function updateBackupControls(){
 const blocked=Boolean(unavailableProgress);
 $('resolveProgress').hidden=!blocked;
 $('backupButton').disabled=$('menuBackup').disabled=$('directBackup').disabled=blocked;
 $('emergencyBackup').disabled=$('emergencyDownload').disabled=blocked;
 $('compareRecovery').hidden=!blocked;
}
function confirmRestore(backup){
 const safeView=new Progress(pattern).decode(backup).view;
 restoredBackup={...backup,view:safeView};
 $('restoreError').textContent='';
 $('restoreWarning').textContent=t(unavailableProgress?'repairWarning':'restoreWarning');
 $('restoreSummary').textContent=t('restoreSummary',{done:fmt(backup.done.length),parked:fmt(backup.parked?.length||0)});
 if(pattern.backstitches)$('restoreSummary').textContent+=' '+(backup.version===5?
  t('backstitchBackupCount',{done:fmt(backup.backstitchDone.length)}):t(unavailableProgress?'legacyBackstitchRepair':'legacyBackstitchRestore'));
 $('restoreDialog').showModal();
}
function openRecovery(){
 if(!unavailableProgress)return;
 const dialog=$('recoveryDialog');
 $('recoveryHeading').textContent=t(unavailableProgress);
 $('recoveryError').textContent='';
 const describe=(id,backup)=>{
  const date=Number.isFinite(Date.parse(backup.savedAt))?new Date(backup.savedAt).toLocaleString(language):t('unknownDate');
  $(id).textContent=t(id,{date,done:fmt(backup.done.length),parked:fmt(backup.parked?.length??0)});
  if(backup.version===5)$(id).textContent+=' '+t('backstitchBackupCount',{done:fmt(backup.backstitchDone.length)});
 };
 const review=backup=>{dialog.close();confirmRestore(backup);};
 $('usePrevious').disabled=true;
 try{
  const previous=projectStore.recovery();
  if(previous){
   describe('previousSummary',previous);
   $('usePrevious').disabled=!projectStore.lockHeld;
   $('usePrevious').onclick=()=>review(previous);
  }else $('previousSummary').textContent=t('noRecovery');
 }catch{$('previousSummary').textContent=t('recoveryUnreadable');}
 describe('originalSummary',currentPackage.progress);
 $('useOriginal').onclick=()=>review(currentPackage.progress);
 $('useExternal').onclick=()=>{dialog.close();$('restoreInput').click();};
 $('useOriginal').disabled=$('useExternal').disabled=!projectStore.lockHeld;
 if(!projectStore.lockHeld)$('recoveryError').textContent=t('lockedElsewhere');
 if(!dialog.open)dialog.showModal();
}
// Do not let a background flush or a second tap save the old workspace
// while an explicitly confirmed replacement is committing.
async function replaceProgress(next,reason,apply){
 if(applying||pointers.size||progress.pending)throw new AppError('changeRunning');
 applying=true;
 $('appShell').inert=true;
 clearTimeout(saveTimer);
 generation++;
 const work=saveTail.then(async()=>{
  if(stale&&!recoveryNeeded)throw new AppError('reloadFirst');
  if(progressSavePending&&!recoveryNeeded)
   await persistProgress({...progress.backup(snapshotView()),localProject:true},'before-restore',{unread:[...unreadCookies]});
  await persistProgress({...next,localProject:true},reason,{replaceCorrupt:recoveryNeeded,unread:[...unreadCookies]});
  apply();
  saved();
 });
 // Keep the lock through a pagehide during a restore. The dialog owns errors.
 saveTail=work.catch(()=>{});
 try{await work;}finally{
  applying=false;
  $('appShell').inert=false;
  if(progressSavePending&&!stale)queueSave();
 }
}
async function applyBackup(backup){
 if(stale&&!recoveryNeeded)throw new AppError('reloadFirst');
 if(pointers.size)throw new AppError('changeRunning');
 const merged=new Progress(pattern);
 if(!unavailableProgress)merged.restore(progress.backup(snapshotView()),{initial:true});
 merged.restore(backup,{initial:true});
 const next=merged.backup({...backup.view,skein:backup.view?.skein??skeinSettings});
 await replaceProgress(next,'restore',()=>{
  applyView(progress.restore(next,{initial:Boolean(unavailableProgress)}));
  hideCookieNotice();
  unavailableProgress=null;updateBackupControls();
  stale=false;recoveryNeeded=false;
  updateUI();updateCollection();clampView();requestDraw();
 });
 toast(t('restored'));
}
function bind(){
 celebrations=new MilestoneCelebration($('chartWrap'),{onReveal:value=>{if(celebrationReveal===value)return;celebrationReveal=value;requestDraw();}});
 const brand=document.querySelector('.brand');brand.onclick=()=>openCollection();brand.onkeydown=e=>{if(progress.achievements.discovered&&['Enter',' '].includes(e.key)){e.preventDefault();openCollection();}};
 $('achievementNotice').onclick=()=>openCollection(noticeId);
 $('focusCollection').onclick=()=>openCollection();
 $('reviewNext').onclick=()=>{if(pointers.size)return;const candidates=[...progress.states.keys()].filter(i=>progress.states[i]===4);if(!candidates.length)return;const index=candidates.find(i=>i>Number($('reviewNext').dataset.last??-1))??candidates[0];$('reviewNext').dataset.last=index;chooseColor(pattern.cells[index]);setMode('pan');view.size=32;view.x=cw/2-(index%pattern.width+.5)*32;view.y=ch/2-(Math.floor(index/pattern.width)+.5)*32;clampView();requestDraw();info(t('comparePiece'),t('reviewHelp',{coordinates:t('coordinates',{x:fmt(index%pattern.width+1),y:fmt(Math.floor(index/pattern.width)+1)})}));};
 const supplementDialog=$('supplementDialog');
 let preparedSupplement=null;
 $('supplementProgress').onclick=()=>{
  if(stale||pointers.size||progress.pending||supplementDialog.open)return;
  showProjectMenu(false);
  try{
   const before=progress.backup(snapshotView());
   preparedSupplement=supplementProgress(pattern,before,currentPackage.progress);
   const added=preparedSupplement.done.length-before.done.length;
   $('supplementSummary').textContent=t('supplementConfirm',{count:fmt(added)});
   supplementDialog.showModal();
  }catch(error){
   preparedSupplement=null;
   info(t('supplementFailed'),'<p></p>');
   $('dialogContent').querySelector('p').textContent=errorText(error);
  }
 };
 $('cancelSupplement').onclick=()=>supplementDialog.close();
 supplementDialog.addEventListener('close',()=>{
  if(supplementDialog.open)return;
  preparedSupplement=null;
  if(!$('infoDialog').open)$('menuButton').focus();
 });
 $('confirmSupplement').onclick=async()=>{
  if(!supplementDialog.open||!preparedSupplement||pointers.size||progress.pending)return;
  const next=preparedSupplement;
  preparedSupplement=null;
  supplementDialog.close();
  if(stale){toast(t('reloadFirst'));return;}
  try{
   await replaceProgress(next,'supplement',()=>progress.restore(next));
   updateUI();
   updateCollection();
   requestDraw();
   toast(t('supplemented'));
  }catch(error){
   info(t('supplementFailed'),'<p></p>');
   $('dialogContent').querySelector('p').textContent=errorText(error);
  }
 };
 $('focusToggle').onclick=()=>setFocused(!focused);
 $('focusToolsToggle').onclick=()=>{const collapsed=$('focusTools').classList.toggle('collapsed');$('focusToolsToggle').setAttribute('aria-expanded',String(!collapsed));$('focusToolsChevron').textContent=collapsed?'⌃':'⌄';};
 document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{if(pointers.size)return;setMode(b.dataset.mode);});
 const {backstitchColors}=progress;
 backstitchColor=backstitchColors[0]??0;
 document.querySelectorAll('[data-mode="backstitch"]').forEach(button=>{button.hidden=!backstitchColors.length;});
 $('backstitchColor').replaceChildren(...backstitchColors.map(color=>{
  const option=document.createElement('option');option.value=String(color);option.textContent=`DMC ${pattern.palette[color].dmc}`;return option;
 }));
 $('backstitchColor').onchange=event=>{
  const color=Number(event.target.value);
  if(!pointers.size&&backstitchColors.includes(color))backstitchColor=color;
  updateBackstitchUI();requestDraw();
 };
 $('backstitchStrands').onchange=event=>{
  if(!stale&&!pointers.size){
   progress.begin();progress.setStrands(backstitchColor,Number(event.target.value));
   if(progress.commit())changedProgress('backstitch-strands');
  }
  updateBackstitchUI();
 };
 $('backstitchUndo').onclick=()=>changeHistory('undo');
 const changeHighlight=e=>{celebrations?.dismiss();isolate=e.target.checked;$('isolate').checked=isolate;$('focusIsolate').checked=isolate;requestDraw();queueSave();};
 $('isolate').onchange=changeHighlight;$('focusIsolate').onchange=changeHighlight;
 $('colorSearch').oninput=()=>{const q=$('colorSearch').value.trim().toLowerCase().replace(/^dmc\s*/, '').trim();let hits=0;paletteButtons.forEach((b,i)=>{b.hidden=!pattern.palette[i].dmc.toLowerCase().includes(q);b.style.display=b.hidden?'none':'';if(!b.hidden)hits++;});let empty=$('noColors');if(!hits&&!empty){empty=document.createElement('p');empty.id='noColors';empty.className='empty-palette';empty.textContent=t('noColors');$('palette').append(empty);}else if(hits&&empty)empty.remove();};
 $('nextColor').onclick=nextColor;$('undo').onclick=()=>changeHistory('undo');$('redo').onclick=()=>changeHistory('redo');
 $('zoomIn').onclick=()=>zoom(1.3);$('zoomOut').onclick=()=>zoom(1/1.3);$('fit').onclick=fit;
 $('backupButton').onclick=$('emergencyBackup').onclick=()=>saveBackup();
 $('directBackup').onclick=$('emergencyDownload').onclick=()=>{showProjectMenu(false);return saveBackup(true);};
 $('menuBackup').onclick=()=>{showProjectMenu(false);return saveBackup();};
 $('recoveryBackup').onclick=()=>saveRecoveryBackup();
 $('directRecovery').onclick=()=>saveRecoveryBackup(true);
 $('resolveProgress').onclick=$('compareRecovery').onclick=()=>{showProjectMenu(false);openRecovery();};
 const backupDownloadDialog=$('backupDownloadDialog');
 backupDownloadDialog.addEventListener('close',()=>{if(!backupDownloadDialog.open)backupForDownload=null;});
 $('downloadBackupFile').onclick=()=>{
  const file=backupForDownload;
  backupDownloadDialog.close();
  if(!file)return;
  try{downloadBackupFile(file);}catch(error){backupExportError(error);}
 };
 $('helpButton').onclick=()=>info(t('helpTitle'),t('helpBody'));
 $('importInfo').onclick=()=>{info(t('localProjectTitle'),t('localProjectHelp'));};
 $('infoDialog').querySelector('.dialog-close').onclick=()=>$('infoDialog').close();$('infoDialog').querySelector('.dialog-ok').onclick=()=>$('infoDialog').close();
 $('menuButton').onclick=()=>showProjectMenu($('projectMenu').hidden);
 bindSkeinCalculator();
 $('workspaceDiagnostics').onclick=()=>{showProjectMenu(false);exportDiagnostics();};
 bindLanguage('projectLanguage',saveBeforeProjectChange);
 document.addEventListener('click',e=>{if(!$('projectMenu').contains(e.target)&&!$('menuButton').contains(e.target))showProjectMenu(false);});
 $('openLocalProject').onclick=()=>{openProjectList({activeId:pattern.id,beforeLeave:saveBeforeProjectChange,deleteCurrent:{id:pattern.id,run:deleteCurrentProject},restoreCurrent:{id:pattern.id,instance:projectInstance,repair:Boolean(unavailableProgress),apply:applyBackup}});showProjectMenu(false);};
 $('restoreButton').onclick=()=>{showProjectMenu(false);$('restoreInput').click();};
 $('restoreInput').onchange=async()=>{
  const file=$('restoreInput').files[0];$('restoreInput').value='';
  if(!file)return;
  try{
   const incoming=await readBackupFile(file);
   if(!incoming||typeof incoming!=='object'||Array.isArray(incoming))throw new AppError('invalidBackup');
   const pkg=incoming.app==='cookie-stitch-project'?validateProject(incoming):null;
   if(pkg&&pkg.pattern.id!==pattern.id)throw new AppError('backupNeedsProjectList');
   if(pkg&&!sameBackupTemplate(currentPackage,pkg))throw new AppError('projectMismatch');
   const backup=pkg?pkg.progress:incoming;
   confirmRestore(backup);
  }catch(error){
   info(t('restoreFailed'),'<p></p>');
   $('dialogContent').querySelector('p').textContent=errorText(error);
  }
 };
 $('cancelRestore').onclick=()=>{if(!applying)$('restoreDialog').close();};
 $('restoreDialog').addEventListener('cancel',event=>{if(applying)event.preventDefault();});
 $('restoreDialog').addEventListener('close',()=>{if(!$('restoreDialog').open)restoredBackup=null;});
 $('confirmRestore').onclick=async()=>{
  if(!restoredBackup||pointers.size||applying)return;
  $('confirmRestore').disabled=$('cancelRestore').disabled=true;
  try{await applyBackup(restoredBackup);$('restoreDialog').close();restoredBackup=null;}
  catch(error){$('restoreError').textContent=errorText(error,'saveFailed');}
  finally{$('confirmRestore').disabled=$('cancelRestore').disabled=false;}
 };
 $('paletteToggle').onclick=()=>{const open=$('sidebar').classList.toggle('open');$('paletteToggle').setAttribute('aria-expanded',String(open));};
 document.addEventListener('keydown',e=>{if(applying||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||document.querySelector('dialog[open]'))return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();changeHistory(e.shiftKey?'redo':'undo');}if(e.key.toLowerCase()==='f'&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();setFocused(!focused);}if(e.key==='Escape'){if(!$('projectMenu').hidden)$('menuButton').focus();if(focused)setFocused(false);$('sidebar').classList.remove('open');$('paletteToggle').setAttribute('aria-expanded','false');showProjectMenu(false);}});
 window.addEventListener('pagehide',event=>{recordDiagnostic('page-hidden',{persisted:event.persisted,gesture:Boolean(progress.pending)});celebrations?.dismiss();progress.cancel();pointers.clear();gesture=null;clearTimeout(saveTimer);leaving=save('pagehide').finally(()=>{if(!workspaceDeleting)projectStore.releaseWriteLock();});});
 window.addEventListener('pageshow',async event=>{
  if(!event.persisted||workspaceDeleting)return;
  await leaving;
  const neededRecovery=Boolean(unavailableProgress);
  stale=true;
  recoveryNeeded=false;
  let check='lock-unavailable';
  try{
   const acquired=await projectStore.acquireWriteLock();
   const sameProject=acquired&&await isProjectInstalled(pattern.id,projectInstance);
   if(acquired){
    check=!sameProject?'template-changed':await projectStore.unchanged()?'unchanged':'progress-changed';
    if(check==='unchanged'){
     if(migrationFailed){
      await projectStore.migrate();
      migrationFailed=false;
      saved();
     }
     stale=neededRecovery;
     recoveryNeeded=neededRecovery;
    }
   }
  }catch(error){check=diagnosticError(error);}
  recordDiagnostic('page-restored',{check,stale});
  if(stale){
   if(!recoveryNeeded)projectStore.releaseWriteLock();
   $('saveStatus').textContent=t(recoveryNeeded?'checkProgress':'pleaseReload');
   $('saveStatus').classList.add('error');
  }
  if(unavailableProgress&&$('recoveryDialog').open)openRecovery();
  updateUI();
 });
 document.addEventListener('visibilitychange',()=>{
  recordDiagnostic(document.hidden?'background':'foreground',{gesture:Boolean(progress.pending)});
  if(document.hidden){hideCookieNotice();celebrations?.dismiss();if(progress.pending||pointers.size){progress.cancel();pointers.clear();gesture=null;requestDraw();}clearTimeout(saveTimer);save('background');}
 });
 window.addEventListener('storage',e=>{if(e.key===key||e.key===projectStore.recoveryKey||e.key===null){recordDiagnostic('external-storage-change',{allKeys:e.key===null,missing:e.newValue===null,pending:progressSavePending});celebrations?.dismiss();clearTimeout(saveTimer);stale=true;recoveryNeeded=false;progress.cancel();pointers.clear();gesture=null;requestDraw();$('saveStatus').textContent=t('elsewhereStatus');$('saveStatus').classList.add('error');updateUI();toast(t('progressChangedElsewhere'));}});
}
async function cookieWelcome(){
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const logo=document.querySelector('.welcome-logo');
 if(!logo?.animate)return;
 const box=logo.getBoundingClientRect();
 const crumbs=document.createElement('div');
 crumbs.className='welcome-crumbs';crumbs.setAttribute('aria-hidden','true');
 document.body.append(crumbs);
 const animations=[];
 try{
  animations.push(logo.animate([
   {transform:'rotate(0deg) scale(1)'},
   {transform:'rotate(-12deg) scale(.92)',offset:.22},
   {transform:'translateY(-14px) rotate(10deg) scale(1.08)',offset:.5},
   {transform:'translateY(0) rotate(-4deg) scale(1.02)',offset:.78},
   {transform:'rotate(0deg) scale(1)'}
  ],{duration:620,easing:'ease-in-out'}));
  for(let i=0;i<8;i++){
   const crumb=document.createElement('i');crumbs.append(crumb);
   crumb.style.left=`${box.left+box.width/2}px`;
   crumb.style.top=`${box.top+box.height/2}px`;
   const angle=(i/8)*Math.PI*2;
   const x=Math.cos(angle)*(box.width/2+24),y=Math.sin(angle)*(box.height/2+24);
   animations.push(crumb.animate([
    {transform:'translate(-50%,-50%) scale(0)',opacity:0},
    {opacity:1,offset:.2},
    {transform:`translate(calc(-50% + ${x}px),calc(-50% + ${y+18}px)) rotate(${i*63}deg) scale(.65)`,opacity:0}
   ],{duration:620,easing:'ease-out'}));
  }
  await Promise.all(animations.map(animation=>animation.finished.catch(()=>{})));
 }finally{animations.forEach(animation=>animation.cancel());crumbs.remove();}
}

async function start(){
 recordDiagnostic('start',{version:document.querySelector('.welcome-version').textContent,inventory:progressInventory(),standalone:globalThis.matchMedia?.('(display-mode: standalone)').matches??false});
 $('welcomeDiagnostics').onclick=exportDiagnostics;
 $('chooseProject').disabled=false;
 $('continueProject').disabled=true;
 $('continueProject').hidden=true;
 $('localError').textContent='';
 try{
 const installed=await loadLocalProject();
 if(!installed){
  $('welcomeProject').hidden=true;
  $('welcomeIntro').hidden=false;
  $('chooseProject').onclick=()=>openProjectList();
  $('chooseProject').classList.remove('welcome-secondary');
  $('importPanel').hidden=false;
  $('loading').hidden=true;
  return;
 }
 unavailableProgress=null;
 currentPackage=installed.pkg;
 projectInstance=installed.instance;
 pattern=currentPackage.pattern;
 $('chooseProject').onclick=()=>openProjectList({activeId:pattern.id});
 // The welcome screen only reads saved progress. Opening the workspace re-reads it.
 const welcomeStore=new ProjectStore(localStorage,pattern,{instance:projectInstance}), welcomeProgress=new Progress(pattern);
 try{
  welcomeProgress.restore(await welcomeStore.load(currentPackage.progress),{initial:true});
  const backup=welcomeProgress.backup(),done=backup.done.length,total=welcomeProgress.totalStitches;
  $('welcomeProgressFill').style.width=`${done/total*100}%`;
  $('welcomeProgressText').textContent=`${t(pattern.backstitches?'crossProgressCount':'progressCount',{done:fmt(done),total:fmt(total)})} · ${percent(done/total,1)}`;
  $('welcomeBackstitchProgress').hidden=!welcomeProgress.segments.length;
  if(welcomeProgress.segments.length)$('welcomeBackstitchProgress').textContent=t('backstitchProgress',{
   done:fmt(backup.backstitchDone.length),total:fmt(welcomeProgress.segments.length)
  });
 }catch{
  $('welcomeBackstitchProgress').hidden=true;
  $('welcomeProgressText').textContent=t('checkProgress');
  $('continueProject').textContent=t('checkProject');
 }
 $('welcomeProjectTitle').textContent=pattern.title;
 $('welcomeProject').hidden=false;$('welcomeIntro').hidden=true;
 $('chooseProject').textContent=t('projects');$('chooseProject').classList.add('welcome-secondary');
 $('continueProject').hidden=false;
 // Leave the welcome screen usable if image decoding fails.
 const continueButton=$('continueProject');
 for(;;){
  continueButton.disabled=false;
  await new Promise(resolve=>{continueButton.onclick=()=>{
   continueButton.disabled=true;
   $('localError').textContent='';
   resolve();
  };});
  try{
   const entrance=cookieWelcome().catch(()=>{});
   [symbols,overview]=await Promise.all([loadImage(currentPackage.symbols),loadImage(currentPackage.overview)]);
   await entrance;
   break;
  }catch(error){
   $('localError').textContent=errorText(error,'failedStart');
   continueButton.textContent=t('retryStart');
  }
 }
 document.documentElement.style.setProperty('--local-symbols',`url("${currentPackage.symbols}")`);
 document.querySelector('.project-heading h1').textContent=pattern.title;
 document.querySelector('.palette-heading h2 span:last-child').textContent=pattern.palette.length;
 projectStore=new ProjectStore(localStorage,pattern,{instance:projectInstance});progress=new Progress(pattern);key=projectStore.key;selected=0;
 let restoreError=null,fitOnOpen=false,lockError=null;
 try{if(!await projectStore.acquireWriteLock())throw new AppError('lockedElsewhere');}catch(error){lockError=error;stale=true;recordDiagnostic('write-lock-failed',{error:diagnosticError(error)});}
 if(!await isProjectInstalled(pattern.id,projectInstance))throw new AppError('projectDeleteChanged');
 try{
  const savedView=progress.restore(await projectStore.load(currentPackage.progress),{initial:true});
  unreadCookies=new Set(projectStore.unreadCookies);
  fitOnOpen=!projectStore.current&&savedView.size===undefined;
  recordDiagnostic('progress-loaded',{source:projectStore.pair?.head?'indexed-db':projectStore.current?'local-storage':'project-file',done:progress.counts().totalDone});
  if(savedView.color===undefined){
   const {done}=progress.counts();
   selected=Math.max(0,pattern.palette.findIndex((colour,i)=>colour.count>done[i]));
  }
  applyView(savedView);
 }catch(e){
  if(!projectStore.damaged)throw e;
  restoreError=e;stale=true;recoveryNeeded=projectStore.lockHeld;
  unavailableProgress=e.code==='missingProgress'?'missingProgress':'unreadableProgress';
  recordDiagnostic('progress-open-failed',{error:diagnosticError(e)});
 }
 // Failure to store a valid first import still allows a file backup of the loaded work.
 if(!restoreError&&projectStore.lockHeld){
  if(!projectStore.current)await save('initial');
  else if(!projectStore.pair.head){
   try{await projectStore.migrate();recordDiagnostic('migration-verified');}
   catch(error){
    recordDiagnostic('migration-failed',{error:diagnosticError(error)});
    migrationFailed=stale=true;lockError=new AppError('migrationFailed');
    $('storageWarning').hidden=false;
   }
  }
 }
 updateBackupControls();
 $('appShell').hidden=false;$('importPanel').hidden=true;
 buildPalette();bind();setMode('pan');updateUI();updateCollection();new ResizeObserver(resize).observe($('chartWrap'));resize();
 if(fitOnOpen)fit();
 $('loading').hidden=true;
 if(restoreError){$('saveStatus').textContent=t('checkProgress');$('saveStatus').classList.add('error');openRecovery();}else if(lockError){$('saveStatus').textContent=t('readOnly');$('saveStatus').classList.add('error');info(t(lockError.code==='migrationFailed'?'readOnly':'alreadyOpen'),'<p></p>');$('dialogContent').querySelector('p').textContent=errorText(lockError);}else if($('storageWarning').hidden){queueSave();}
 if(!restoreError&&!lockError&&projectStore.previousError){
  info(t('checkProgress'),'<p></p>');
  $('dialogContent').querySelector('p').textContent=t('recoveryUnreadable');
 }
 paletteButtons[selected].scrollIntoView({block:'nearest'});

 }catch(error){
  recordDiagnostic('start-failed',{error:diagnosticError(error)});
  projectStore?.releaseWriteLock();
  stale=false;recoveryNeeded=false;
  $('localError').textContent=errorText(error,'failedStart');
  $('importPanel').hidden=false;
  const retry=$('continueProject');
  retry.hidden=false;
  retry.disabled=false;
  retry.textContent=t('retryStart');
  retry.onclick=start;
 }
}
bindLanguage('welcomeLanguage');
prepareOffline();
start();
