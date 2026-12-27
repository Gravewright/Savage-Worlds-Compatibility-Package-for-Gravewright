import {ITEM_TYPES, createItemSheet, canonicalItemType, normalizeItemSheet} from './model.js';
import {DOCUMENT_NAME_MAX, icon, openModal, bindTranslation, refreshTranslations} from './ui.js';
import {itemRulesEditor} from './item-rules-editor.js';
import {paragraphs,signed,weaponRange} from './sheet-data.js';

const canonicalType = canonicalItemType;
const element = (doc, tag, className = '', text) => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) bindTranslation(node, 'textContent', text);
  return node;
};
const clone = value => structuredClone(value);
const editable = item => item.canEdit === true;
const optionsFor = signal => signal ? {signal} : undefined;

/** Debounced, versioned writes shared by item autosave and the native close hook. */
export function createItemSaveController({item, write, signal, delay = 450, onStatus = () => {}, onError = () => {}}) {
  let current = {...item, data: normalizeItemSheet(canonicalType(item.type), item.data)};
  let revision = 0, saved = 0, pending, timer, disposed = !!signal?.aborted, conflict, attempt;
  const status = state => { if (!disposed) onStatus(editable(current) ? state : 'readonly'); };
  const report = error => {
    if (!disposed) {
      if (error.code === 'conflict') conflict = error;
      status('error');
      onError(error);
    }
  };
  async function drain() {
    if (revision !== saved) status('saving');
    try {
      while (!disposed && revision !== saved) {
        const writing = attempt?.revision ?? revision, data = attempt?.payload.data ?? clone(current.data), name = attempt?.payload.name ?? current.name;
        if (!String(name || '').trim()) throw Object.assign(new Error('An item name is required.'), {code: 'validation', field: 'core.name'});
        if (String(name).length > DOCUMENT_NAME_MAX) throw Object.assign(new Error('The item name exceeds the document limit.'), {code: 'validation', field: 'core.name', reason: 'too_long', max: DOCUMENT_NAME_MAX});
        attempt ??= {revision:writing,requestId:globalThis.crypto.randomUUID(),payload:{id:current.id,version:current.version,name,data}};
        const result = await write(clone(attempt.payload),{...optionsFor(signal),requestId:attempt.requestId});
        if (disposed) return;
        current = {...current, version: result?.item?.version ?? result?.version ?? current.version + 1};
        saved = writing;attempt=undefined;
      }
      status('saved');
    } catch (error) {
      report(error);
      throw error;
    }
  }
  function flush() {
    clearTimeout(timer);
    if (disposed || !editable(current)) return Promise.resolve();
    if (conflict) return Promise.reject(conflict);
    if (!pending) pending = drain().finally(() => { pending = undefined; });
    return pending;
  }
  function change(path, value) {
    if (disposed || !editable(current) || !path || ['__proto__', 'prototype', 'constructor'].includes(path)) return false;
    if (path === 'core.name') {
      if (current.name === String(value)) return false;
      current = {...current, name: String(value)};
    } else {
      if (Object.is(current.data[path], value)) return false;
      current.data[path] = value;
    }
    revision++;
    clearTimeout(timer);
    if (!conflict) {
      status('waiting');
      timer = setTimeout(() => { void flush().catch(() => {}); }, delay);
    }
    return true;
  }
  function replace(next) {
    if (disposed || pending || revision !== saved) return false;
    current = {...next, data: normalizeItemSheet(canonicalType(next.type), next.data)};
    conflict = undefined;
    status('saved');
    return true;
  }
  // Called only after the user explicitly confirms replacing the local draft.
  function reload(next) {
    if (disposed || pending) return false;
    clearTimeout(timer);
    current = {...next, data: normalizeItemSheet(canonicalType(next.type), next.data)};
    revision = saved = 0; conflict = attempt = undefined; status('saved'); return true;
  }
  function dispose() { disposed = true; clearTimeout(timer); }
  signal?.addEventListener('abort', dispose, {once: true});
  status('saved');
  return {change, flush, replace, reload, dispose, get item() { return current; }, get dirty() { return revision !== saved; }, get saving() { return !!pending; }, get conflicted() { return !!conflict; }};
}

