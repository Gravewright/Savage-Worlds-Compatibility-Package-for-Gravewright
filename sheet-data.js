/** What the sheet shows: rows, totals, sources, favorites and typed amounts. No DOM and no host access. */
import {ATTRIBUTES,COLLECTIONS,normalizeSheet} from './model.js';
import {derive,traitValue,penaltyBreakdown} from './mechanics.js';

const numeric=(value,fallback=0)=>value===''||value==null||!Number.isFinite(Number(value))?fallback:Number(value);
export const PHYSICAL=['weapon','armor','equipment','consumable','arcane-device','vehicle'];
export const CONDITIONS=['shaken','vulnerable','distracted','stunned','prone','entangled','bound','incapacitated','bleedingOut','dead'];
export const isExtra=sheet=>sheet.profile?.kind==='extra';
export const signed=value=>`${value<0?'−':'+'}${Math.abs(value)}`;

export function dieText(trait){
  if(trait.fixedValue!=null)return String(trait.fixedValue);
  const modifier=numeric(trait.modifier);return `d${trait.die}${modifier?signed(modifier):''}`;
}
/** The die a roll starts from, with the steps and modifiers that edges, gear and effects add. */
export function skillTrait(sheet,row){return traitValue(row.data,{sheet,attribute:row.data.attribute,skillId:row.id,untrained:row.data.untrained});}
export function attributeTrait(sheet,id){return traitValue(sheet.attributes[id],{sheet,attribute:id});}

/** Fighting for melee, Athletics for thrown weapons and Shooting for the other ranged ones. */
export function weaponSkill(sheet,weapon){
  const role={melee:'fighting',thrown:'athletics'}[weapon?.data?.attackType]||'shooting';
  return sheet.skills.find(row=>row.data.role===role)||null;
}

export function weaponRange(data){
  if(data.range!==''&&data.range!=null)return String(data.range);
  const bands=['short','medium','long'].map(key=>data.rangeBands?.[key]).filter(value=>value!==''&&value!=null);
  return bands.join('/');
}

export const allRows=sheet=>COLLECTIONS.flatMap(collection=>(sheet[collection]||[]).map(entry=>({collection,entry})));
export const findRow=(sheet,id)=>allRows(sheet).find(row=>row.entry.id===id)||null;

/** Pools in play: the main one when it has a maximum, then one for each Arcane Background. */
export function powerPools(sheet){
  const main=numeric(sheet.resources.powerPointsMax)>0||numeric(sheet.resources.powerPoints)>0
    ?[{id:'',name:'',current:numeric(sheet.resources.powerPoints),max:numeric(sheet.resources.powerPointsMax),path:'resources.powerPoints'}]:[];
  return [...main,...(sheet.arcanePools||[]).map((pool,index)=>({id:pool.id,name:pool.name||'',current:numeric(pool.current),max:numeric(pool.max),skillId:pool.skillId||'',path:`arcanePools.${index}.current`}))];
}

