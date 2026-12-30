/** Rules of one character: kind, derived numbers, load, initiative and advances. */
import {el, bindTranslation, bindNameOrder} from './ui.js';
import {alphabeticalRows} from './workflow.js';
import {validateProgressLedger} from './mechanics.js';

const DICE = [4, 6, 8, 10, 12];
export function openCharacterSettings({doc,t,modal,button,iconButton,field,choice,toggle,ruleChoice,section,canEdit,draft,changed,mark,locale}) {
  const node=modal( () => t('rules.characterSettings'),{width:620}),body=el(doc,'div','gws-modal-body'),grid=el(doc,'div','gws-rule-grid');
  body.append(grid);node.classList.add('gws-character-settings');node.append(body);
  grid.append(choice('profile.kind', () => t('rules.profileKind'),[['wild-card', () => t('rules.wildCard')],['extra', () => t('rules.extra')]]),toggle('calculation.automatic', () => t('rules.automatic')),
    choice('profile.role', () => t('rules.profileRole'),[['player', () => t('rules.rolePlayer')],['ally', () => t('rules.roleAlly')],['enemy', () => t('rules.roleEnemy')]]),
    choice('profile.wildDie', () => t('rules.wildDie'),DICE.map(die=>[String(die),`d${die}`])),field('profile.woundCapacity', () => t('rules.woundCapacity'),{number:true,min:0}),
    field('stats.size', () => t('rules.size'),{number:true}),field('stats.basePace', () => t('rules.basePace'),{number:true,min:1}),choice('stats.runningDie', () => t('rules.runningDie'),DICE.map(die=>[String(die),`d${die}`])),toggle('profile.animalSmarts', () => t('rules.animalSmarts')));
  const skills=[['', () => t('item.emptyValue')],...alphabeticalRows(draft().skills,locale()).map(row=>[row.id,row.name])];
  const combatSkill=choice('links.combatSkillId', () => t('rules.combatSkill'),skills),combatSelect=combatSkill.querySelector('select');
  for(const option of combatSelect.options)if(option.value)option.dataset.gwsSortName=option.textContent;
  bindNameOrder(combatSelect,()=>locale());grid.append(combatSkill);
  const derived=section( () => t('rules.statOverrides'));
  const values=el(doc,'div','gws-rule-grid');for(const key of ['parry','toughness','armor','pace','runningDie','loadLimit'])values.append(field(`overrides.${key}`, () => t(key==='runningDie'?'rules.runningDie':key==='loadLimit'?'rules.loadLimit':`stat.${key}`),{number:true}));
  derived.append(values,button( () => t('rules.clearOverrides'),()=>{for(const key of Object.keys(draft().overrides))changed(`overrides.${key}`,null);node.close();},!canEdit()));body.append(derived);
  const bonus=section( () => t('rules.bonuses')),bonusGrid=el(doc,'div','gws-rule-grid');
  for(const key of ['parry','toughness','armor','pace','running','load','woundCapacity'])bonusGrid.append(field(`bonuses.${key}`, () => t(['parry','toughness','armor','pace'].includes(key)?`stat.${key}`:`rules.${key==='load'?'loadLimit':key==='running'?'runningModifier':key}`),{number:true}));bonus.append(bonusGrid);body.append(bonus);
  const load=section( () => t('rules.load')),loadGrid=el(doc,'div','gws-rule-grid');
  loadGrid.append(choice('load.unit', () => t('rules.weightUnit'),[['kg','kg'],['lb','lb']]),field('load.carried', () => t('rules.manualCarried'),{number:true,min:0}),
    field('movements.fly', () => t('rules.fly'),{number:true,min:0}),field('movements.swim', () => t('rules.swim'),{number:true,min:0}),field('movements.burrow', () => t('rules.burrow'),{number:true,min:0}));load.append(loadGrid);body.append(load);
  const initiative=section( () => t('rules.initiativeSettings')),initiativeGrid=el(doc,'div','gws-rule-grid');initiativeGrid.append(
    field('profile.initiative.draw', () => t('rules.drawCount'),{number:true,min:1}),choice('profile.initiative.keep', () => t('rules.keepCard'),[['highest', () => t('rules.highest')],['lowest', () => t('rules.lowest')]]),
    field('profile.initiative.redrawBelow', () => t('rules.redrawBelow'),{number:true,min:0}),field('profile.initiative.groupId', () => t('rules.initiativeGroup')));initiative.append(initiativeGrid);body.append(initiative);
  const options=section( () => t('rules.settingRules'));options.append(ruleChoice('woundCap',t('rules.woundCap')),ruleChoice('noPowerPoints',t('rules.noPowerPoints')),
    ruleChoice('enableWoundPace',t('settings.rule.enableWoundPace')),ruleChoice('applyEncumbrance',t('settings.rule.applyEncumbrance')));body.append(options);
  const progress=section( () => t('rules.progressLedger')),ledger=el(doc,'div','gws-progress-list');
  function drawLedger(){ledger.replaceChildren();for(const entry of draft().advancement.ledger){
    const row=el(doc,'div','gws-pool-row'),advance=el(doc,'input'),kind=el(doc,'select'),target=el(doc,'input');advance.type='number';advance.min='1';advance.value=entry.advance;advance.readOnly=!canEdit();bindTranslation(advance, 'aria-label', () => t('rules.progressNumber'));
    advance.oninput=()=>{entry.advance=Number(advance.value);mark();};
    for(const id of ['attribute','skill','edge','hindrance']){const option=el(doc,'option','', () => t(`rules.progressKind.${id}`));option.value=id;kind.append(option);}kind.value=entry.kind || 'edge';kind.disabled=!canEdit();bindTranslation(kind, 'aria-label', () => t('rules.progressKind'));kind.onchange=()=>{entry.kind=kind.value;mark();};
    target.type='text';target.value=entry.target || '';target.readOnly=!canEdit();bindTranslation(target, 'aria-label', () => t('rules.progressTarget'));target.oninput=()=>{entry.target=target.value;mark();};
    row.append(advance,kind,target,iconButton( () => t('common.remove'),'trash',()=>{changed('advancement.ledger',draft().advancement.ledger.filter(value=>value.id!==entry.id));drawLedger();},!canEdit()));ledger.append(row);
  }}drawLedger();progress.append(ledger,button( () => `+ ${t('rules.addProgress')}`,()=>{changed('advancement.ledger',[...draft().advancement.ledger,{id:globalThis.crypto.randomUUID(),advance:Math.max(1,Number(draft().identity.advances)||1),kind:'edge',target:''}]);drawLedger();},!canEdit()));
  const warnings=el(doc,'p','gws-field-hint');warnings.setAttribute('role','status');progress.append(warnings,button( () => t('rules.reviewLedger'),()=>{
    const result=validateProgressLedger(draft());bindTranslation(warnings, 'textContent', () => result.valid?t('rules.ledgerValid'):t('rules.ledgerIssues',{count:result.errors.length}));
  }));body.append(progress);
  const footer=el(doc,'footer','gws-modal-footer');footer.append(button( () => t('common.done'),()=>node.close()));body.append(footer);
}
