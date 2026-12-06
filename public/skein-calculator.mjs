export const fabricCounts=Object.freeze([10,12,14,16,18,20,22,28,32,36,40,44]);

// Average cross stitches per 8 m, six-strand skein, using two strands.
// Lord Libidan's published measurements cover these effective fabric counts.
const stitchesPerSkein=new Map([[10,1250],[12,1500],[14,1750],[16,1950],[18,2250],[20,2500],[22,2750]]);
const pokemonOriginal='2cf92f68eefea57248b2f2c10027e7582abbdf69488fd100c264a48f04d0032c';
const decimetresPerSkein=80;

export function defaultSkeinSettings(pattern){
 return {fabricCount:pattern.sourceHash===pokemonOriginal?14:18,strands:2,over:1};
}

export function safeSkeinSettings(value){
 if(!value||!fabricCounts.includes(value.fabricCount)||!Number.isInteger(value.strands)
  ||value.strands<1||value.strands>6||![1,2].includes(value.over))return undefined;
 return {fabricCount:value.fabricCount,strands:value.strands,over:value.over};
}

export function calculateSkeins(palette,done,settings,{remaining=false,flossUsage}={}){
 const {fabricCount,strands,over}=settings;
 const stitchesPerInch=fabricCount/over;
 const capacity=stitchesPerSkein.get(stitchesPerInch);
 const usesMetres=flossUsage?.fabricCount===fabricCount&&flossUsage.strands===strands&&flossUsage.over===over;
 const supported=usesMetres||capacity!==undefined;
 const colours=new Map();
 for(const [index,colour] of palette.entries()){
  const stitches=colour.count-(remaining?done[index]:0);
  if(!stitches)continue;
  const code=colour.dmc.toUpperCase();
  const row=colours.get(code)??{dmc:colour.dmc,hex:colour.hex,stitches:0};
  row.stitches+=stitches;
  // Pattern figures are in tenths of a metre and have exactly one row per colour.
  if(usesMetres){
   const length=flossUsage.decimetres[index];
   row.skeins=length*stitches/(decimetresPerSkein*colour.count);
   row.amount=length*stitches/(10*colour.count);
  }
  colours.set(code,row);
 }
 const rows=[...colours.values()].map(row=>{
  if(!supported)return {...row,amount:null,whole:null};
  const skeins=usesMetres?row.skeins:row.stitches*strands/(2*capacity);
  return {dmc:row.dmc,hex:row.hex,stitches:row.stitches,amount:usesMetres?row.amount:skeins,whole:Math.ceil(skeins)};
 });
 return {stitchesPerInch,usesMetres,supported,rows};
}
