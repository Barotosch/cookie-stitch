import {availableRules} from './achievements.mjs?v=0.5.3';
import {celebrationFor,drawMilestoneCookie} from './celebrations.mjs?v=0.5.3';
import {fmt,percent,t} from './i18n.mjs?v=0.5.3';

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
   card.innerHTML=`<span aria-hidden="true">◌</span><strong>${t('hiddenCookie')}</strong>`;
   continue;
  }
  const special=celebrationFor([rule]),reason=cookieReason(rule);
  card.type='button';
  card.classList.add('earned');
  card.dataset.cookie=rule.id;
  card.innerHTML=`<span class="cookie-turn">
    <span class="cookie-face" aria-hidden="true">
     <span class="cookie-art">${special?'<canvas width="96" height="96"></canvas>':'🍪'}</span>
     <strong>${rule.name}</strong><span class="cookie-hint">${t('cookieWhy')} ↻</span>
     <span class="cookie-new">${t('cookieNew')}</span>
    </span>
    <span class="cookie-face cookie-back" aria-hidden="true">
     <strong>${rule.name}</strong><span>${reason}</span>
    </span>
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
   card.setAttribute('aria-label',[isNew?t('cookieNew'):'',rule.name,back?reason:t('cookieWhy')].filter(Boolean).join('. '));
  }
  turn(rule.id===showId);
  card.onclick=()=>turn(card.getAttribute('aria-pressed')!=='true');
 }
}
