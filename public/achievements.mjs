import {AppError} from './i18n.mjs?v=0.5.4';
const amounts=[[1,'One little stitch'],[100,'Sweet hundred'],[111,'Make a stitch, make a wish'],[1000,'Cookie thousand'],[1111,'Just one more…'],[5000,'A handful of cookies'],[10000,'Five figures, tiny crosses'],[11111,'Elevenses'],[22222,'Seeing double'],[33333,'Triple chocolate'],[50000,'Half a hundred thousand hugs'],[55555,'High fives all round'],[66666,'Cookie of the Beast'],[77777,'Lucky batch'],[88888,'Infinite crumbs'],[99999,"One more couldn’t hurt"],[100000,'Six figures, one stitch at a time']];
const percentages=[[1,'First bite'],[10,'Finding your rhythm'],[25,'A quarter cookie'],[50,'Halfway homemade'],[75,'Almost there'],[90,'One tough crumb'],[100,'Made with love']];
const earlyCookies=[
 {id:'stitches-13',name:'A baker’s dozen',kind:'stitches',n:13},
 {id:'stitches-42',name:'The answer is love',kind:'stitches',n:42},
 {id:'stitches-250',name:'A quarter thousand',kind:'stitches',n:250},
 {id:'stitches-500',name:'Halfway to a thousand',kind:'stitches',n:500},
 {id:'started-3',name:'Three scoops',kind:'started',n:3},
 {id:'parking-1',name:'Be right back',kind:'parking',n:1}
];
const earlyIds=new Set(earlyCookies.map(rule=>rule.id));
export const RULES=[
 ...amounts.map(([n,name])=>({id:`stitches-${n}`,name,kind:'stitches',n})),
 ...earlyCookies.filter(r=>r.kind==='stitches')
].sort((a,b)=>a.n-b.n).concat(
 percentages.map(([n,name])=>({id:`percent-${n}`,name,kind:'percent',n})),
 earlyCookies.filter(r=>r.kind!=='stitches'),
 {id:'colour-1',name:'A splash of colour',kind:'colour',n:1},
 {id:'colour-5',name:'Colour collector',kind:'colour',n:5},
 {id:'colour-10',name:'Palette Explorer',kind:'colour',n:10},
 {id:'colour-25',name:'Full Spectrum',kind:'colour',n:25},
 {id:'corner-1',name:'First Corner',kind:'corner'},
 {id:'palette-all',name:'Pattern Listener',kind:'palette'},
 {id:'parking-10',name:'Thread valet',kind:'parking',n:10}
);
export function emptyAchievements(){return{version:1,unlocked:[],discovered:false,parkEvents:0,seenColors:[]};}
// Older file readers reject unknown IDs in unlocked. Keep the extra cookies
// in an optional field at the JSON file boundary, including a park-only start.
export function fileAchievements(a){
 const extra=a.unlocked.flatMap((id,index)=>earlyIds.has(id)?[[index,id]]:[]);
 if(!extra.length)return a;
 const unlocked=a.unlocked.filter(id=>!earlyIds.has(id));
 return {...a,unlocked,discovered:a.discovered&&unlocked.length>0,
  extraCookies:{unlocked:extra,discovered:a.discovered}};
}
export function validateAchievements(a){
 const seenColors=a?.seenColors??[],extra=a?.extraCookies;
 if(!a||a.version!==1||typeof a.discovered!=='boolean'||!Number.isSafeInteger(a.parkEvents)||a.parkEvents<0||
    !Array.isArray(a.unlocked)||a.unlocked.length>RULES.length||a.discovered&&!a.unlocked.length||
    !Array.isArray(seenColors)||seenColors.length>105||new Set(seenColors).size!==seenColors.length||
    seenColors.some(i=>!Number.isSafeInteger(i)||i<0||i>=105))throw new AppError('invalidAchievements');
 if(extra!==undefined&&(!Array.isArray(extra?.unlocked)||!extra.unlocked.length||extra.unlocked.length>earlyIds.size||
    typeof extra.discovered!=='boolean'))throw new AppError('invalidAchievements');
 const unlocked=[...a.unlocked];
 let last=-1;
 for(const entry of extra?.unlocked??[]){
  if(!Array.isArray(entry)||entry.length!==2)throw new AppError('invalidAchievements');
  const [index,id]=entry;
  if(!Number.isInteger(index)||index<=last||index>unlocked.length||!earlyIds.has(id))throw new AppError('invalidAchievements');
  unlocked.splice(index,0,id);
  last=index;
 }
 if(new Set(unlocked).size!==unlocked.length||unlocked.some(id=>!RULES.some(r=>r.id===id)))throw new AppError('invalidAchievements');
 return {version:1,unlocked,discovered:a.discovered||Boolean(extra?.discovered),parkEvents:a.parkEvents,seenColors:[...seenColors]};
}
export function mergeAchievements(a,b){a=validateAchievements(a);b=validateAchievements(b);return{version:1,unlocked:[...new Set([...a.unlocked,...b.unlocked])],discovered:a.discovered||b.discovered,parkEvents:Math.max(a.parkEvents,b.parkEvents),seenColors:[...new Set([...a.seenColors,...b.seenColors])]};}
function hasCorner(pattern,states){
 const {width,height,cells}=pattern;
 if(width<10||height<10)return false;
 return [[0,0],[0,width-10],[height-10,0],[height-10,width-10]].some(([y,x])=>{
  let hasStitches=false;
  for(let row=y;row<y+10;row++){
   for(let col=x;col<x+10;col++){
    const index=row*width+col;
    if(cells[index]===null)continue;
    hasStitches=true;
    if(states&&states[index]!==2)return false;
   }
  }
  return hasStitches;
 });
}
export function stitchCount(pattern){return pattern.cells.reduce((total,cell)=>total+(cell!==null),0);}
export function availableRules(pattern){const used=new Set(pattern.cells);used.delete(null);const colors=used.size,total=stitchCount(pattern);return RULES.filter(r=>r.kind!=='stitches'||r.n<=total).filter(r=>!['colour','started'].includes(r.kind)||r.n<=colors).filter(r=>r.kind!=='corner'||hasCorner(pattern));}
export function updateAchievements(progress,{ownAction=false,parked=false,viewedColor=null}={}){
 const a=progress.achievements;if(Number.isSafeInteger(viewedColor)&&viewedColor>=0&&viewedColor<progress.pattern.palette.length&&!a.seenColors.includes(viewedColor))a.seenColors.push(viewedColor);if(ownAction&&parked)a.parkEvents=Math.min(Number.MAX_SAFE_INTEGER,a.parkEvents+1);
 const counts=progress.counts(),totals=Array(progress.pattern.palette.length).fill(0);for(const c of progress.pattern.cells)if(c!==null)totals[c]++;
 const started=counts.done.filter(n=>n>0).length;
 const finished=totals.filter((n,i)=>n>0&&counts.done[i]===n).length;
 const newly=availableRules(progress.pattern).filter(r=>!a.unlocked.includes(r.id)&&({stitches:()=>counts.totalDone>=r.n,percent:()=>counts.totalDone*100>=progress.totalStitches*r.n,started:()=>started>=r.n,colour:()=>finished>=r.n,corner:()=>hasCorner(progress.pattern,progress.states),palette:()=>a.seenColors.length>=progress.pattern.palette.length,parking:()=>a.parkEvents>=r.n}[r.kind])());
 a.unlocked.push(...newly.map(r=>r.id));if(ownAction&&newly.length)a.discovered=true;return ownAction?newly:[];
}