// Templates describe fields only. There are no rulebook entries or calculated effects.
const physical = ['quantity', 'weight', 'weightUnit', 'carried', 'cost', 'equipped','minStrength','minStrengthModifier'];
const groups = {
  weapon: [['combat', ['category', 'damage', 'range', 'armorPiercing', 'rateOfFire', 'shots', 'capacity', 'reach', 'reload', 'parryBonus', 'heavy', 'properties']], ['physical', physical]],
  armor: [['defense', ['protection', 'coverage', 'parryBonus', 'cover', 'ballisticProtection', 'heavy', 'properties']], ['physical', physical]],
  equipment: [['physical', ['category', ...physical, 'properties']]],
  consumable: [['consumable', ['category', 'uses', 'maxUses']], ['physical', physical]],
  skill: [['skill', ['attribute', 'die', 'modifier']]],
  edge: [['requirements', ['rank', 'requirements']]],
  hindrance: [['requirements', ['severity']]],
  ancestry: [['ancestry', ['size', 'pace']]],
  'racial-feature': [['ancestry', ['ancestry', 'requirements']]],
  power: [['power', ['rank', 'powerPoints', 'additionalCost', 'limitations', 'range', 'duration', 'durationRounds', 'targetCount', 'maintainable', 'activation', 'skill', 'trapping']]],
  effect: [['effect', ['category', 'duration', 'active']]],
  vehicle: [['vehicle', ['handling','topSpeed','size','toughness','protection','heavy','crew','passengers','cargo','fuel','fuelMax','wounds','woundsMax','properties']], ['physical',physical]],
  'arcane-device': [['power',['powerPoints','powerPointsMax','skill']],['physical',physical]],
};
const numericFields = new Set(['quantity', 'weight', 'cost', 'armorPiercing', 'rateOfFire', 'shots', 'protection', 'uses', 'maxUses', 'modifier', 'size', 'pace', 'powerPoints','powerPointsMax','parryBonus','reach','reload','capacity','cover','ballisticProtection','additionalCost','limitations','durationRounds','targetCount','handling','topSpeed','toughness','crew','passengers','cargo','fuel','fuelMax','wounds','woundsMax','minStrengthModifier']);
const booleanFields = new Set(['equipped', 'active','heavy','maintainable','carried']);
const longFields = new Set(['description', 'notes', 'properties', 'requirements', 'trapping']);
const ATTRIBUTE_IDS = ['agility', 'smarts', 'spirit', 'strength', 'vigor'];
// Read together with another field, or only meaningful while editing.
const hiddenFacts = new Set(['weightUnit', 'carried', 'active', 'maintainable', 'durationRounds', 'minStrengthModifier', 'maxUses', 'capacity', 'powerPointsMax', 'fuelMax', 'woundsMax']);
const maximums = {uses: 'maxUses', shots: 'capacity', powerPoints: 'powerPointsMax', fuel: 'fuelMax', wounds: 'woundsMax'};
const signedFields = new Set(['modifier', 'parryBonus', 'handling', 'size']);
let tabSequence = 0;