/** Each part of a total, named after what gives it. The parts always add up to the value on the sheet. */
export function statSources(sheet,key,rules={}){
  const state=normalizeSheet(sheet),options={rules},value=()=>derive(state,options)[key],rows=[];
  if(state.overrides[key]!=null)return [{key:'sheet.manualValue',value:value(),first:true}];
  let total=value();
  const part=(label,change)=>{change();const next=value();if(next!==total)rows.push({...label,value:total-next});total=next;};
  for(const effect of state.activePowers||[])if(effect.active!==false)part({name:effect.name},()=>{effect.active=false;});
  for(const collection of ['effects','edges','hindrances','ancestries','racialFeatures','inventory'])for(const entry of state[collection])part({name:entry.name,key:`item.type.${entry.type}`},()=>{
    if(collection==='inventory'){entry.equipped=entry.data.equipped=false;if(key==='pace'||key==='loadLimit')return;}
    entry.data.modifiers=[];
  });
  if(key==='parry')part({key:'status.defending'},()=>{state.status.defending=false;}),part({key:'status.prone'},()=>{state.status.prone=false;});
  if(key==='pace')part({key:'resource.wounds'},()=>{state.resources.wounds=0;}),part({key:'rules.load'},()=>{state.inventory=[];state.load.carried=0;state.load.encumbered=false;});
  if(key==='toughness')part({key:'stat.armor'},()=>{state.bonuses.armor=0;state.overrides.armor=null;if(!state.calculation.automatic)state.stats.armor='';});
  part({key:'rules.bonuses'},()=>{for(const id of Object.keys(state.bonuses))state.bonuses[id]=0;});
  if(key==='toughness')part({key:'rules.size'},()=>{state.stats.size=0;}),part({key:'attribute.vigor'},()=>{state.attributes.vigor={die:4,modifier:0};});
  if(key==='parry'){const skill=state.skills.find(row=>row.id===state.links.combatSkillId)||state.skills.find(row=>row.data.role==='fighting');if(skill)part({name:skill.name},()=>{state.skills=[];});}
  // A d4 already gives half its size, so Vigor keeps the two points the smallest die is worth.
  const vigor=key==='toughness'&&state.calculation.automatic?2:0;
  if(vigor){const row=rows.find(item=>item.key==='attribute.vigor');if(row)row.value+=vigor;else rows.push({key:'attribute.vigor',value:vigor});}
  return [{key:'sheet.base',value:total-vigor,first:true},...rows.reverse()];
}

/** Everything that changes the next roll of a trait, in the order the rules name it. */
export function penaltySources(sheet,options={}){
  const labels={wounds:'resource.wounds',fatigue:'resource.fatigue',conditions:'sheet.conditions',encumbrance:'rules.loadPenalty',equipment:'sheet.equipment',prone:'status.prone'},parts=penaltyBreakdown(sheet,options);
  return Object.entries(labels).filter(([key])=>parts[key]).map(([key,label])=>({key:label,value:parts[key]}));
}
export const traitSources=(sheet,trait,options)=>[{key:'common.die',text:dieText(trait),first:true},...penaltySources(sheet,options)];

// ---- typed amounts
export function parseAmount(text){
  const match=/^\s*([+\-−–]?)\s*(\d{1,6})\s*$/.exec(String(text||''));if(!match)return null;
  const value=Number(match[2]);return match[1]==='+'?{mode:'add',value}:match[1]?{mode:'subtract',value}:{mode:'set',value};
}
export function applyAmount(current,amount,max=1000000){
  const value=amount.mode==='add'?numeric(current)+amount.value:amount.mode==='subtract'?numeric(current)-amount.value:amount.value;
  return Math.max(0,Math.min(max,value));
}

// ---- order and favorites
export function moveInOrder(ids,id,before){
  if(id===before||!ids.includes(id))return [...ids];
  const next=ids.filter(value=>value!==id),index=before===null||before===undefined?next.length:next.indexOf(before);
  next.splice(index<0?next.length:index,0,id);return next;
}
/** Rows move only among the places their own section already takes in the saved collection. */
export function reorderRows(rows,sectionIds,id,before){
  const order=moveInOrder(sectionIds,id,before),known=new Map(rows.map(row=>[row.id,row])),queue=order.filter(key=>known.has(key)),inside=new Set(queue);
  return rows.map(row=>inside.has(row.id)?known.get(queue.shift()):row);
}
const FAVORITE=/^(?:item:[\w-]{1,128}|attribute:(?:agility|smarts|spirit|strength|vigor))$/;
export const favoriteKeys=sheet=>[...new Set((Array.isArray(sheet.favorites)?sheet.favorites:[]).filter(key=>typeof key==='string'&&FAVORITE.test(key)))].slice(0,60);
export function toggleFavorite(sheet,key){const keys=favoriteKeys(sheet);return keys.includes(key)?keys.filter(value=>value!==key):FAVORITE.test(key)?[...keys,key]:keys;}

export const paragraphs=text=>String(text||'').split(/\n{2,}/).map(part=>part.trim()).filter(Boolean);
export {ATTRIBUTES};
