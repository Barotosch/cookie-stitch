import {availableRules} from './achievements.mjs?v=0.5.4';
import {celebrationFor,drawMilestoneCookie} from './celebrations.mjs?v=0.5.4';
import {fmt,percent,t} from './i18n.mjs?v=0.5.4';

export function cookieReason({kind,n}){
 switch(kind){
  case 'stitches':return n===1?t('cookieFirst'):t('cookieStitches',{count:fmt(n)});
  case 'percent':return t('cookiePercent',{share:percent(n/100)});
  case 'started':return t('cookieStarted',{count:fmt(n)});
  case 'colour':return n===1?t('cookieFirstColour'):t('cookieColours',{count:fmt(n)});
  case 'corner':return t('cookieCorner');
  case 'palette':return t('cookiePalette');
  case 'parking':return n===1?t('cookieFirstPark'):t('cookieParking',{count:fmt(n)});
 }
}

const crumbColors=['#b5672e','#edb256','#844022','#d88936','#f6c575','#91461f','#da902e'];
const crumbSizes=[6,4,5,7,3,5,4,6,5,3];

function scatterCrumbs(card,opening,duration,animate){
 const halfWidth=card.offsetWidth/2,gravity=1250;
 for(let i=0;i<(opening?12:7);i++){
  const piece=card.ownerDocument.createElement('i');
  piece.className='cookie-crumb';
  piece.setAttribute('aria-hidden','true');
  const size=crumbSizes[i%crumbSizes.length];
  piece.style.width=size+'px';
  piece.style.height=size*(i%3===0 ? .73 : .94)+'px';
  piece.style.backgroundColor=crumbColors[i%crumbColors.length];
  card.append(piece);

  // Start at the cookie, then let each crumb fall just past the tile.
  const side=i%2?1:-1,startX=side*(5+Math.random()*13),startY=-13+Math.random()*9;
  const reach=side*(halfWidth*(.8+.26*Math.random())+7);
  const height=(opening?1:.72)*(24+Math.random()*46);
  const speed=Math.sqrt(2*gravity*height);
  const seconds=(speed+Math.sqrt(speed*speed+2*gravity*(90-startY)))/gravity;
  const spin=side*(225+Math.random()*360);
  const frames=Array.from({length:26},(_,j)=>{
   const u=j/25,s=u*seconds;
   const x=startX+(reach-startX)*u*(1.9-.9*u),y=startY-speed*s+gravity*s*s/2;
   const scale=Math.min(1,.4+6*u,2.4-2*u);
   return {opacity:Math.min(1,10*u,(1-u)*4.5),
    transform:`translate(-50%,-50%) translate(${x}px,${y}px) rotate(${spin*u+i*43}deg) scale(${scale})`};
  });
  animate(piece,frames,seconds*1000,duration*(.29+Math.random()*.105));
 }
}

