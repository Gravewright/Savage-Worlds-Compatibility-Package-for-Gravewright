import {ITEM_TYPES, createSheet, createItemSheet, normalizeSheet, normalizeItemSheet, itemToRow, collectionForType, canonicalItemType} from './model.js';
import {itemEditor} from './item-editor.js';
import {createSaveQueue} from './persistence.js';
import {DOCUMENT_NAME_MAX, el, icon, get, set, openModal, bindTranslation, refreshTranslations, bindNameOrder} from './ui.js';
import {createItemWorkflow, createCopyWorkflow, searchText, alphabeticalRows} from './workflow.js';
import {stepTrait} from './mechanics.js';
import {actorActions} from './actor-actions.js';
import {effectiveRules} from './settings.js';
import {openCharacterSettings} from './character-settings.js';
import {createBoard} from './sheet-board.js';

const DICE = [4, 6, 8, 10, 12];
const CHAT_LIMIT = 1990;
let sequence = 0;

/** The character sheet: documents, saving and windows. What it shows lives in sheet-board.js. */
export async function mountActorSheet(block, system = {}) {
  const {root, context, api, signal} = block, doc = root.ownerDocument;
  const t = (key, params) => api.i18n.t(key, params);
  let view = await api.actors.sheet(context.actorId, context.tokenId ? {tokenId: context.tokenId} : {});
  if (signal.aborted) return;
  const blank = !view.data || !Object.keys(view.data).length, initial = blank ? createSheet({actorType: view.actorType}) : view.data;
  if (blank && view.actorType === 'npc') initial.profile.kind = 'extra';
  let draft = normalizeSheet(initial), name = view.name, uploading = false, refreshing = false, held = 0, stale = false, board;
  const work = new Set(), modals = new Set(), editors = new Set(), prefix = `gws-${++sequence}`;
  const shell = el(doc, 'form', 'gws-sheet gws-board'), notice = el(doc, 'p', 'gws-notice');
  shell.setAttribute('translate', 'no'); shell.noValidate = true; shell.onsubmit = event => event.preventDefault();
  notice.setAttribute('role', 'alert'); notice.hidden = true; root.replaceChildren(shell);
  let saveState = 'saved', queue, actionSource, settingsPending = false, refreshingSettings = false;
  const canEdit = () => view.canEdit === true && !uploading;
  const getRules = () => effectiveRules(draft, system.settings?.current);
  const render = () => {if (held) {stale = true; return;} stale = false; settingsPending = false; board?.render(); status(saveState);};
  /** Nothing redraws under a number that is being typed. */
  function hold() {held++; let open = true; return () => {if (!open) return; open = false; held--; if (stale && !held) queueMicrotask(render);};}
  function status(state) {
    saveState = state;
    paintStatus(shell.querySelector('.gws-save-line'));
  }
  function paintStatus(line) {
    if (!line) return; const state = saveState;
    const node = line.querySelector('.gws-save-status'), shown = view.canEdit ? state : 'readonly';
    node.dataset.state = shown; node.textContent = ['saved', 'waiting'].includes(shown) ? '' : t({saving: 'common.saving', error: 'common.saveError', readonly: 'common.readOnly'}[shown]);
    line.hidden = !node.textContent;
    line.querySelector('[data-gws-retry]').hidden = state !== 'error' || queue?.conflicted;
    line.querySelector('[data-gws-reload]').hidden = !queue?.conflicted;
  }
  function saveLine() {
    const line = el(doc, 'div', 'gws-save-line'), node = el(doc, 'span', 'gws-save-status'); node.setAttribute('role', 'status'); node.setAttribute('aria-live', 'polite');
    const retry = button(() => t('common.retry'), () => queue.flush()), reload = button(() => t('sheet.reload'), confirmReload); retry.dataset.gwsRetry = ''; reload.dataset.gwsReload = '';
    line.append(node, retry, reload); paintStatus(line); return line;
  }
  function report(error) {
    if (signal.aborted) return;
    bindTranslation(notice, 'textContent', () => t(error.code === 'conflict' ? 'common.conflict' : 'common.saveError')); notice.hidden = false;
    const activeModal=[...modals].at(-1),active=failureHandled(error) || activeModal?.dataset.gwsActionPending==='true'?null:activeModal?.querySelector('.gws-modal-notice');
    if (active) {bindTranslation(active,'textContent',()=>t(error.code === 'conflict' ? 'common.conflict' : 'common.saveError')); active.hidden = false;}
    if (error.code === 'conflict') render();
  }
  queue = createSaveQueue({signal, read: () => ({name, data: draft}), onState: status, onError: report,
    write: async (snapshot,options) => {
      const result = await api.actors.saveSheet({actorId: context.actorId, tokenId: context.tokenId || null,
        name: snapshot.name, data: snapshot.data, version: view.version, sheetVersion: view.sheetVersion},{...options,signal});
      view = {...view, ...result}; notice.hidden = true;
    }});
  function failureHandled(error) {return error.gwsHandled === true;}
  function changed(path, value) {if (!canEdit()) return; if (path === 'core.name') name = String(value); else set(draft, path, value); queue.mark();}
  async function replaceSheet(value) {if (!canEdit()) return; draft = normalizeSheet(value); queue.mark(); render(); await queue.flush();}
  const actions = actorActions({doc, api, context, signal, t, modal, button, canEdit, getSheet: () => draft, getRules, getName: () => name, replaceSheet, flush: () => queue.flush(), onTargetSaved: async saved => {
    if (saved.actorId !== context.actorId || signal.aborted) return;
    await reread();
  }});
  async function reread() {
    view = await api.actors.sheet(context.actorId, context.tokenId ? {tokenId: context.tokenId} : {}); if (signal.aborted) return;
    draft = normalizeSheet(view.data); name = view.name; render();
  }
  async function tracked(run, source) {
    const task = Promise.resolve().then(() => {
      const previous = actionSource; actionSource = source;
      try {return run();} finally {actionSource = previous;}
    }); work.add(task);
    try {return await task;} catch (error) {report(error); throw error;} finally {work.delete(task);if(settingsPending)void refreshSettings();}
  }
  function button(label, run, disabled = false, className = '') {
    const node = el(doc, 'button', `gws-button ${className}`, label); node.type = 'button'; node.disabled = disabled;
    node.onclick = () => {node.disabled = true; node.setAttribute('aria-busy', 'true'); void tracked(run, node).catch(() => {}).finally(() => {if (node.isConnected) {node.disabled = disabled || uploading || node.dataset.gwsActionLocked==='true' || node.dataset.gwsTemporarilyDisabled==='true'; node.removeAttribute('aria-busy');}});};
    return node;
  }
  function iconButton(label, glyph, run, disabled = false) {
    const node = button('', run, disabled, 'gws-icon-button'); node.append(icon(doc, glyph)); bindTranslation(node, 'aria-label', label); bindTranslation(node, 'title', label); return node;
  }
  function field(path, label, options = {}) {
    const wrap = el(doc, 'label', `gws-field ${options.className || ''}`), caption = el(doc, 'span', '', label);
    const input = el(doc, options.area ? 'textarea' : 'input');
    if (!options.area) input.type = options.number ? 'number' : 'text';
    input.value = String((path === 'core.name' ? name : get(draft, path)) ?? '');
    input.dataset.gwsPath = path; bindTranslation(input, 'aria-label', label); input.readOnly = !canEdit();
    if (options.placeholder) bindTranslation(input, 'placeholder', options.placeholder);
    if (options.number) {input.step = 'any'; if (options.min !== undefined) input.min = String(options.min);}
    if (options.maxLength) input.maxLength = options.maxLength;
    input.oninput = () => changed(path, options.number && input.value !== '' ? Number(input.value) : input.value);
    wrap.append(caption, input); return wrap;
  }
  function choice(path,label,values) {
    const wrap=el(doc,'label','gws-field'),control=el(doc,'select');wrap.append(el(doc,'span','',label),control);
    for (const [id,text] of values) {const option=el(doc,'option','',text);option.value=id;control.append(option);}
    control.value=String(get(draft,path) ?? '');control.disabled=!canEdit();bindTranslation(control,'aria-label',label);control.dataset.gwsPath=path;
    control.onchange=()=>{changed(path,typeof get(draft,path)==='number'?Number(control.value):control.value);};return wrap;
  }
  function toggle(path,label) {
    const wrap=el(doc,'label','gws-field gws-item-checkbox'),control=el(doc,'input');control.type='checkbox';control.checked=get(draft,path)===true;
    control.disabled=!canEdit();bindTranslation(control,'aria-label',label);control.dataset.gwsPath=path;wrap.append(el(doc,'span','',label),control);
    control.onchange=()=>{changed(path,control.checked);};return wrap;
  }
  function ruleChoice(key,label) {
    const path=`rules.${key}`,override=draft.rules?.[key],wrap=choice(path,label,[['inherit', () => t('settings.inherit')],['true', () => t('settings.on')],['false', () => t('settings.off')]]);
    const control=wrap.querySelector('select');control.value=typeof override==='boolean'?String(override):'inherit';
    control.onchange=()=>{
      if(!canEdit())return;
      if(!draft.rules || typeof draft.rules!=='object' || Array.isArray(draft.rules))draft.rules={};
      if(control.value==='inherit')delete draft.rules[key];else draft.rules[key]=control.value==='true';queue.mark();
    };return wrap;
  }
  const section = (label, className = '') => {const node = el(doc, 'section', `gws-section ${className}`); node.append(el(doc, 'h3', '', label)); return node;};
  function modal(title) {
    const opener = actionSource || doc.activeElement, entryId = opener?.closest('[data-entry-id]')?.dataset.entryId;
    const label = opener?.getAttribute('aria-label') || opener?.textContent, path = opener?.dataset.gwsPath, key = opener?.dataset.gwsKey;
    const node = openModal(api, doc, title, signal, () => t('common.close')); modals.add(node);
    const message = el(doc, 'p', 'gws-notice gws-modal-notice'); message.setAttribute('role', 'alert'); message.hidden = true; node.append(message);
    // A conflict blocks closing the actor, but its editor may close so the
    // user can reach Reload without discarding the actor's unsaved draft.
    node.addEventListener('gravewright:sheet-flush', event => event.detail.waitUntil(queue.conflicted ? Promise.resolve() : queue.flush()));
    node.addEventListener('close', () => {
      modals.delete(node); render();
      queueMicrotask(() => {
        if (signal.aborted) return;
        const scope = entryId ? [...shell.querySelectorAll('[data-entry-id]')].find(row => row.dataset.entryId === entryId) : shell;
        const replacement = (key && shell.querySelector(`[data-gws-key="${CSS.escape(key)}"]`) || [...scope?.querySelectorAll('button,input,select,textarea') || []].find(control => path ? control.dataset.gwsPath === path : (control.getAttribute('aria-label') || control.textContent) === label))
          || shell.querySelector('[role=tab][aria-selected=true],[data-gws-edit-mode]');
        if (replacement && !replacement.closest('[inert]') && !replacement.disabled) replacement.focus({preventScroll: true});
      });
    }, {once: true}); return node;
  }
  function ask(title, message, label, run, danger = true) {
    const node = modal(title), body = el(doc, 'div', 'gws-modal-body'), footer = el(doc, 'footer', 'gws-modal-footer');
    footer.append(button(() => t('common.cancel'), () => node.close()), button(label, async () => {await run(); await node.close();}, false, danger ? 'gws-danger-button' : ''));
    body.append(el(doc, 'p', '', message), footer); node.append(body);
  }
  function confirmReload() {
    ask(() => t('sheet.reload'), () => t('common.conflict'), () => t('sheet.reload'), async () => {
      const current = await api.actors.sheet(context.actorId, context.tokenId ? {tokenId: context.tokenId} : {});
      view = current; draft = normalizeSheet(current.data); name = current.name; queue.reset(); notice.hidden = true; render();
    });
  }
  async function upload(kind, file) {
    if (!file || !canEdit()) return;
    await queue.flush(); uploading = true; render();
    try {await block.host.call('actor.image.upload', {id: context.actorId, kind, file}); await reread();}
    finally {uploading = false; render();}
  }
  function openImages() {
    const node = modal(() => t('sheet.images')), body = el(doc, 'div', 'gws-modal-body');
    for (const [kind, key] of [['portrait', 'sheet.uploadPortrait'], ['token', 'sheet.uploadToken']]) {
      const wrap = el(doc, 'label', 'gws-field'), input = el(doc, 'input'); input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp'; input.disabled = !canEdit();
      bindTranslation(input, 'aria-label', () => t(key)); input.onchange = () => {const file = input.files?.[0]; void tracked(() => upload(kind, file), input).then(() => {input.value = '';}).catch(() => {});};
      wrap.append(el(doc, 'span', '', () => t(key)), input); body.append(wrap);
    }
    if (view.portraitUrl || view.tokenUrl) {
      const wrap = el(doc, 'label', 'gws-field'), range = el(doc, 'input'); range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '1'; range.value = String(draft.profile.portraitY ?? 20); range.disabled = !canEdit();
      range.dataset.gwsPath = 'profile.portraitY'; bindTranslation(range, 'aria-label', () => t('sheet.portraitPosition'));
      range.oninput = () => {changed('profile.portraitY', Number(range.value)); const image = shell.querySelector('.gws-portrait'); if (image) image.style.objectPosition = `50% ${range.value}%`;};
      wrap.append(el(doc, 'span', '', () => t('sheet.portraitPosition')), range); body.append(wrap);
    }
    const footer = el(doc, 'footer', 'gws-modal-footer'); footer.append(button(() => t('common.done'), () => node.close())); body.append(footer); node.append(body);
  }
  function stepAttribute(id, direction) {
    const next = stepTrait(draft.attributes[id], direction); changed(`attributes.${id}.die`, next.die); changed(`attributes.${id}.modifier`, next.modifier); render();
  }
  function editAttribute(id) {
    const node = modal(() => t('sheet.editAttribute', {name: t(`attribute.${id}`)})), body = el(doc, 'div', 'gws-modal-body');
    const wrap = el(doc, 'label', 'gws-field', () => t('common.die')), select = el(doc, 'select');
    const values = new Set([...DICE, draft.attributes[id].die]);
    for (const die of [...values].sort((a, b) => a - b)) {const option = el(doc, 'option', '', `d${die}`); option.value = String(die); select.append(option);}
    select.value = String(draft.attributes[id].die); select.disabled = !canEdit(); select.dataset.gwsPath = `attributes.${id}.die`;
    select.onchange = () => changed(`attributes.${id}.die`, Number(select.value)); wrap.append(select);
    body.append(wrap, field(`attributes.${id}.modifier`, () => t('common.modifier'), {number: true}));
    if(id==='strength')body.append(field('attributes.strength.fixedValue', () => t('rules.fixedStrength'),{number:true,min:1}));
    body.append(button( () => t('common.close'), () => node.close()));node.append(body);
  }
  function appendItem(item) {
    if (!canEdit() || !canonicalItemType(item.type)) return;
    const collection = collectionForType(item.type), row = itemToRow(item);
    changed(collection, [...draft[collection], row]); board.reveal(); render(); return row;
  }
  function updateItem(collection, id, callback) {
    if (!canEdit()) return;
    const rows = structuredClone(draft[collection]), row = rows.find(entry => entry.id === id); if (!row) return;
    callback(row); changed(collection, rows);
  }
  /** Reading shows what the item has; every field is one pencil away. */
  function openItem(collection, entry, edit) {
    const node = modal(() => t(`item.type.${entry.type}`)), body = el(doc, 'div', 'gws-modal-body'); node.dataset.gwsItem = entry.id;
    const row = () => draft[collection].find(candidate => candidate.id === entry.id);
    const editor = itemEditor({doc, t, getLocale: () => api.i18n.locale, type: entry.type, data: () => row()?.data || {}, name: () => row()?.name || '', canEdit, signal, embedded: true, mode: edit && canEdit() ? 'edit' : 'read',
      skills: alphabeticalRows(draft.skills, api.i18n.locale), pools: draft.arcanePools, powers: draft.powers,
      onNameChange: value => updateItem(collection, entry.id, item => {item.name = value;}),
      changed: (path, value) => updateItem(collection, entry.id, item => {
        item.data[path] = value;
        if (path === 'quantity') item.quantity = value;
        if (path === 'equipped') item.equipped = value;
        if (path === 'img') item.img = value;
      })});
    node.addEventListener('gravewright:sheet-flush', event => {
      if (!editor.validate?.({focus: true})) event.detail.waitUntil(Promise.reject(new Error(t('common.saveError'))));
      else event.detail.waitUntil(queue.flush());
    });
    const footer = el(doc, 'footer', 'gws-modal-footer'); footer.append(button(() => t('common.done'), () => node.close()));
    editors.add(editor); body.append(editor, footer); node.append(body);
  }
  function duplicate(collection, entry) {
    if (!canEdit()) return;
    const rows = structuredClone(draft[collection]), index = rows.findIndex(row => row.id === entry.id); if (index < 0) return;
    rows.splice(index + 1, 0, {...structuredClone(rows[index]), id: globalThis.crypto.randomUUID()}); changed(collection, rows); render();
  }
  const removeItem = (collection, entry) => ask(() => t('sheet.confirmRemove'), entry.name || t('item.untitled'), () => t('common.remove'), () => {
    changed(collection, draft[collection].filter(item => item.id !== entry.id));
    if (Array.isArray(draft.favorites)) changed('favorites', draft.favorites.filter(key => key !== `item:${entry.id}`));
    render();
  });
  const removePool = pool => ask(() => t('common.remove'), () => t('rules.confirmPoolRemove'), () => t('common.remove'), async () => {changed('arcanePools', draft.arcanePools.filter(value => value.id !== pool.id)); render(); await queue.flush();});
  async function toChat(entry) {
    const text = [entry.name, entry.data.description].map(value => String(value || '').trim()).filter(Boolean).join('\n');
    await api.chat.send({text: text.length > CHAT_LIMIT ? `${text.slice(0, CHAT_LIMIT - 1)}…` : text});
  }
  function openSettings() {
    openCharacterSettings({doc, t, modal, button, iconButton, field, choice, toggle, ruleChoice, section, canEdit, draft: () => draft, changed, mark: () => queue.mark(), locale: () => api.i18n.locale});
  }
  async function chooseItem(types) {
    const node = modal( () => t('sheet.itemLibrary')), body = el(doc, 'div', 'gws-modal-body'); node.dataset.gwsPicker = 'library'; node.append(body);
    const additions = new Set();
    node.addEventListener('gravewright:sheet-flush', event => event.detail.waitUntil((async () => {
      while (additions.size) await Promise.all([...additions]);
    })()));
    const toolbar = el(doc, 'div', 'gws-toolbar'), search = el(doc, 'input'); search.type = 'search'; bindTranslation(search, 'placeholder', () => t('common.search')); bindTranslation(search, 'aria-label', () => t('common.search'));
    const filter = el(doc, 'select'); bindTranslation(filter, 'aria-label', () => t('common.type')); filter.dataset.gwsFilter = 'library';
    const all = el(doc, 'option', '', () => t('sheet.allTypes')); all.value = ''; filter.append(all);
    for (const type of types) {const option = el(doc, 'option', '', () => t(`item.type.${type}`)); option.value = type; bindTranslation(option,'data-gws-sort-name',()=>t(`item.type.${type}`)); filter.append(option);} bindNameOrder(filter,()=>api.i18n.locale);
    filter.hidden = types.length < 2;
    toolbar.append(search, filter);
    const createLabel = context.role === 'gm' ? 'sheet.createItem' : 'sheet.createOwned';
    if (canEdit()) toolbar.append(button( () => t(createLabel), async () => {await node.close(); if (!node.isConnected) createNativeItem(types);}, false));
    body.append(toolbar);
    const message = el(doc, 'p', 'gws-picker-status'); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite');
    const list = el(doc, 'div', 'gws-picker'); body.append(message, list, button( () => t('common.done'), () => node.close()));
    let items = []; const operations=new Map();
    function draw() {
      list.replaceChildren(); const query = searchText(search.value);
      const selected = alphabeticalRows(items.filter(item => searchText(item.name).includes(query) && (!filter.value || canonicalItemType(item.type) === filter.value)), api.i18n.locale);
      if (!selected.length) {
        const empty = el(doc, 'div', 'gws-empty-state'); empty.append(icon(doc, 'bag'), el(doc, 'strong', '', () => t(query || filter.value ? 'sheet.noSearchResults' : 'sheet.noNativeItems')));
        if (query || filter.value) empty.append(button( () => t('common.clear'), () => {search.value = filter.value = ''; draw(); search.focus();})); list.append(empty);
      }
      for (const item of selected) {
        const operation=operations.get(item.id);
        const owned = draft[collectionForType(item.type)].some(entry => entry.sourceId === item.id);
        const row = el(doc, 'div', 'gws-picker-row'); row.dataset.sourceId = item.id;
        row.dataset.gwsSortName=item.name;
        const identity = el(doc, 'div', 'gws-picker-identity'); identity.append(el(doc, 'strong', '', item.name), el(doc, 'span', '', () => t(`item.type.${canonicalItemType(item.type)}`)));
        if (owned) identity.append(el(doc, 'small', 'gws-picker-owned', () => t('sheet.inSheet')));
        row.append(identity, button( () => t(operation?.failed?'common.retry':owned ? 'sheet.addCopy' : 'sheet.addToSheet'), async () => {
          let task=operations.get(item.id);
          if(!task){task=createCopyWorkflow({signal,read:async()=>{
            const current=await api.items.get(item.id);
            if(!current.canOpen || !types.includes(canonicalItemType(current.type)))throw new Error('permission_denied');return current;
          },append:appendItem,flush:()=>queue.flush()});operations.set(item.id,task);}
          const addition=task.run();additions.add(addition);draw();
          try{const current=await addition;operations.delete(item.id);bindTranslation(message, 'textContent', () => `${t('sheet.added')}: ${current.name}`);}
          finally{additions.delete(addition);if(node.isConnected)draw();}
        }, !canEdit() || operation?.pending)); list.append(row);
      }
      bindNameOrder(list,()=>api.i18n.locale);
    }
    async function load() {
      bindTranslation(message, 'textContent', () => t('sheet.libraryLoading')); list.replaceChildren(); list.setAttribute('aria-busy', 'true');
      try {
        const documents = await api.items.list(); if (signal.aborted || !node.isConnected) return;
        items = documents.filter(item => item.canOpen && types.includes(canonicalItemType(item.type)) && (!item.systemId || item.systemId === context.systemId));
        message.textContent = ''; draw();
      } catch {
        if (signal.aborted || !node.isConnected) return;
        bindTranslation(message, 'textContent', () => t('sheet.libraryError')); list.append(button( () => t('common.retry'), load));
      } finally {list.removeAttribute('aria-busy');}
    }
    search.oninput = draw; filter.onchange = draw; await load();
  }
  function createNativeItem(types, {library = context.role === 'gm'} = {}) {
    if (!canEdit() || library && context.role !== 'gm') return;
    const node = modal( () => t(library ? 'sheet.createItem' : 'sheet.createOwnedTitle')), body = el(doc, 'form', 'gws-modal-body'), choice = el(doc, 'label', 'gws-field', () => t('common.type')), select = el(doc, 'select');
    node.dataset.gwsCreate = library ? 'library' : 'owned'; body.noValidate = true;
    for (const type of types) {const option = el(doc, 'option', '', () => t(`item.type.${type}`)); option.value = type; bindTranslation(option,'data-gws-sort-name',()=>t(`item.type.${type}`)); select.append(option);} bindNameOrder(select,()=>api.i18n.locale); choice.append(select); body.append(choice);
    const holder = el(doc, 'div'); body.append(holder);
    let type = types[0], data, itemName = '', creating = false, creation, currentEditor;
    const drafts = new Map();
    const workflow = createItemWorkflow({
      create: async (input, options) => {
        if (!library) return {name: input.name, type: input.type, data: input.data};
        const result = await api.items.create(input, options); return result.item || await api.items.get(result.id);
      }, append: appendItem, flush: () => queue.flush(),
    });
    node.addEventListener('gravewright:sheet-flush', event => {if (creation) event.detail.waitUntil(creation);});
    function editor() {
      data = drafts.get(type) || createItemSheet(type); drafts.set(type, data);
      currentEditor = itemEditor({doc, t, type, data: () => data, name: () => itemName, canEdit: () => !workflow.started, signal, embedded: true, mode: 'edit', toggle: false,
        onNameChange: value => {itemName = value;}, changed: (path, value) => {if (path === 'core.name') itemName = value; else data[path] = value;}});
      editors.add(currentEditor); holder.replaceChildren(currentEditor);
      const input = holder.querySelector('[data-gws-item-field="core.name"]'); if (input) input.dataset.gwsAutofocus = '';
    }
    select.onchange = () => {
      const shared = Object.fromEntries(['description', 'notes', 'img', 'source'].map(key => [key, data[key]]));
      type = select.value; data = drafts.get(type) || createItemSheet(type); Object.assign(data, shared); drafts.set(type, data); editor();
    }; editor();
    const submit = button( () => t(library ? 'sheet.createAndAdd' : 'sheet.createOwned'), async () => {
      if (creating) return;
      if (!workflow.started && currentEditor.validate && !currentEditor.validate({focus: true})) return;
      if (!itemName.trim()) {currentEditor.showError?.({message: t('sheet.nameRequired')}); holder.querySelector('[data-gws-item-field="core.name"]')?.focus(); return;}
      creating = true; select.disabled = true;
      node.querySelector('.gws-modal-notice').hidden = true;
      const controls = [...holder.querySelectorAll('input,select,textarea,button')].map(control => [control, control.disabled]);
      for (const [control] of controls) control.disabled = true;
      try {
        creation = workflow.run({name: itemName.trim(), type, data: normalizeItemSheet(type, data)});
        await creation; node.close();
      } catch (error) {
        currentEditor.showError?.(error); bindTranslation(submit, 'textContent', () => t('common.retry'));
        const message = node.querySelector('.gws-modal-notice'); bindTranslation(message, 'textContent', () => t('sheet.createError')); message.hidden = false;
      } finally {
        creation = undefined; creating = false;
        select.disabled = workflow.started;
        if (!workflow.started) for (const [control, disabled] of controls) if (control.isConnected) control.disabled = disabled;
      }
    });
    const footer = el(doc, 'footer', 'gws-modal-footer'); footer.append(button( () => t('common.cancel'), () => node.close()), submit); body.append(footer);
    body.onsubmit = event => {event.preventDefault(); if (!submit.disabled) submit.click();};
    body.addEventListener('keydown', event => {if (event.key === 'Enter' && event.target.localName === 'input') {event.preventDefault(); if (!submit.disabled) submit.click();}});
    node.append(body); holder.querySelector('[data-gws-item-field="core.name"]')?.focus();
  }
  // Copy only documents read through the current table's authorized native API.
  let drops = Promise.resolve();
  const dropTarget = root.closest('.gw-window,.item-sheet') || shell;
  dropTarget.addEventListener('dragover', event => {if (canEdit() && [...event.dataTransfer.types].includes('application/x-gravewright-item')) {event.preventDefault(); event.dataTransfer.dropEffect = 'copy';}}, {signal});
  dropTarget.addEventListener('drop', event => {
    if (!canEdit() || ![...event.dataTransfer.types].includes('application/x-gravewright-item')) return;
    event.preventDefault(); const raw = event.dataTransfer.getData('application/x-gravewright-item');
    drops = drops.catch(() => {}).then(async () => {
      const reference = JSON.parse(raw);
      if (reference.tableId !== context.tableId || typeof reference.id !== 'string') throw new Error('unsupported_item');
      const item = await api.items.get(reference.id);
      if (signal.aborted) return;
      if (!item.canOpen || item.systemId && item.systemId !== context.systemId || !canonicalItemType(item.type)) throw new Error('unsupported_item');
      appendItem(item); await queue.flush();
    }); drops.catch(() => {if (!signal.aborted) {bindTranslation(notice, 'textContent', () => t('sheet.dropRejected')); notice.hidden = false;}});
  }, {signal});
  async function flushAll() {let current; do {current = drops; await current.catch(() => {}); await Promise.all([...work]); await queue.flush();} while (current !== drops || work.size);}
  root.closest('.gw-window,.item-sheet')?.addEventListener('gravewright:sheet-flush', event => event.detail.waitUntil(flushAll()), {signal});
  const unsubscribe = api.events.on('actors.changed', async () => {
    if (signal.aborted || queue.dirty || queue.pending || uploading || work.size || modals.size || held || refreshing) return;
    refreshing = true;
    try {
      const current = await api.actors.sheet(context.actorId, context.tokenId ? {tokenId: context.tokenId} : {});
      if (!signal.aborted && !queue.dirty && !queue.pending && !work.size && !modals.size && !held && (current.version !== view.version || current.sheetVersion !== view.sheetVersion)) {view = current; draft = normalizeSheet(current.data); name = current.name; render();}
    } catch (error) {report(error);} finally {refreshing = false;}
  });
  async function refreshSettings() {
    if(!settingsPending || refreshingSettings || signal.aborted || modals.size || work.size || uploading || held)return;
    refreshingSettings=true;
    try {
      await queue.flush();
      if(signal.aborted || modals.size || work.size || uploading)return;
      render();
    } catch(error) {report(error);} finally {refreshingSettings=false;}
  }
  const unsubscribeSettings=system.settings?.subscribe(()=>{settingsPending=true;void refreshSettings();});
  const unsubscribeLanguage = system.subscribeLanguage?.(() => {
    if (signal.aborted) return;
    render();
    for (const node of modals) refreshTranslations(node);
    for (const editor of editors) if (editor.isConnected) editor.refreshLanguage?.(); else editors.delete(editor);
  });
  let disposed=false;
  function dispose() {
    if(disposed)return;disposed=true;
    if (typeof unsubscribe === 'function') unsubscribe();
    if(typeof unsubscribeSettings==='function')unsubscribeSettings();
    unsubscribeLanguage?.();for (const node of modals) node.close(true);editors.clear();queue.dispose();
  }
  signal.addEventListener('abort',dispose,{once:true});block.onDispose?.(dispose);
  board = createBoard({doc, shell, t, api, context, signal, storage: system.storage, notice, actions, prefix, draft: () => draft, view: () => view, name: () => name, canEdit, rules: getRules, settings: () => system.settings?.current,
    changed, mark: () => queue.mark(), tracked, hold, field, saveLine, stepAttribute, editAttribute, replaceSheet, openItem, updateItem, duplicate, removeItem, removePool, toChat, openImages, openSettings, addItem: types => chooseItem(types)});
  if (blank && view.canEdit) board.startEditing();
  await board.ready; if (signal.aborted) return;
  render(); return {flush: flushAll, dispose};
}
