import {derive} from './mechanics.js';
import {currencyLabel} from './settings.js';
import {woundCapacity,applyState,spendBenny} from './combat.js';
import {ITEM_TYPES,RESOURCE_LIMITS} from './model.js';
import {icon} from './ui.js';
import {createLists} from './sheet-list.js';
import {itemImageUrl} from './item-editor.js';
import {alphabeticalRows} from './workflow.js';
import {ATTRIBUTES,CONDITIONS,PHYSICAL,allRows,applyAmount,attributeTrait,dieText,favoriteKeys,findRow,isExtra,moveInOrder,paragraphs,parseAmount,penaltySources,powerPools,reorderRows,signed,skillTrait,statSources,toggleFavorite,traitSources,weaponRange,weaponSkill} from './sheet-data.js';

const numeric=(value,fallback=0)=>value===''||value==null||!Number.isFinite(Number(value))?fallback:Number(value);
const FEATURES=['edges','hindrances','ancestries','racialFeatures','effects'];
const typesOf=collection=>ITEM_TYPES.filter(type=>type.collection===collection).map(type=>type.id);
const RANKS=['novice','seasoned','veteran','heroic','legendary'];
const RECOVERY={shaken:'shaken',stunned:'stunned',incapacitated:'incapacitation',bleedingOut:'bleeding'};
const TOOLBAR_ROWS=8;