// The button already has its final state. Animation is optional and never drives saving.
function flipCookie(card,opening){
 if(!card.animate||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const duration=opening?810:705,dir=opening?1:-1;
 const front=card.querySelector('.cookie-front'),back=card.querySelector('.cookie-back');
 const old=opening?front:back,next=opening?back:front;
 const transform=(angle,lift,roll,scale)=>`translateY(${lift}px) rotateZ(${roll*dir}deg) rotateX(${angle*dir}deg) scale(${scale})`;
 const rest=transform(0,0,0,1),shadow='0 14px 20px #56290e21';
 const animations=[];
 function animate(node,frames,time,delay=0,easing='linear'){
  animations.push(node.animate(frames,{duration:time,delay,easing,fill:'backwards'}));
 }
 let stopped=false;
 function stop(){
  if(stopped)return;
  stopped=true;
  for(const motion of animations)motion.cancel();
  animations.length=0;
  card.querySelectorAll('.cookie-crumb').forEach(el=>el.remove());
  card.classList.remove('flipping');
 }
 try{
  card.classList.add('flipping');
  // Show each face only on its own side of the midpoint, including in WebKit.
  animate(old,[
   {visibility:'visible',transform:rest,easing:'ease-out'},
   {visibility:'visible',transform:transform(-7,2,-1,.962),offset:.29,easing:'cubic-bezier(.44,0,.7,.6)'},
   {visibility:'visible',transform:transform(89.8,-5,-4,1.07),boxShadow:shadow}
  ],duration*.44);
  animate(next,[
   {visibility:'hidden',transform:transform(-89.8,-5,-4,1.07),boxShadow:shadow},
   {visibility:'visible',transform:transform(-88,-5,-4,1.07),boxShadow:shadow,offset:.006,easing:'cubic-bezier(.19,.62,.44,1)'},
   {visibility:'visible',transform:transform(9,-4,-1.7,1.042),boxShadow:shadow,offset:.57,easing:'ease-in-out'},
   {visibility:'visible',transform:transform(-3,1,.6,.989),offset:.81,easing:'ease-out'},
   {visibility:'visible',transform:rest}
  ],duration*.56,duration*.44);
  animate(card.querySelector('.cookie-halo'),[
   {opacity:0,transform:'scale(.75)'},{opacity:.64,transform:'scale(.96)',offset:.45},{opacity:0,transform:'scale(1.055)'}
  ],duration*.85,duration*.11);
  animate(next.querySelector('.cookie-shine'),[
   {opacity:0,transform:'translateX(-65%)'},{opacity:.84,offset:.33},
   {opacity:.5,offset:.6},{opacity:0,transform:'translateX(65%)'}
  ],duration*.57,duration*.47,'ease-in-out');
  animate(next.querySelector(opening?'.cookie-reason':'.cookie-art'),[
   {opacity:0,transform:'translateY(7px) scale(.8)'},
   {opacity:1,transform:'translateY(-1px) scale(1.055)',offset:.68},
   {opacity:1,transform:'none'}
  ],duration*.36,duration*.59,'ease-out');
  scatterCrumbs(card,opening,duration,animate);
  Promise.all(animations.map(motion=>motion.finished)).then(stop,stop);
  return stop;
 }catch{stop();}
}

// Render only eligible rules. A hidden cookie has no identifying text, ID or action.
export function renderCollection(grid,progress,unread,onRead,showId){
 const rules=availableRules(progress.pattern);
 const unlocked=new Set(progress.achievements.unlocked);
 const rank=rule=>rule.id===showId?-1:unread.has(rule.id)?0:unlocked.has(rule.id)?1:2;
 rules.sort((a,b)=>rank(a)-rank(b));
 for(const rule of rules){
  const card=grid.ownerDocument.createElement(unlocked.has(rule.id)?'button':'article');
  card.className='achievement-card';
  grid.append(card);
  if(!unlocked.has(rule.id)){
   card.innerHTML=`<svg aria-hidden="true" viewBox="0 0 96 76"><use href="#hidden-cookie"/></svg><strong>${t('hiddenCookie')}</strong>`;
   continue;
  }
  const special=celebrationFor([rule]),reason=cookieReason(rule);
  card.type='button';
  card.classList.add('earned');
  card.dataset.cookie=rule.id;
  card.innerHTML=`<span class="cookie-halo" aria-hidden="true"></span>
    <span class="cookie-face cookie-front" aria-hidden="true">
     <span class="cookie-art">${special?'<canvas width="96" height="96"></canvas>':'🍪'}</span>
     <strong>${rule.name}</strong><i class="cookie-shine"></i>
     <span class="cookie-new">${t('cookieNew')}</span>
    </span>
    <span class="cookie-face cookie-back" aria-hidden="true">
     <strong>${rule.name}</strong><span class="cookie-reason">${reason}</span><i class="cookie-shine"></i>
    </span>`;
  if(special){
   const canvas=card.querySelector('canvas');
   canvas.dataset.milestone=rule.id;
   drawMilestoneCookie(canvas,special);
  }
  function turn(back){
   if(back&&unread.has(rule.id))onRead(rule.id);
   const isNew=unread.has(rule.id);
   card.querySelector('.cookie-new').hidden=!isNew;
   card.setAttribute('aria-pressed',String(back));
   card.setAttribute('aria-label',[isNew?t('cookieNew'):'',rule.name,back?reason+' '+t('cookieFlipBack'):t('cookieFlip')].filter(Boolean).join('. '));
  }
  turn(rule.id===showId);
  let stopFlip;
  card.onclick=()=>{
   const back=card.getAttribute('aria-pressed')!=='true';
   stopFlip?.();
   turn(back);
   stopFlip=flipCookie(card,back);
  };
 }
}
