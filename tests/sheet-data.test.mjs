import assert from 'node:assert/strict';
import test from 'node:test';
import {createSheet, createItemSheet, itemToRow} from '../model.js';
import {derive} from '../mechanics.js';
import {applyAmount, dieText, favoriteKeys, moveInOrder, parseAmount, penaltySources, powerPools, reorderRows, skillTrait, statSources, toggleFavorite, weaponRange, weaponSkill} from '../sheet-data.js';
import {fittingColumns} from '../sheet-list.js';

let count = 0;
const row = (type, name, data = {}) => itemToRow({id: `${type}-${count += 1}`, type, name, data: {...createItemSheet(type), ...data}});
const add = (target, value) => ({target, mode: 'add', value, enabled: true});
const total = parts => parts.reduce((sum, part) => sum + part.value, 0);

function hero(actorType = 'character') {
  const sheet = createSheet({actorType});
  for (const id of Object.keys(sheet.attributes)) sheet.attributes[id] = {die: 8, modifier: 0};
  sheet.skills = [row('skill', 'Fighting', {attribute: 'agility', die: 10, role: 'fighting'}), row('skill', 'Throwing', {attribute: 'agility', die: 6, role: 'athletics'}), row('skill', 'Shooting', {attribute: 'agility', die: 8, role: 'shooting'})];
  sheet.edges = [row('edge', 'Fast', {modifiers: [add('pace', 2)]}), row('edge', 'Guard', {modifiers: [add('parry', 1)]})];
  sheet.inventory = [row('armor', 'Coat', {protection: 2, locations: ['torso'], equipped: true})];
  sheet.inventory[0].equipped = true;
  return sheet;
}

test('the parts shown for a value always add up to that value', () => {
  const changes = [() => {}, sheet => {sheet.resources.wounds = 2;}, sheet => {sheet.status.prone = true;}, sheet => {sheet.status.defending = true;},
    sheet => {sheet.stats.size = 3;}, sheet => {sheet.bonuses.parry = 1; sheet.bonuses.toughness = -1; sheet.bonuses.pace = 2; sheet.bonuses.armor = 1;},
    sheet => {sheet.attributes.vigor = {die: 4, modifier: 0};}, sheet => {sheet.attributes.vigor = {die: 12, modifier: 2};}, sheet => {sheet.load.encumbered = true;},
    sheet => {sheet.effects = [row('effect', 'Bless', {active: true, modifiers: [add('toughness', 2), add('parry', -1)]})];}, sheet => {sheet.skills = [];}, sheet => {sheet.overrides.parry = 9;}];
  for (const actorType of ['character', 'npc']) for (const change of changes) for (const key of ['parry', 'toughness', 'pace', 'armor']) {
    const sheet = hero(actorType); change(sheet);
    const parts = statSources(sheet, key), expected = derive(structuredClone(sheet), {rules: {}})[key];
    assert.equal(total(parts), Number(expected), `${actorType} ${key} ${change}: ${JSON.stringify(parts)}`);
  }
});

test('reading the parts of a value leaves the character as it was', () => {
  const sheet = hero(), before = structuredClone(sheet);
  for (const key of ['parry', 'toughness', 'pace', 'armor']) statSources(sheet, key);
  assert.deepEqual(sheet, before);
});

test('a manual value stands alone', () => {
  const sheet = hero(); sheet.overrides.parry = 9;
  assert.deepEqual(statSources(sheet, 'parry').map(part => part.key), ['sheet.manualValue']);
});

test('each weapon uses the skill of its attack', () => {
  const sheet = hero(), name = attackType => weaponSkill(sheet, {data: {attackType}})?.name;
  assert.deepEqual([name('melee'), name('thrown'), name('ranged')], ['Fighting', 'Throwing', 'Shooting']);
  sheet.skills = []; assert.equal(weaponSkill(sheet, {data: {attackType: 'melee'}}), null);
});

test('the range keeps typed text and otherwise joins the bands', () => {
  assert.equal(weaponRange({range: '24/48/96'}), '24/48/96');
  assert.equal(weaponRange({range: '', rangeBands: {short: 5, medium: 10, long: 20}}), '5/10/20');
  assert.equal(weaponRange({range: ''}), '');
});

test('dice show their modifier', () => {
  assert.equal(dieText({die: 8, modifier: 0}), 'd8');
  assert.equal(dieText({die: 12, modifier: 2}), 'd12+2');
  assert.equal(dieText(skillTrait(hero(), hero().skills[0])), 'd10');
});

test('wounds and fatigue appear among the penalties', () => {
  const sheet = hero(); sheet.resources.wounds = 2; sheet.resources.fatigue = 1;
  const parts = Object.fromEntries(penaltySources(sheet).map(part => [part.key, part.value]));
  assert.deepEqual([parts['resource.wounds'], parts['resource.fatigue']], [-2, -1]);
});

test('power pools list the main one only when it is used', () => {
  const sheet = hero(); assert.deepEqual(powerPools(sheet), []);
  sheet.resources.powerPointsMax = 15; sheet.resources.powerPoints = 7;
  sheet.arcanePools = [{id: 'a', name: 'Faith', current: 3, max: 10}];
  assert.deepEqual(powerPools(sheet).map(pool => [pool.path, pool.current, pool.max]), [['resources.powerPoints', 7, 15], ['arcanePools.0.current', 3, 10]]);
});

test('typed amounts add, subtract or replace, inside the limits', () => {
  assert.deepEqual([parseAmount('+3'), parseAmount('-2'), parseAmount('−2'), parseAmount('7'), parseAmount('a'), parseAmount('')].map(value => value && [value.mode, value.value]),
    [['add', 3], ['subtract', 2], ['subtract', 2], ['set', 7], null, null]);
  assert.deepEqual([applyAmount(5, parseAmount('+30'), 10), applyAmount(5, parseAmount('-9')), applyAmount(5, parseAmount('8'))], [10, 0, 8]);
});

test('reordering a section leaves the other rows in place', () => {
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a']);
  const rows = ['w1', 'g1', 'w2', 'g2'].map(id => ({id}));
  assert.deepEqual(reorderRows(rows, ['w1', 'w2'], 'w2', 'w1').map(item => item.id), ['w2', 'g1', 'w1', 'g2']);
});

test('favorites ignore unknown keys and repeats', () => {
  assert.deepEqual(favoriteKeys({favorites: ['item:a', 'item:a', 'attribute:vigor', 'attribute:luck', 4, '../x']}), ['item:a', 'attribute:vigor']);
  assert.deepEqual(favoriteKeys({}), []);
  assert.deepEqual(toggleFavorite({favorites: ['item:a']}, 'item:b'), ['item:a', 'item:b']);
  assert.deepEqual(toggleFavorite({favorites: ['item:a']}, 'item:a'), []);
});

test('a narrow list drops the least important column first', () => {
  const columns = [{id: 'damage', width: 70, priority: 3}, {id: 'range', width: 70, priority: 2}, {id: 'weight', width: 70, priority: 1}];
  assert.deepEqual(fittingColumns(columns, 900), ['damage', 'range', 'weight']);
  const kept = [420, 360, 300, 240, 120].map(width => fittingColumns(columns, width));
  for (const ids of kept) assert.deepEqual(ids, ['damage', 'range', 'weight'].slice(0, ids.length));
  assert.ok(kept.at(-1).length < kept[0].length);
});