/** The visible sheet: banner, numbers, attributes, conditions and either tabs or the single page of an Extra. */
export function createBoard(env){
  const {doc,shell,t,api,context,signal,storage,notice,actions}=env;
  const d=()=>env.draft(),can=()=>env.canEdit(),rules=()=>env.rules();
  const el=(tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  let tab='main',edit=false,saved={};
  const prefs={get:()=>saved,set(group,key,value){saved={...saved,[group]:{...saved[group],[key]:value}};void storage?.local.set('sheet-view',saved).catch(()=>{});}};
  const ready=storage?.local.get('sheet-view').then(value=>{if(value&&typeof value==='object')saved=value;}).catch(()=>{});
  const lists=createLists({doc,t,signal,root:shell,locale:()=>api.i18n.locale,prefs});
  const totals=()=>derive(d(),{rules:rules()});
  const column=(id,label,width,priority,always=false)=>({id,label:label?t(label):'',width,priority,always});

  // ---- controls
  function control(cls,label,run,{text,glyph,disabled=false,key,pressed}={}){
    const node=el('button',cls,text);node.type='button';node.disabled=disabled;
    node.onclick=event=>{event.stopPropagation();if(node.getAttribute('aria-busy'))return;node.setAttribute('aria-busy','true');void env.tracked(()=>run(event),node).catch(()=>{}).finally(()=>node.removeAttribute('aria-busy'));};
    if(glyph)node.prepend(icon(doc,glyph));if(label){node.setAttribute('aria-label',label);if(!text)node.title=label;}
    if(key)node.dataset.gwsKey=key;if(pressed!==undefined)node.setAttribute('aria-pressed',String(pressed));return node;
  }
  const write=(path,value)=>{env.changed(path,value);render();};
  /** Click a number and type -2, +5 or 20. Enter applies, Escape leaves it as it was. */
  function amount({label,text,current,apply,key,disabled=!can()}){
    const host=el('span','gws-amount'),show=el('button','gws-amount-value',text);show.type='button';show.disabled=disabled;show.setAttribute('aria-label',`${label} · ${text}`);show.dataset.gwsKey=key;host.append(show);
    show.onclick=event=>{
      event.stopPropagation();const release=env.hold(),input=el('input');let done=false;host.dataset.open='true';
      input.type='text';input.inputMode='text';input.maxLength=8;input.value=String(current);input.autocomplete='off';input.setAttribute('aria-label',label);input.dataset.gwsKey=key;
      const finish=accept=>{
        if(done)return;const typed=accept?parseAmount(input.value):null;if(accept&&!typed){input.setAttribute('aria-invalid','true');return;}
        done=true;release();delete host.dataset.open;const next=typed&&Math.trunc(applyAmount(current,typed));
        if(typed&&next!==numeric(current))apply(next);else{host.replaceChildren(show);show.focus();}
      };
      input.oninput=()=>input.removeAttribute('aria-invalid');
      input.onkeydown=pressed=>{if(!['Enter','Escape'].includes(pressed.key))return;pressed.preventDefault();pressed.stopPropagation();finish(pressed.key==='Enter');};
      input.onblur=()=>queueMicrotask(()=>{if(!done)finish(!!parseAmount(input.value));});
      host.replaceChildren(input);input.focus();input.select();
    };
    return host;
  }
  function pips(value,max,label,set,key,describe){
    const box=el('span','gws-pips');box.setAttribute('role','group');box.setAttribute('aria-label',`${label} ${value} / ${max}`);
    for(let index=1;index<=max;index++){const name=describe?describe(index):`${label} ${index}`;box.append(control('gws-pip',name,()=>set(value===index?index-1:index),{pressed:index<=value,disabled:!can(),key:`${key}-${index}`}));}
    return box;
  }
  function meter(value,max,label,apply,key){
    const box=el('span','gws-meter');box.style.setProperty('--gws-fill',`${max?Math.min(100,value/max*100):0}%`);
    box.append(amount({label,text:max?`${value} / ${max}`:String(value),current:value,key,apply:next=>apply(max?Math.min(max,next):next)}));return box;
  }
  const link=(label,run,options={})=>control('gws-link-button','',run,{text:label,...options});

  // ---- banner
  function banner(){
    const view=env.view(),sheet=d(),box=el('header','gws-banner'),source=itemImageUrl(view.portraitUrl||view.tokenUrl,doc.baseURI);
    if(source){const image=el('img','gws-portrait');image.src=source;image.alt=t('sheet.portrait');image.style.objectPosition=`50% ${numeric(sheet.profile.portraitY,20)}%`;box.append(image);box.classList.add('gws-banner--portrait');}
    if(edit)box.append(env.field('core.name',()=>t('common.name'),{className:'gws-name',maxLength:120,placeholder:()=>t('sheet.namePlaceholder')}));
    else box.append(el('h2','',view.canEdit||env.name()?env.name():t('sheet.untitled')));
    const line=el('p','gws-identity-line'),extra=isExtra(sheet),advances=numeric(sheet.identity.advances);
    for(const part of [t(extra?'rules.extra':'rules.wildCard'),sheet.identity.ancestry,sheet.identity.concept,extra?'':rankText(),extra||!advances?'':t(advances===1?'sheet.advance':'sheet.advances',{count:advances})])if(String(part||'').trim())line.append(el('span','',String(part)));
    box.append(line);
    if(view.canEdit){
      const row=el('div','gws-banner-actions'),locked=!can(),toggle=control('gws-head-button',t('sheet.editMode'),()=>{edit=!edit;render();},{glyph:'edit',pressed:edit,key:'edit'});toggle.dataset.gwsEditMode='';
      const text=(label,glyph,run,key,data)=>{const node=control('gws-head-button gws-head-text','',run,{text:label,glyph,disabled:locked,key});Object.assign(node.dataset,data);return node;};
      if(edit)row.append(toggle,text(t('sheet.images'),'image',env.openImages,'images',{gwsImages:''}),text(t('rules.characterSettings'),'settings',env.openSettings,'settings',{gwsSettings:''}));
      else{
        row.append(...actions.main().map(action=>text(action.label,action.glyph,action.run,`action-${action.id}`,{gwsAction:action.id})));
        const more=control('gws-head-button gws-head-text gws-action-menu','',event=>lists.menu(actions.more().map(item=>({id:item.id,label:item.label,run:()=>env.tracked(item.run,more).catch(()=>{})})),event.currentTarget||more),{text:t('common.actions'),glyph:'dots',disabled:locked,key:'actions'});more.setAttribute('aria-haspopup','menu');
        row.append(more,toggle);
      }
      box.append(row);
    }
    box.append(env.saveLine());return box;
  }
  function rankText(){const rank=totals().rank;return RANKS.includes(rank)?t(`rules.rank.${rank}`):String(rank||'');}

  // ---- numbers
  function vital(id,label,node,rows){const box=el('div','gws-vital');box.dataset.gwsVital=id;const small=el('small','',label);box.append(small,node);if(rows)lists.sources(node.matches('button')?node:Object.assign(node,{tabIndex:0}),rows);return box;}
  function statField(key,label){
    const input=el('input'),automatic=d().calculation.automatic,manual=automatic?d().overrides[key]:d().stats[key];input.type='number';input.step='any';input.value=manual??'';input.placeholder=String(totals()[key]);input.dataset.gwsPath=`stats.${key}`;input.setAttribute('aria-label',label);input.disabled=!can();
    input.oninput=()=>{if(input.validity.valid)env.changed(automatic?`overrides.${key}`:`stats.${key}`,input.value===''?automatic?null:'':Number(input.value));};return input;
  }
  function vitals(){
    const sheet=d(),stats=totals(),box=el('section','gws-vitals');box.setAttribute('aria-label',t('sheet.resources'));
    const number=(key,text,run)=>edit?statField(key,t(`stat.${key}`)):run?control('gws-roll',`${t(`stat.${key}`)} ${text} · ${t('rules.runningRoll')}`,run,{text,disabled:!can(),key:`stat-${key}`}):el('b','',text);
    const source=key=>edit?null:()=>[...statSources(sheet,key,rules()),...(key==='pace'?[{key:'rules.runningDie',text:`d${stats.runningDie}${stats.runningModifier?signed(stats.runningModifier):''}`}]:[])];
    box.append(vital('parry',t('stat.parry'),number('parry',String(stats.parry)),source('parry')),
      vital('toughness',t('stat.toughness'),number('toughness',stats.armor?`${stats.toughness} (${stats.armor})`:String(stats.toughness)),source('toughness')),
      vital('pace',t('stat.pace'),number('pace',String(stats.pace),actions.running),source('pace')));
    const capacity=woundCapacity(sheet);
    for(const [key,max]of [['wounds',capacity],['fatigue',RESOURCE_LIMITS.fatigue]]){
      if(!max&&!numeric(sheet.resources[key]))continue;const label=t(`resource.${key}`);
      const node=pips(numeric(sheet.resources[key]),Math.max(max,numeric(sheet.resources[key])),label,value=>write(`resources.${key}`,value),key,index=>`${label} ${index} · −${Math.min(index,RESOURCE_LIMITS[key])}`);
      node.classList.add(`gws-pips--${key}`);box.append(vital(key,label,node));
    }
    const bennies=numeric(sheet.resources.bennies);
    if(!isExtra(sheet)||bennies||edit){
      const node=el('span','gws-stepper'),label=t('resource.bennies'),set=value=>write('resources.bennies',Math.max(0,value));
      node.append(control('gws-step',t('sheet.spendBenny'),()=>set(bennies-1),{text:'−',disabled:!can()||!bennies,key:'benny-less'}),amount({label,text:String(bennies),current:bennies,key:'bennies',apply:set}),control('gws-step',t('sheet.gainBenny'),()=>set(bennies+1),{text:'+',disabled:!can(),key:'benny-more'}));
      box.append(vital('bennies',label,node));
    }
    if(rules().noPowerPoints!==true)for(const pool of powerPools(sheet).slice(0,2))box.append(vital(`pool-${pool.id||'main'}`,pool.name||t('resource.powerPoints'),meter(pool.current,pool.max,pool.name||t('resource.powerPoints'),value=>setPool(pool,value),`pool-${pool.id||'main'}`)));
    return box;
  }
  const setPool=(pool,value)=>{if(!pool.id)return write('resources.powerPoints',value);write('arcanePools',d().arcanePools.map(entry=>entry.id===pool.id?{...entry,current:value}:entry));};

  // ---- attributes and conditions
  const favoriteItem=key=>can()&&{id:'favorite',label:t(favoriteKeys(d()).includes(key)?'sheet.unfavorite':'sheet.favorite'),run:()=>write('favorites',toggleFavorite(d(),key))};
  function attributes(){
    const box=el('section','gws-attributes');box.setAttribute('aria-label',t('sheet.attributes'));
    for(const {id,labelKey}of ATTRIBUTES){
      const card=el('div','gws-attribute'),name=t(labelKey),trait=attributeTrait(d(),id),die=control('gws-die',`${t('rules.rollAttribute',{name})} · ${dieText(trait)}`,()=>actions.attribute(id),{text:dieText(trait),glyph:`d${trait.die}`,disabled:!can(),key:`attribute-${id}`});
      card.dataset.attribute=id;die.dataset.die=String(trait.die);die.removeAttribute('title');lists.sources(die,()=>traitSources(d(),trait,{attribute:id,rules:rules()}));
      die.oncontextmenu=event=>{event.preventDefault();lists.menu([favoriteItem(`attribute:${id}`)],die);};if(can())lists.draggable(die,{kind:'attribute',key:`attribute:${id}`});
      card.append(el('small','',name));
      if(edit)card.append(control('gws-step',t('common.decrease',{name}),()=>env.stepAttribute(id,-1),{text:'−',disabled:!can(),key:`less-${id}`}),die,control('gws-step',t('common.increase',{name}),()=>env.stepAttribute(id,1),{text:'+',disabled:!can(),key:`more-${id}`}),control('gws-tool',t('sheet.editAttribute',{name}),()=>env.editAttribute(id),{glyph:'edit',disabled:!can(),key:`edit-${id}`}));
      else card.append(die);
      box.append(card);
    }
    return box;
  }
  function conditions(){
    const sheet=d(),box=el('section','gws-states'),chips=el('div','gws-chips');box.setAttribute('aria-label',t('sheet.conditions'));
    for(const id of CONDITIONS){const chip=control('gws-chip','',()=>env.replaceSheet(applyState(d(),id,!d().status[id])),{text:t(`status.${id}`),pressed:sheet.status[id]===true,disabled:!can(),key:`condition-${id}`});chip.dataset.gwsCondition=id;chips.append(chip);}
    box.append(chips);const row=el('div','gws-recovery');
    const penalty=penaltySources(sheet,{rules:rules()}).reduce((sum,entry)=>sum+entry.value,0);
    if(penalty){const node=el('span','gws-penalty',`${t('sheet.penalty')} `);node.append(el('b','',signed(penalty)));node.tabIndex=0;lists.sources(node,()=>penaltySources(d(),{rules:rules()}));row.append(node);}
    if(can()){
      for(const [status,kind]of Object.entries(RECOVERY))if(sheet.status[status])row.append(link(t(`rules.recover.${kind}`),()=>actions.recovery(kind),{key:`recover-${kind}`}));
      if(sheet.status.shaken&&numeric(sheet.resources.bennies)>0)row.append(link(t('rules.unshakeBenny'),()=>env.replaceSheet(spendBenny(d(),'unshake')),{key:'unshake'}));
      if(sheet.status.bound||sheet.status.entangled)row.append(link(t('rules.escape'),actions.escape,{key:'escape'}));
    }
    if(row.childElementCount)box.append(row);return box;
  }

  // ---- rows
  const unit=()=>d().load.unit;
  /** The saved expression keeps Str; the sheet shows it in the reader's language. */
  const damageText=value=>String(value).replace(/\b(?:str|strength)\b/gi,t('attribute.short.strength'));
  const toggleCell=(label,value,run,key)=>control('gws-dot',label,run,{pressed:value,disabled:!can(),key});
  const usesOf=entry=>{
    const data=entry.data,[path,maxPath]=entry.type==='weapon'?['shots','capacity']:entry.type==='consumable'?['uses','maxUses']:entry.type==='arcane-device'?['powerPoints','powerPointsMax']:[];
    if(!path||data[path]===''&&!numeric(data[maxPath]))return null;const value=numeric(data[path]),max=numeric(data[maxPath]);return {path,value,max,text:max?`${value}/${max}`:String(value)};
  };
  function menuOf(collection,entry){
    const key=`item:${entry.id}`,uses=usesOf(entry);
    return [favoriteItem(key),{id:'read',label:t('sheet.read'),run:()=>env.openItem(collection,entry,false)},
      can()&&{id:'edit',label:t('common.edit'),run:()=>env.openItem(collection,entry,true)},
      can()&&entry.type==='weapon'&&{id:'damage',label:t('rules.rollDamage'),run:()=>env.tracked(()=>actions.damage(entry)).catch(()=>{})},
      can()&&entry.type==='weapon'&&uses?.max>uses?.value&&{id:'reload',label:t('sheet.reloadWeapon'),run:()=>setData(collection,entry,uses.path,uses.max)},
      can()&&collection==='inventory'&&equipable(entry)&&{id:'equip',label:t(entry.equipped?'sheet.unequip':'sheet.equip'),run:()=>setEquipped(collection,entry,!entry.equipped)},
      can()&&{id:'duplicate',label:t('sheet.duplicate'),run:()=>env.duplicate(collection,entry)},
      {id:'chat',label:t('sheet.toChat'),run:()=>env.toChat(entry)},
      can()&&{id:'remove',label:t('common.remove'),run:()=>env.removeItem(collection,entry)}];
  }
  const setData=(collection,entry,path,value)=>{env.updateItem(collection,entry.id,item=>{item.data[path]=value;if(path==='quantity')item.quantity=value;});render();};
  const setEquipped=(collection,entry,value)=>{env.updateItem(collection,entry.id,item=>{item.equipped=item.data.equipped=value;});render();};
  const equipable=entry=>['weapon','armor','equipment','arcane-device'].includes(entry.type);
  function use(entry){
    const run={weapon:()=>actions.attack(entry),power:()=>actions.cast(entry),skill:()=>actions.skill(entry)}[entry.type];
    return run&&can()?()=>env.tracked(run).catch(()=>{}):null;
  }
  function rowFor(collection,entry,extra={}){
    const data=entry.data,uses=usesOf(entry),quantity=numeric(entry.quantity,1),name=entry.name||t('item.untitled'),cells={},plain={};
    if(entry.type==='weapon'){
      const skill=weaponSkill(d(),entry);cells.hit=skill?dieText(skillTrait(d(),skill)):'d4−2';
      const written=damageText(data.damage);
      if(data.damage!==''){cells.damage=control('gws-roll',`${t('rules.rollDamage')} · ${name} · ${written}`,()=>actions.damage(entry),{text:written,disabled:!can(),key:`damage-${entry.id}`});cells.damage.removeAttribute('title');plain.damage=written;}
      cells.range=weaponRange(data)||(data.attackType==='melee'&&numeric(data.reach)?String(numeric(data.reach)):'');cells.ap=numeric(data.armorPiercing)?String(data.armorPiercing):'';
    }
    if(entry.type==='power'){const skill=d().skills.find(row=>row.id===(data.skillId||d().arcanePools.find(pool=>pool.id===data.poolId)?.skillId));if(skill)cells.hit=dieText(skillTrait(d(),skill));cells.range=String(data.range||'');cells.duration=String(data.duration||'');if(rules().noPowerPoints!==true&&data.powerPoints!=='')cells.uses=cells.cost=String(data.powerPoints);}
    if(uses){const label=t({weapon:'item.field.shots',consumable:'item.field.uses'}[entry.type]||'item.field.powerPoints');cells.uses=amount({label:`${label} · ${name}`,text:uses.text,current:uses.value,key:`uses-${entry.id}`,apply:value=>setData(collection,entry,uses.path,uses.max?Math.min(uses.max,value):value)});plain.uses=uses.text;}
    if(collection==='inventory'){
      cells.value=entry.type==='armor'?numeric(data.kind==='shield'?data.parryBonus:data.protection)?signed(numeric(data.kind==='shield'?data.parryBonus:data.protection)):'':entry.type==='weapon'?damageText(data.damage||''):'';
      cells.quantity=amount({label:`${t('common.quantity')} · ${name}`,text:String(quantity),current:quantity,key:`quantity-${entry.id}`,apply:value=>setData(collection,entry,'quantity',value)});plain.quantity=quantity===1?'':`×${quantity}`;
      if(numeric(data.weight))cells.weight=`${Math.round(numeric(data.weight)*quantity*100)/100} ${data.weightUnit||unit()}`;
      if(equipable(entry)){cells.equipped=toggleCell(`${t('common.equipped')} · ${name}`,entry.equipped===true,()=>setEquipped(collection,entry,!entry.equipped),`equipped-${entry.id}`);plain.equipped=entry.equipped?t('common.equipped'):'';}
    }
    if(entry.type==='effect'){cells.remaining=numeric(data.remaining)?t('sheet.rounds',{count:numeric(data.remaining)}):String(data.duration||'');cells.enabled=toggleCell(`${t('common.active')} · ${name}`,data.active===true,()=>setData(collection,entry,'active',!data.active),`active-${entry.id}`);plain.enabled=t(data.active?'common.yes':'common.no');}
    const sub={edge:data.rank,power:data.rank,hindrance:data.severity,effect:data.category,'racial-feature':data.ancestry,equipment:data.category,consumable:data.category,weapon:data.category}[entry.type];
    if(extra.count&&['weapon','arcane-device'].includes(entry.type)&&entry.equipped){delete cells.equipped;delete plain.equipped;}
    return {id:entry.id,entryId:entry.id,name,sub:[sub,collection==='inventory'&&extra.count&&quantity!==1?`×${quantity}`:''].filter(Boolean).join(' · '),search:[data.description,data.notes].join(' '),cells,plain,favorite:`item:${entry.id}`,data:{gwsItemType:entry.type},off:entry.type==='effect'&&!data.active||extra.count&&quantity===0,
      use:use(entry),read:()=>env.openItem(collection,entry,false),open:()=>env.openItem(collection,entry,true),menu:()=>menuOf(collection,entry),
      tools:()=>[control('gws-tool',`${t('common.edit')} · ${name}`,()=>env.openItem(collection,entry,true),{glyph:'edit'}),control('gws-tool',t('sheet.removeItem',{name}),()=>env.removeItem(collection,entry),{glyph:'trash',disabled:!can()})]};
  }
  const rowsOf=(collection,keep=()=>true,extra)=>d()[collection].filter(keep).map(entry=>rowFor(collection,entry,extra));
  const add=types=>edit&&can()?link(`+ ${t('common.add')}`,()=>env.addItem(types),{key:`add-${types[0]}`}):null;
  const section=(id,title,rows,types,extra={})=>({id,title,rows,keep:edit&&!!types,adder:types?add(types):null,...extra});
  const moveRow=collection=>(id,before,ids)=>write(collection,reorderRows(d()[collection],ids,id,before));

  // ---- favorites and what a turn uses
  const moveFavorite=(key,before)=>{const keys=favoriteKeys(d());write('favorites',moveInOrder(keys.includes(key)?keys:[...keys,key],key,before));};
  function favorites(){
    return favoriteKeys(d()).map(key=>{
      const [kind,id]=key.split(':');
      if(kind==='attribute'){const trait=attributeTrait(d(),id),name=t(`attribute.${id}`);return {id:key,favorite:key,name,cells:{hit:dieText(trait)},plain:{},use:can()?()=>env.tracked(()=>actions.attribute(id)).catch(()=>{}):null,menu:()=>[favoriteItem(key)]};}
      const found=findRow(d(),id);if(!found)return null;const row=rowFor(found.collection,found.entry,{count:true});
      if(found.entry.type==='skill')row.cells.hit=dieText(skillTrait(d(),found.entry));
      for(const name of ['value','quantity','weight','equipped'])delete row.cells[name];return {...row,id:key};
    }).filter(Boolean);
  }
  const turnColumns=()=>[column('hit','item.type.skill',54,5),column('damage','common.damage',84,4),column('range','item.field.range',84,3),column('ap','sheet.ap',34,1),column('uses','sheet.uses',58,2)];
  const weaponLabels=()=>({uses:t('item.field.shots')}),powerLabels=()=>({uses:t('sheet.pp')});
  function activePowers(){
    const rows=d().activePowers.filter(entry=>entry.active);if(!rows.length)return null;
    const list=el('div','gws-active-powers');
    for(const power of rows){const line=el('div','gws-active-power');line.dataset.gwsActivePower=power.id;line.append(el('b','',power.name),el('span','',power.remainingRounds===null?t('rules.manualDuration'):t('rules.roundsLeft',{count:power.remainingRounds})));if(can())line.append(link(t('rules.maintain'),()=>actions.maintain(power.id)),link(t('rules.endPower'),()=>actions.end(power.id)));list.append(line);}
    return {id:'active-powers',title:t('rules.activePowers'),rows:[],body:list};
  }
  function turnSections(){
    const pinned=new Set(favoriteKeys(d())),free=entry=>!pinned.has(`item:${entry.id}`);
    return [{id:'favorites',title:t('sheet.favorites'),rows:favorites(),keep:edit,ordered:true,move:moveFavorite,drop:source=>moveFavorite(source.key,null)},
      activePowers(),
      section('attacks',t('sheet.attacks'),rowsOf('inventory',entry=>entry.type==='weapon'&&entry.equipped&&free(entry),{count:true}),['weapon'],{labels:weaponLabels()}),
      section('powers',t('collection.powers'),rowsOf('powers',free),edit&&!hasPowers()?null:['power'],{labels:powerLabels()}),
      section('devices',t('sheet.devices'),rowsOf('inventory',entry=>entry.type==='arcane-device'&&entry.equipped&&free(entry),{count:true}),null,{labels:powerLabels()}),
      section('consumables',t('sheet.consumables'),rowsOf('inventory',entry=>entry.type==='consumable'&&entry.data.carried!==false&&free(entry),{count:true}),null)].filter(Boolean);
  }
  const hasPowers=()=>!!(d().powers.length||d().arcanePools.length||d().activePowers.length||powerPools(d()).length);
  /** In edit mode "+ Add" follows the title of its section. */
  const prepare=sections=>sections.map(({adder,...entry})=>adder?{...entry,extra:adder}:entry);
  function listPanel(id,{sections,columns,move,head=[]}){
    const box=el('div','gws-tab-panel');let view;
    const draw=()=>{const next=lists.list(id,{sections:prepare(sections()),columns:columns(),edit,move});if(view)view.replaceWith(next);else box.append(next);view=next;lists.fit();};
    box.append(...head.filter(Boolean));
    if(sections().reduce((sum,entry)=>sum+entry.rows.length,0)>(edit&&move?1:TOOLBAR_ROWS))box.append(lists.toolbar(id,{filters:[],placeholder:t('common.search'),redraw:draw}));
    draw();return box;
  }

  // ---- panels
  function skills(){
    const box=el('section','gws-skills'),head=el('h3','',t('collection.skills'));if(edit)head.append(add(['skill'])||'');box.append(head);
    for(const entry of alphabeticalRows(d().skills,api.i18n.locale)){
      const key=`item:${entry.id}`,trait=skillTrait(d(),entry),attribute=entry.data.attribute;
      if(edit){
        const row=el('div','gws-skill-edit');row.dataset.entryId=entry.id;row.dataset.gwsSkill=entry.id;
        const select=(label,options,value,change,data)=>{const node=el('select');node.setAttribute('aria-label',`${label} · ${entry.name}`);node.disabled=!can();Object.assign(node.dataset,data,{gwsKey:`${Object.keys(data)[0]}:${entry.id}`});for(const [id,text]of options){const option=el('option','',text);option.value=id;node.append(option);}node.value=value;node.onchange=()=>{env.updateItem('skills',entry.id,item=>change(item,node.value));};return node;};
        const modifier=el('input');modifier.type='number';modifier.step='1';modifier.value=numeric(entry.data.modifier)||'';modifier.placeholder='0';modifier.dataset.gwsKey=`skill-modifier:${entry.id}`;modifier.disabled=!can();modifier.setAttribute('aria-label',`${t('common.modifier')} · ${entry.name}`);modifier.oninput=()=>{if(modifier.validity.valid)env.updateItem('skills',entry.id,item=>{item.data.modifier=modifier.value===''?'':Number(modifier.value);});};
        row.append(control('gws-skill-name','',()=>env.openItem('skills',entry,true),{text:entry.name||t('item.untitled'),key:`row-skills:${entry.id}`}),
          select(t('item.field.attribute'),[['','—'],...ATTRIBUTES.map(({id,labelKey})=>[id,t(labelKey)])],attribute||'',(item,value)=>{item.data.attribute=value;},{gwsSkillAttribute:entry.id}),
          select(t('common.die'),[['','—'],...[4,6,8,10,12].map(die=>[String(die),`d${die}`])],String(entry.data.die||''),(item,value)=>{item.data.die=value?Number(value):'';},{gwsSkillDie:entry.id}),modifier,
          control('gws-tool',t('sheet.removeItem',{name:entry.name}),()=>env.removeItem('skills',entry),{glyph:'trash',disabled:!can()}));
        box.append(row);continue;
      }
      const row=control('gws-skill','',()=>actions.skill(entry),{disabled:!can(),key:`skill-${entry.id}`});row.dataset.entryId=entry.id;row.dataset.gwsSkill=entry.id;
      row.append(el('span','',entry.name||t('item.untitled')),el('i','',attribute?t(`attribute.short.${attribute}`):''),el('b','',dieText(trait)));row.setAttribute('aria-label',`${entry.name} ${dieText(trait)}`);
      lists.sources(row,()=>traitSources(d(),trait,{attribute,role:entry.data.role,rules:rules()}));row.oncontextmenu=event=>{event.preventDefault();event.stopPropagation();lists.menu(menuOf('skills',entry),row,event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:undefined);};
      if(can())lists.draggable(row,{kind:'skill',key});box.append(row);
    }
    if(!edit)box.append(control('gws-skill gws-skill--untrained','',actions.untrained,{disabled:!can(),key:'skill-untrained'}));
    if(!edit)box.lastChild.append(el('span','',t('sheet.untrained')),el('i'),el('b','','d4−2'));
    return box;
  }
  function traits(){
    const sheet=d(),stats=totals(),list=el('dl'),fact=(name,value,over)=>{if(value===''||value==null||value===0)return;const line=el('div');line.append(el('dt','',name),el('dd',over?'gws-over':'',String(value)));list.append(line);};
    if(stats.size)fact(t('rules.size'),stats.size>0?`+${stats.size}`:`−${-stats.size}`);
    for(const key of ['fly','swim','burrow'])fact(t(`rules.${key}`),sheet.movements[key]);
    if(isExtra(sheet)&&stats.carried||stats.encumbered)fact(t('sheet.load'),`${Math.round(stats.carried*10)/10} / ${stats.loadLimit} ${unit()}`,stats.encumbered);
    if(sheet.profile.animalSmarts)fact(t('attribute.smarts'),t('sheet.animal'));
    if(!isExtra(sheet)&&Number(sheet.profile.wildDie)!==6)fact(t('rules.wildDie'),`d${sheet.profile.wildDie}`);
    if(!list.childElementCount)return null;const box=el('section','gws-traits');box.append(el('h3','',t('sheet.other')),list);return box;
  }
  function identity(){
    if(!edit)return null;const box=el('div','gws-edit-grid gws-identity-fields'),field=(key,options)=>env.field(`identity.${key}`,()=>t(`identity.${key}`),options);
    box.append(field('concept'),field('ancestry'));
    if(!isExtra(d()))box.append(field('advances',{number:true,min:0}));
    if(!isExtra(d())&&!d().calculation.automatic)box.append(field('rank'));
    box.append(field('player'));return box;
  }
  function core(id,sections,columns,after=[]){
    const box=el('div','gws-core'),side=el('div','gws-core-side'),list=listPanel(id,{sections,columns,move:null});list.classList.add('gws-core-list');list.append(...after.filter(Boolean));
    side.append(...[skills(),traits()].filter(Boolean));box.append(side,list);return box;
  }
  const main=()=>[identity(),core('main',turnSections,turnColumns)];
  const gearColumns=()=>[column('value','sheet.gearValue',92,2),column('equipped','common.equipped',68,4),column('quantity','sheet.quantityShort',44,5),column('weight','common.weight',64,1),column('uses','sheet.uses',58,3)];
  function gearSections(){
    const kinds=[['weapon','sheet.weapons',{value:t('common.damage'),uses:t('item.field.shots')}],['armor','sheet.armors',{value:t('sheet.protection')}],['arcane-device','sheet.devices',{uses:t('sheet.pp')}],['consumable','sheet.consumables',{}],['equipment','sheet.equipment',{}],['vehicle','sheet.vehicles',{}]];
    return kinds.map(([type,title,labels])=>section(type,t(title),rowsOf('inventory',entry=>entry.type===type),[type],{labels,move:moveRow('inventory')}));
  }
  function gearFacts(){
    const stats=totals(),box=el('div','gws-tab-facts'),settings=env.settings(),money=d().resources.currency;
    if(settings?.currency?.enabled!==false&&(edit||money!=='')){
      const label=currencyLabel(settings,t);
      if(edit)box.append(env.field('resources.currency',()=>label,{className:'gws-inline-field'}));
      else{const fact=el('span','gws-fact',`${label} `);fact.append(Number.isFinite(Number(money))?amount({label,text:String(money),current:Number(money),key:'currency',apply:value=>write('resources.currency',String(value))}):el('b','',String(money)));box.append(fact);}
    }
    const load=el('span',`gws-load${stats.encumbered?' gws-over':''}`,`${t('sheet.load')} `),bar=el('progress');bar.max=Math.max(1,stats.loadLimit);bar.value=Math.min(bar.max,stats.carried);bar.setAttribute('aria-label',t('sheet.load'));
    load.append(el('b','',`${Math.round(stats.carried*10)/10} / ${stats.loadLimit} ${unit()}`),bar);if(stats.encumbered)load.append(el('span','',t('sheet.encumbered')));load.tabIndex=0;lists.sources(load,()=>statSources(d(),'loadLimit',rules()));box.append(load);return box;
  }
  const gear=()=>[listPanel('gear',{sections:gearSections,columns:gearColumns,head:[gearFacts()],move:(id,before,ids)=>moveRow('inventory')(id,before,ids)})];
  const featureColumns=()=>[column('remaining','item.field.duration',110,1),column('enabled','common.active',50,2)];
  const featureSections=()=>FEATURES.map(collection=>section(collection,t(`collection.${collection}`),rowsOf(collection),typesOf(collection),{move:moveRow(collection)}));
  const features=()=>[listPanel('features',{sections:featureSections,columns:featureColumns,move:()=>{}})];
  const powerColumns=()=>[column('hit','item.type.skill',54,3),column('cost','sheet.pp',40,5),column('range','item.field.range',110,4),column('duration','item.field.duration',130,2)];
  function pools(){
    if(rules().noPowerPoints===true)return null;const box=el('section','gws-pools'),head=el('h3','',t('sheet.pools'));
    if(edit){
      head.append(link(`+ ${t('common.add')}`,()=>write('arcanePools',[...d().arcanePools,{id:globalThis.crypto.randomUUID(),name:'',skillId:'',current:0,max:0}]),{disabled:!can(),key:'add-pool'}));box.append(head);
      const fields=el('div','gws-pool-edit');fields.append(el('span','',t('rules.defaultPool')),env.field('resources.powerPoints',()=>t('common.current'),{number:true,min:0}),env.field('resources.powerPointsMax',()=>t('common.maximum'),{number:true,min:0}));box.append(fields);
      for(const pool of d().arcanePools){
        const row=el('div','gws-pool-edit');row.dataset.poolId=pool.id;
        const input=(key,label,number)=>{const wrap=el('label','gws-field'),node=el('input');wrap.append(el('span','',label),node);node.type=number?'number':'text';if(number)node.min='0';node.value=pool[key]??'';node.readOnly=!can();node.dataset.gwsKey=`pool-${key}:${pool.id}`;node.setAttribute('aria-label',label);node.oninput=()=>{pool[key]=number?node.value===''?'':Number(node.value):node.value;env.mark();};return wrap;};
        const wrap=el('label','gws-field'),choice=el('select');wrap.append(el('span','',t('rules.arcaneSkill')),choice);choice.setAttribute('aria-label',t('rules.arcaneSkill'));choice.dataset.gwsKey=`pool-skill:${pool.id}`;choice.disabled=!can();for(const entry of [{id:'',name:t('item.emptyValue')},...alphabeticalRows(d().skills,api.i18n.locale)]){const option=el('option','',entry.name);option.value=entry.id;choice.append(option);}choice.value=pool.skillId||'';choice.onchange=()=>{pool.skillId=choice.value;env.mark();};
        row.append(input('name',t('common.name')),input('current',t('common.current'),true),input('max',t('common.maximum'),true),wrap,control('gws-tool',t('sheet.removeItem',{name:pool.name||t('rules.pool')}),()=>env.removePool(pool),{glyph:'trash',disabled:!can()}));box.append(row);
      }
      return box;
    }
    const list=powerPools(d());if(!list.length)return null;box.append(head);
    for(const pool of list){const row=el('div','gws-pool'),skill=d().skills.find(entry=>entry.id===pool.skillId);row.dataset.poolId=pool.id;row.append(el('b','',pool.name||t('rules.defaultPool')),el('span','',skill?`${skill.name} ${dieText(skillTrait(d(),skill))}`:''),meter(pool.current,pool.max,pool.name||t('resource.powerPoints'),value=>setPool(pool,value),`tab-pool-${pool.id||'main'}`));box.append(row);}
    return box;
  }
  const powers=()=>[listPanel('powers',{sections:()=>[activePowers(),section('powers',t('collection.powers'),rowsOf('powers'),['power'],{move:moveRow('powers')})].filter(Boolean),columns:powerColumns,head:[pools()],move:moveRow('powers')})];
  function notes(){
    const box=el('div','gws-notes');
    if(edit){box.append(env.field('biography',()=>t('sheet.biography'),{area:true}),env.field('notes',()=>t('sheet.notes'),{area:true}));return [box];}
    for(const key of ['biography','notes']){const text=paragraphs(d()[key]);if(!text.length)continue;const part=el('section','gws-prose');part.append(el('h3','',t(`sheet.${key}`)),...text.map(value=>el('p','',value)));box.append(part);}
    if(d().identity.player){const part=el('p','gws-fact',`${t('identity.player')} `);part.append(el('b','',d().identity.player));box.append(part);}
    if(!box.childElementCount)box.append(el('p','gws-empty',t('common.empty')));return [box];
  }
  /** An Extra fits one page: skills beside attacks, then what it owns and can do. */
  function single(){
    const has=id=>edit||d()[id].length,sections=()=>[...turnSections().map(entry=>entry.id==='attacks'?{...entry,adder:edit?add(['weapon']):null}:entry),
      ...FEATURES.filter(has).map(collection=>section(collection,t(`collection.${collection}`),rowsOf(collection),typesOf(collection))),
      section('gear',t('sheet.equipment'),rowsOf('inventory',entry=>!(entry.type==='weapon'&&entry.equipped)&&!(entry.type==='arcane-device'&&entry.equipped)&&entry.type!=='consumable',{count:true}),PHYSICAL,{labels:{value:t('sheet.protection')}})];
    const columns=()=>[...turnColumns(),column('remaining','item.field.duration',90,1),column('enabled','common.active',46,2),column('equipped','common.equipped',68,3)];
    const text=notes()[0];return [identity(),core('extra',sections,columns,[edit&&(rules().noPowerPoints!==true)?pools():null,edit||d().biography||d().notes?text:null])];
  }
  const PANELS={main,gear,features,powers,notes};
  const tabs=()=>[['main','sheet.main'],['gear','sheet.equipment'],['features','sheet.features'],edit||hasPowers()?['powers','sheet.powers']:null,['notes','sheet.notes']].filter(Boolean);
  function navigation(prefix){
    const nav=el('nav','gws-tabs');nav.setAttribute('role','tablist');nav.setAttribute('aria-label',t('sheet.tabs'));
    for(const [id,key]of tabs()){
      const node=el('button','gws-tab',t(key));node.type='button';node.dataset.gwsTab=id;node.dataset.gwsKey=`tab-${id}`;node.id=`${prefix}-tab-${id}`;node.setAttribute('role','tab');node.setAttribute('aria-selected',String(tab===id));node.setAttribute('aria-controls',`${prefix}-panel`);node.tabIndex=tab===id?0:-1;
      node.onclick=()=>{if(tab===id)return;tab=id;render();shell.querySelector('.gws-content').scrollTop=0;};
      node.onkeydown=event=>{const all=[...nav.children],index=all.indexOf(node),next={ArrowRight:all[(index+1)%all.length],ArrowLeft:all.at(index-1),Home:all[0],End:all.at(-1)}[event.key];if(!next)return;event.preventDefault();next.focus();next.click();};
      nav.append(node);
    }
    return nav;
  }

  // ---- drawing keeps the reader's place: scroll, focus and half-typed search
  const scrollers=()=>['.gws-content','.gws-frame'].map(selector=>shell.querySelector(selector));
  function render(){
    if(signal.aborted)return;lists.closeMenu(false);lists.hideTip();
    if(!tabs().some(([id])=>id===tab))tab='main';
    const prior=scrollers().map(node=>node?.scrollTop||0),focused=shell.contains(doc.activeElement)?doc.activeElement:null,key=focused?.dataset.gwsKey,path=focused?.dataset.gwsPath,label=focused?.getAttribute('aria-label');
    let selection=null;try{if(typeof focused?.selectionStart==='number')selection=[focused.selectionStart,focused.selectionEnd,focused.selectionDirection];}catch{/* Number inputs expose no selection. */}
    const page=isExtra(d()),frame=el('div','gws-frame'),panel=el('div','gws-content');panel.dataset.gwsPanel=page?'extra':tab;panel.tabIndex=-1;
    shell.dataset.mode=edit?'edit':'play';shell.classList.toggle('gws-single',page);
    frame.append(vitals(),attributes(),conditions());
    if(!page){frame.append(navigation(env.prefix));panel.id=`${env.prefix}-panel`;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',`${env.prefix}-tab-${tab}`);}
    frame.append(panel);shell.replaceChildren(banner(),notice,frame);panel.append(...(page?single():PANELS[tab]()).filter(Boolean));lists.fit();lists.watch(panel);
    scrollers().forEach((node,index)=>{if(node)node.scrollTop=prior[index];});
    if(!focused||focused.isConnected)return;
    const next=key?shell.querySelector(`[data-gws-key="${CSS.escape(key)}"]`):path?shell.querySelector(`[data-gws-path="${CSS.escape(path)}"]`):label?[...shell.querySelectorAll('button,input,select,textarea')].find(node=>node.getAttribute('aria-label')===label):null;
    if(next&&!next.disabled){next.focus({preventScroll:true});if(selection)try{next.setSelectionRange(...selection);}catch{/* The replacement keeps the focus only. */}}
    else shell.querySelector('[data-gws-tab][aria-selected=true],[data-gws-edit-mode]')?.focus({preventScroll:true});
  }
  return {render,ready,reveal(){for(const id of ['main','extra','gear','features','powers'])lists.reveal(id);},startEditing(){edit=true;},get editing(){return edit;},rows:()=>allRows(d())};
}