/** Only safe, persistent image addresses are loaded into a preview. */
export function itemImageUrl(value, base = 'https://gravewright.invalid/') {
  if (typeof value !== 'string' || !value.trim()) return '';
  const address = value.trim();
  if (!/^https?:\/\//i.test(address) && !/^\/(?![\/\\])/.test(address)) return '';
  try {
    const url = new URL(address, base);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

// One drawing for each kind of item, on the same grid as the sheet icons.
const EMBLEMS = {
  weapon: ['M4 20l4-4M5 14l5 5M8 16 19 4l2-1-1 2L8 16Z', 'M20 20l-4-4M19 14l-5 5M16 16 5 4 3 3l1 2 12 11Z'],
  armor: ['M12 2.500 20 5.500v6c0 4.500-4 8-8 10-4-2-8-5.500-8-10v-6Z', 'M12 6v11.500M7.500 10h9'],
  equipment: ['M5 9h14v12H5Z', 'M9 9V6a3 3 0 0 1 6 0v3', 'M5 14h5m4 0h5', 'M10 12.500h4v3.500h-4Z'],
  consumable: ['M9.500 3h5M10.500 3v5.500L5.500 18a2 2 0 0 0 1.800 3h9.400a2 2 0 0 0 1.800-3l-5-9.500V3', 'M8 14.500h8'],
  skill: ['m12 1 10 11-10 11L2 12Z M2 12h20M12 1v22'],
  edge: ['m12 2.500 2.900 6.200 6.600.8-4.900 4.600 1.300 6.700L12 17.500l-5.900 3.300 1.300-6.700-4.900-4.600 6.600-.8Z'],
  hindrance: ['M8 9.500V7a4 4 0 0 1 8 0v2.500', 'M5 9.500h14l1.500 11h-17Z', 'M12 13.500v3'],
  ancestry: ['M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z', 'M4 21c.5-5 3.500-7.500 8-7.500s7.500 2.500 8 7.500Z'],
  'racial-feature': ['M12 21C5 19 4 12 5 4c8 0 14 3 14 10 0 4-3 7-7 7Z', 'M8 8c3 3 5 7 5.500 12M10 11h4M11.500 14.500h4'],
  power: ['m12 2 2.500 7.500L22 12l-7.500 2.500L12 22l-2.500-7.500L2 12l7.500-2.500Z', 'M19 3v3M17.500 4.500h3M5 18v3M3.500 19.500h3'],
  effect: ['M6 3h12M6 21h12M7.500 3c0 5 4.500 6 4.500 9s-4.500 4-4.500 9M16.500 3c0 5-4.500 6-4.500 9s4.500 4 4.500 9', 'M9.500 18.500h5'],
  vehicle: ['M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z', 'M12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z', 'M12 3v7m0 4v7M3 12h7m4 0h7M5.600 5.600l5 5m2.800 2.800 5 5m0-12.800-5 5m-2.800 2.800-5 5'],
  'arcane-device': ['M12 9a6 6 0 1 1 0 12 6 6 0 0 1 0-12Z', 'm8.500 5 1.500-3h4l1.500 3L12 9Z', 'M8.500 5h7'],
};

function emblem(doc, type) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.25');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const paths = EMBLEMS[type] || EMBLEMS.edge;
  for (const d of paths) {
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d); svg.append(path);
  }
  return svg;
}

/** Reusable editor for library items and independent copies on an actor. */
export function itemEditor(env) {
  const {doc, t, signal} = env, type = canonicalType(env.type);
  const data = () => typeof env.data === 'function' ? env.data() : env.data || {};
  const name = () => typeof env.name === 'function' ? env.name() : env.name || '';
  const canEdit = () => typeof env.canEdit === 'function' ? env.canEdit() : env.canEdit === true;
  if (!groups[type]) throw new Error(t('item.unsupported'));
  const root = element(doc, 'section', 'gws-item-editor'), state = env.state || {}; root.dataset.itemType = type;
  let editing = canEdit() && (state.mode || env.mode) !== 'read';
  const localNotice = element(doc, 'p', 'gws-item-notice'); localNotice.setAttribute('role', 'alert'); localNotice.hidden = true;
  const controls = new Map(), validations = new Map(), touched = new Set(), counters = [];
  function showError(error) {
    if (signal?.aborted) return;
    bindTranslation(localNotice, 'textContent', () => t(error?.code === 'conflict' ? 'common.conflict' : error?.code === 'validation' ? 'item.validationError' : 'common.saveError'));
    localNotice.hidden = false;
    if (error?.field && controls.has(error.field)) setValidation(error.field, t(error.field === 'core.name'
      ? error.reason === 'too_long' ? 'item.nameTooLong' : 'item.nameRequired' : 'item.validationError', {max: DOCUMENT_NAME_MAX}));
  }
  const caption = () => t(ITEM_TYPES.find(item => item.id === type)?.labelKey || `item.type.${type}`);
  const changed = (path, value) => {
    if (!canEdit() || signal?.aborted) return;
    try {
      if (path === 'core.name' && env.onNameChange) env.onNameChange(value);
      else env.changed(path, value);
      localNotice.hidden = true; refresh();
    } catch (error) { showError(error); env.onError?.(error); }
  };
  function setValidation(path, message = '') {
    const entry = controls.get(path); if (!entry) return;
    entry.error.textContent = message; entry.error.hidden = !message;
    entry.control.setAttribute('aria-invalid', String(!!message));
    entry.control.setCustomValidity(message);
    if (message) validations.set(path, message); else validations.delete(path);
  }
  function validateField(path, show = true) {
    const entry = controls.get(path); if (!entry || !canEdit()) return true;
    const {control} = entry; control.setCustomValidity('');
    let message = '';
    if (path === 'core.name' && !control.value.trim()) message = t('item.nameRequired');
    else if (path === 'core.name' && control.value.length > DOCUMENT_NAME_MAX) message = t('item.nameTooLong', {max: DOCUMENT_NAME_MAX});
    else if (path === 'img' && control.value.trim() && !itemImageUrl(control.value, doc.baseURI)) message = t('item.imageInvalid');
    else if (numericFields.has(path) && (!control.validity.valid || control.value !== '' && !Number.isFinite(Number(control.value)))) message = t('item.numberInvalid');
    if (show) setValidation(path, message);
    return !message;
  }
  function validate({focus = true, onlyTouched = false} = {}) {
    let first;
    for (const [path, {control}] of controls) if ((!onlyTouched || touched.has(path)) && !validateField(path) && !first) first = control;
    if (first && focus) {
      if (!editing) setEditing(true);
      first.focus();
    }
    if (!first && canEdit() && touched.has('img')) {
      const address = controls.get('img').control.value.trim();
      if (address !== data().img) changed('img', address);
    }
    return !first;
  }
  function field(path) {
    const label = () => t(path === 'core.name' ? 'common.name' : path === 'img' ? 'item.image' : `item.field.${path}`);
    const wrap = element(doc, 'label', 'gws-field'); wrap.append(element(doc, 'span', '', label));
    const value = path === 'core.name' ? name() : data()[path] ?? '';
    const isSelect = ['attribute', 'die'].includes(path), isBoolean = booleanFields.has(path);
    const control = element(doc, isSelect ? 'select' : longFields.has(path) ? 'textarea' : 'input');
    control.dataset.gwsItemField = path; bindTranslation(control, 'aria-label', label);
    if (isSelect) {
      const values = path === 'die' ? ['', 4, 6, 8, 10, 12] : ['', 'agility', 'smarts', 'spirit', 'strength', 'vigor'];
      if (value !== '' && !values.some(option => String(option) === String(value))) values.push(value);
      for (const choice of values) {
        const choiceLabel = () => choice === '' ? t('item.emptyValue') : path === 'die' ? String(choice).startsWith('d') ? String(choice) : `d${choice}`
          : ['agility', 'smarts', 'spirit', 'strength', 'vigor'].includes(choice) ? t(`attribute.${choice}`) : String(choice);
        const option = element(doc, 'option', '', choiceLabel); option.value = String(choice); control.append(option);
      }
    } else if (isBoolean) control.type = 'checkbox';
    else if (numericFields.has(path)) {
      control.type = 'number'; control.step = ['quantity', 'armorPiercing', 'rateOfFire', 'shots', 'uses', 'maxUses', 'powerPoints'].includes(path) ? '1' : 'any';
      if (!['modifier', 'size','handling','parryBonus'].includes(path)) control.min = '0';
    } else if (!longFields.has(path)) {
      control.type = 'text'; control.maxLength = path === 'img' ? 2048 : 1000;
      if (path === 'img') { control.inputMode = 'url'; control.spellcheck = false; control.autocomplete = 'off'; }
    } else { control.rows = path === 'description' ? 3 : 2; control.maxLength = 10000; }
    if (isBoolean) control.checked = !!value;
    else control.value = String(value);
    if (path === 'core.name') { control.maxLength = DOCUMENT_NAME_MAX; bindTranslation(control, 'placeholder', () => t('item.untitled')); }
    if (path === 'description') control.rows = 6;
    if (isSelect || isBoolean) control.disabled = !canEdit(); else control.readOnly = !canEdit();
    const error = element(doc, 'small', 'gws-field-error'); error.id = `gws-item-error-${++tabSequence}`; error.hidden = true;
    controls.set(path, {control, error}); control.setAttribute('aria-describedby', error.id);
    if (['description', 'notes'].includes(path)) {
      const counter = element(doc, 'small', 'gws-character-count'); counter.id = `gws-item-counter-${++tabSequence}`; counter.hidden = true;
      controls.get(path).counter = counter; counters.push({control, counter});
      control.setAttribute('aria-describedby', `${error.id} ${counter.id}`);
    }
    if (isBoolean) wrap.classList.add('gws-item-checkbox');
    if (longFields.has(path) || path === 'img' || path === 'source') wrap.classList.add('gws-item-field-wide');
    control.addEventListener(isSelect || isBoolean ? 'change' : 'input', () => {
      touched.add(path);
      const wasInvalid = validations.has(path);
      if (!validateField(path, wasInvalid) && path !== 'core.name') { updateCounters(); return; }
      if (path === 'img') return;
      const rawNumber = control.value.replace(/^d/i, '');
      const next = isBoolean ? control.checked : numericFields.has(path) || path === 'die'
        ? control.value === '' ? '' : Number.isFinite(Number(rawNumber)) ? Number(rawNumber) : control.value : control.value;
      changed(path, next);
    }, optionsFor(signal));
    control.addEventListener('blur', () => {
      touched.add(path);
      if (validateField(path) && path === 'img') changed(path, control.value.trim());
    }, optionsFor(signal));
    wrap.append(control, error); if (controls.get(path).counter) wrap.append(controls.get(path).counter); return wrap;
  }

  const hero = element(doc, 'header', 'gws-item-hero'), portrait = element(doc, 'div', 'gws-item-image');
  const image = element(doc, 'img'), placeholder = element(doc, 'div', 'gws-item-image-placeholder');
  image.alt = ''; image.referrerPolicy = 'no-referrer'; image.decoding = 'async'; placeholder.append(emblem(doc, type)); portrait.append(image, placeholder);
  portrait.setAttribute('role', 'img');
  image.addEventListener('load', () => {
    if (!itemImageUrl(data().img, doc.baseURI)) return;
    image.hidden = false; placeholder.hidden = true; portrait.dataset.imageState = 'loaded'; imageState.hidden = true;
  }, optionsFor(signal));
  image.addEventListener('error', () => {
    if (!itemImageUrl(data().img, doc.baseURI)) return;
    image.hidden = true; placeholder.hidden = false; portrait.dataset.imageState = 'error';
    bindTranslation(portrait, 'aria-label', () => t('item.imageUnavailable')); bindTranslation(imageState, 'textContent', () => t('item.imageUnavailable')); imageState.hidden = false;
  }, optionsFor(signal));
  const identity = element(doc, 'div', 'gws-item-identity'), title = field('core.name'), heading = element(doc, 'h2', 'gws-item-title'); title.classList.add('gws-item-name');
  identity.append(...(env.embedded ? [] : [element(doc, 'span', 'gws-item-kind', caption)]), heading, title);
  const mode = element(doc, 'button', 'gws-head-button'); mode.type = 'button'; mode.dataset.gwsItemEdit = ''; mode.append(icon(doc, 'edit'));
  bindTranslation(mode, 'aria-label', () => t('sheet.editMode')); bindTranslation(mode, 'title', () => t('sheet.editMode'));
  hero.append(portrait, identity, mode); root.append(localNotice, hero);

  const reader = element(doc, 'div', 'gws-item-reading'), form = element(doc, 'div', 'gws-item-fields'); root.append(reader, form);
  function setEditing(value) {
    editing = value && canEdit(); state.mode = editing ? 'edit' : 'read'; root.dataset.mode = state.mode;
    reader.hidden = editing; form.hidden = !editing; title.hidden = !editing; heading.hidden = editing;
    mode.hidden = !canEdit() || env.toggle === false; mode.setAttribute('aria-pressed', String(editing));
    if (!editing) drawReader();
  }
  mode.addEventListener('click', () => {
    if (editing && !validate({onlyTouched: true})) return;
    setEditing(!editing); if (editing) controls.get('core.name').control.focus({preventScroll: true});
  }, optionsFor(signal));

  let removeImage;
  const imageState = element(doc, 'p', 'gws-item-image-state'); imageState.setAttribute('role', 'status'); imageState.hidden = true;
  const text = element(doc, 'section', 'gws-item-group'); text.append(field('description')); form.append(text);
  for (const [group, paths] of [...groups[type], ['other', ['notes', 'source', 'img']]]) {
    const section = element(doc, 'section', 'gws-item-group'), fields = element(doc, 'div', 'gws-item-field-grid');
    section.dataset.gwsItemGroup = group;
    section.append(element(doc, 'h3', '', () => t(`item.group.${group}`)), fields);
    // One line of switches closes each group.
    const switches = element(doc, 'div', 'gws-item-switches');
    for (const path of paths) (booleanFields.has(path) ? switches : fields).append(field(path));
    if (switches.childElementCount) section.append(switches);
    if (group === 'other') {
      removeImage = element(doc, 'button', 'gws-button', () => t('item.removeImage')); removeImage.type = 'button';
      removeImage.addEventListener('click', () => {
        controls.get('img').control.value = ''; setValidation('img'); changed('img', ''); controls.get('img').control.focus();
      }, optionsFor(signal));
      section.append(imageState, removeImage);
    }
    form.append(section);
  }
  form.append(itemRulesEditor({doc,t,type,data,changed,canEdit,getLocale:env.getLocale,skills:env.skills,pools:env.pools,powers:env.powers}));
  let previousImage;
  function factText(path) {
    const values = data(), value = values[path];
    if (path === 'range' && type === 'weapon') return weaponRange(values);
    if (path === 'reload' && values.attackType === 'melee' || path === 'targetCount' && Number(value) === 1) return '';
    if (path === 'damage') return String(value ?? '').replace(/\b(?:str|strength)\b/gi, t('attribute.short.strength'));
    if (value === '' || value === null || value === undefined) return '';
    if (booleanFields.has(path)) return value === true ? t('common.yes') : '';
    if (path === 'quantity') return Number(value) === 1 ? '' : String(value);
    if (path === 'die') return `d${String(value).replace(/^d/i, '')}`;
    if (path === 'attribute' && ATTRIBUTE_IDS.includes(value)) return t(`attribute.${value}`);
    if (maximums[path] && Number(values[maximums[path]])) return `${value}/${values[maximums[path]]}`;
    if (numericFields.has(path) && !Number(value)) return '';
    if (signedFields.has(path)) return signed(Number(value));
    if (path === 'weight') return `${value} ${values.weightUnit || 'kg'}`;
    return String(value);
  }
  function facts() {
    const values = data(), rows = [];
    if (type === 'weapon' && values.attackType) rows.push([t('rules.attackType'), t(`rules.attackType.${values.attackType}`)]);
    if (type === 'armor' && values.kind === 'shield') rows.push([t('rules.armorKind'), t('rules.shield')]);
    if (type === 'skill' && values.role) rows.push([t('rules.skillRole'), t(`rules.skillRole.${values.role}`)]);
    for (const [, paths] of groups[type]) for (const path of paths) {
      if (longFields.has(path) || hiddenFacts.has(path)) continue;
      const shown = factText(path); if (shown) rows.push([t(`item.field.${path}`), shown]);
    }
    if (type === 'armor' && !values.coverage && values.locations?.length) rows.push([t('item.field.coverage'), values.locations.map(id => t(`rules.location.${id}`)).join(', ')]);
    if (type === 'power' && !values.skill) {const skill = (env.skills || []).find(row => row.id === values.skillId); if (skill) rows.push([t('rules.arcaneSkill'), skill.name]);}
    if (type === 'effect') {if (Number(values.remaining)) rows.push([t('rules.clockRemaining'), String(values.remaining)]); rows.push([t('common.active'), t(values.active ? 'common.yes' : 'common.no')]);}
    if (type === 'arcane-device') {const names = (env.powers || []).filter(row => values.powerIds?.includes(row.id)).map(row => row.name); if (names.length) rows.push([t('rules.devicePowers'), names.join(', ')]);}
    if (values.source) rows.push([t('item.field.source'), String(values.source)]);
    return rows;
  }
  /** What a modifier changes, in the words of the sheet. */
  function modifierRows() {
    return (Array.isArray(data().modifiers) ? data().modifiers : []).filter(entry => entry.enabled !== false && entry.target).map(entry => {
      const [group, id, step] = entry.target.split('.');
      const name = group === 'attribute' ? t(`attribute.${id}`) : group === 'skill' ? (env.skills || []).find(row => row.id === id)?.name || t('item.type.skill')
        : t({parry: 'stat.parry', toughness: 'stat.toughness', armor: 'stat.armor', pace: 'stat.pace', damage: 'rules.damage', running: 'rules.runningModifier', load: 'rules.loadLimit', wounds: 'resource.wounds', fatigue: 'resource.fatigue'}[group] || 'rules.modifierTarget');
      return [step === 'steps' ? t('rules.modifierDieSteps', {name}) : name, entry.mode === 'override' ? `= ${entry.value}` : signed(Number(entry.value) || 0)];
    });
  }
  function definitions(rows, className) {
    const list = element(doc, 'dl', className);
    for (const [label, value] of rows) {const row = element(doc, 'div'); row.append(element(doc, 'dt', '', label), element(doc, 'dd', '', value)); list.append(row);}
    return list;
  }
  function drawReader() {
    reader.replaceChildren(); const values = facts(), modifiers = modifierRows();
    if (values.length) reader.append(definitions(values, 'gws-item-facts'));
    for (const path of ['requirements', 'properties', 'trapping', 'description', 'notes']) {
      const parts = paragraphs(data()[path]); if (!parts.length || path !== 'description' && path !== 'notes' && !groups[type].some(([, paths]) => paths.includes(path))) continue;
      const section = element(doc, 'section', 'gws-prose'); section.dataset.gwsItemText = path;
      section.append(element(doc, 'h3', '', t(`item.field.${path}`)), ...parts.map(part => element(doc, 'p', '', part))); reader.append(section);
    }
    if (modifiers.length) {const section = element(doc, 'section', 'gws-prose'); section.append(element(doc, 'h3', '', t('rules.itemAutomation')), definitions(modifiers, 'gws-item-modifiers')); reader.append(section);}
    if (!reader.childElementCount) reader.append(element(doc, 'p', 'gws-empty', t('common.empty')));
  }
  function refresh() {
    updateCounters(); bindTranslation(heading, 'textContent', name() || (() => t('item.untitled')));
    const src = itemImageUrl(data().img, doc.baseURI);
    if (src !== previousImage) {
      previousImage = src; image.hidden = true; placeholder.hidden = false; portrait.dataset.imageState = src ? 'loading' : 'empty';
      bindTranslation(portrait, 'aria-label', () => t(src ? 'item.image' : 'item.imageEmpty'));
      bindTranslation(imageState, 'textContent', () => t(data().img ? 'item.imageInvalid' : 'item.imageEmpty')); imageState.hidden = !!src || !data().img;
      if (src) image.src = src; else image.removeAttribute('src');
    }
    removeImage.hidden = !canEdit() || !data().img;
    if (!editing) drawReader();
  }
  function updateCounters() { for (const {control, counter} of counters) {counter.hidden = control.value.length < control.maxLength * .9; bindTranslation(counter, 'textContent', () => t('item.characters', {count: control.value.length, max: control.maxLength}));} }
  refresh(); setEditing(editing); root.refresh = refresh; root.validate = validate; root.showError = showError;
  root.clearError = () => { localNotice.hidden = true; };
  root.refreshLanguage = () => {refreshTranslations(root); if (!editing) drawReader(); for (const path of [...validations.keys()]) validateField(path);};
  root.initialFocus = '[data-gws-item-field="core.name"]'; return root;
}

/** Mount the native library item document using only the scoped public API. */
export async function mountItemSheet(block, system = {}) {
  const {root, context, api, signal} = block, doc = root.ownerDocument;
  const t = system.t || ((key, params) => api.i18n.t(key, params));
  const raw = await api.items.get(context.itemId, {}, optionsFor(signal));
  if (signal?.aborted) return;
  const initial = {...raw, canEdit: raw.canEdit === true && context.canEdit !== false};
  const shell = element(doc, 'form', 'gws-sheet gws-item-sheet'), notice = element(doc, 'p', 'gws-item-notice');
  shell.setAttribute('translate', 'no'); shell.noValidate = true; shell.addEventListener('submit', event => event.preventDefault(), optionsFor(signal));
  notice.setAttribute('role', 'alert'); notice.hidden = true;
  const footer = element(doc, 'footer', 'gws-item-statusbar gws-save-line'), indicator = element(doc, 'span', 'gws-save-status');
  indicator.setAttribute('role', 'status'); indicator.setAttribute('aria-live', 'polite');
  const retry = element(doc, 'button', 'gws-button', () => t('common.retry')); retry.type = 'button'; retry.hidden = true; footer.append(indicator, retry);
  const recovery = element(doc, 'button', 'gws-button', () => t('item.recoverConflict')); recovery.type = 'button'; recovery.hidden = true; footer.append(recovery);
  const filled = Object.keys(createItemSheet(canonicalType(raw.type))).some(key => !['schemaVersion', 'id'].includes(key) && raw.data?.[key] !== undefined && JSON.stringify(raw.data[key]) !== JSON.stringify(createItemSheet(canonicalType(raw.type))[key]));
  const state = {mode: filled ? 'read' : 'edit'};
  let disposed = false, refreshing, editor, recoveryModal;
  function showError(error) {
    if (disposed || signal?.aborted) return;
    bindTranslation(notice, 'textContent', () => t(error.code === 'conflict' ? 'common.conflict' : error.code === 'validation' ? 'item.validationError' : 'common.saveError')); notice.hidden = false;
    retry.hidden = error.code === 'conflict';
    if (error.code === 'validation') retry.hidden = true;
    recovery.hidden = error.code !== 'conflict'; editor?.showError(error);
  }
  const controller = createItemSaveController({item: initial, write: (payload, options) => api.items.update(payload, options), signal,
    onStatus(status) {
      indicator.dataset.state = status;
      const key = {saving: 'common.saving', error: 'common.saveError', readonly: 'common.readOnly'}[status];
      bindTranslation(indicator, 'textContent', () => key ? t(key) : ''); footer.hidden = !key;
      if (status === 'saved') {notice.hidden = true; editor?.clearError();}
      if (status !== 'error') retry.hidden = true;
      if (status === 'saved' || status === 'readonly') recovery.hidden = true;
    }, onError: showError});
  function render() {
    editor = itemEditor({doc, t, type: controller.item.type, data: () => controller.item.data, name: () => controller.item.name,
      canEdit: () => editable(controller.item), changed: controller.change, signal, state, onError: showError});
    shell.replaceChildren(notice, editor, footer);
  }
  function flush() {
    if (editor && !editor.validate()) {
      const error = Object.assign(new Error(t('item.validationError')), {code: 'validation'}); showError(error); return Promise.reject(error);
    }
    return controller.flush();
  }
  retry.addEventListener('click', () => { void flush().catch(showError); }, optionsFor(signal));
  recovery.addEventListener('click', () => {
    if (recoveryModal?.isConnected) { recoveryModal.focus(); return; }
    const modal = openModal(api, doc, () => t('item.recoverConflict'), signal, () => t('common.close')); recoveryModal = modal;
    const body = element(doc, 'div', 'gws-modal-body'), message = element(doc, 'p', '', () => t('item.reloadConfirm'));
    const errorNotice = element(doc, 'p', 'gws-item-notice'); errorNotice.setAttribute('role', 'alert'); errorNotice.hidden = true;
    const actions = element(doc, 'div', 'gws-item-recovery-actions'), reload = element(doc, 'button', 'gws-button', () => t('item.reloadAction'));
    const cancel = element(doc, 'button', 'gws-button', () => t('common.cancel')); reload.type = cancel.type = 'button'; actions.append(cancel, reload);
    cancel.addEventListener('click', () => modal.close(), optionsFor(signal));
    reload.addEventListener('click', async () => {
      reload.disabled = true; errorNotice.hidden = true;
      try {
        const current = await api.items.get(context.itemId, {}, optionsFor(signal));
        if (disposed || signal?.aborted || !modal.isConnected) return;
        if (controller.reload({...current, canEdit: current.canEdit === true && context.canEdit !== false})) {
          notice.hidden = true; recovery.hidden = true; render(); await modal.close();
        }
      } catch (error) { if (!disposed && !signal?.aborted) { bindTranslation(errorNotice, 'textContent', () => t('sheet.loadError')); errorNotice.hidden = false; } }
      finally { reload.disabled = false; }
    }, optionsFor(signal));
    body.append(message, errorNotice, actions); modal.append(body); cancel.focus();
  }, optionsFor(signal));
  root.replaceChildren(shell); render();
  const window = root.closest('.item-sheet,.gw-window') || root;
  const flushHandler = event => event.detail?.waitUntil(flush().catch(error => { showError(error); throw error; }));
  window.addEventListener('gravewright:sheet-flush', flushHandler, optionsFor(signal));
  async function refresh() {
    if (disposed || signal?.aborted || controller.dirty || controller.saving) return;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const current = await api.items.get(context.itemId, {}, optionsFor(signal));
      if (disposed || signal?.aborted) return;
      if (current.version !== controller.item.version || current.canEdit !== controller.item.canEdit) {
        if (controller.replace({...current, canEdit: current.canEdit === true && context.canEdit !== false})) render();
      }
    })().finally(() => { refreshing = undefined; });
    return refreshing;
  }
  const unsubscribe = api.events?.on('items.changed', () => { void refresh().catch(showError); });
  const unsubscribeLanguage = system.subscribeLanguage?.(() => {
    if (disposed || signal?.aborted) return;
    refreshTranslations(shell); editor?.refreshLanguage();
    if (recoveryModal?.isConnected) refreshTranslations(recoveryModal);
  });
  function dispose() {
    if (disposed) return;
    disposed = true; controller.dispose(); unsubscribe?.(); unsubscribeLanguage?.();
    window.removeEventListener('gravewright:sheet-flush', flushHandler);
    system.listeners?.delete(refresh);
  }
  signal?.addEventListener('abort', dispose, {once: true}); block.onDispose?.(dispose);
  system.listeners?.add(refresh);
  return {flush, refresh, dispose};
}
