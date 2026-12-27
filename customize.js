import {el, openModal, bindTranslation, refreshTranslations} from './ui.js';
import {RULE_DEFAULTS} from './settings.js';
import {createDeckImporter, validateDeckCatalog} from './deck-importer.js';
import {PUBLIC_PACKAGE_NAME, OFFICIAL_LOGO, PERMISSION_NOTICE} from './permission.js';
import {openLegacyMigration} from './legacy-ui.js';

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/** The settings of the table: deck, currency and rules. `setup` is the first configuration of a new table. */
export async function openCustomization(context, system, {setup = false} = {}) {
  if (system.customization?.isConnected) {system.customization.querySelector('button')?.focus();return system.customization;}
  const {api,assets,signal} = context, t = system.t, doc = globalThis.document;
  await system.settings.refresh();
  if (system.compatibility) {
    try {await system.compatibility.refresh();}
    catch (error) {if (signal.aborted || error.code === 'cancelled') throw error;}
  }
  const modal = openModal(api,doc,()=>t(setup ? 'settings.setupTitle' : 'settings.title'),signal,()=>t('common.close'));
  modal.classList.add('gws-customization'); system.customization = modal; modal.dataset.gwsSetup = String(setup);
  const isGM = system.settings.isGM, body = el(doc,'div','gws-modal-body'), notice = el(doc,'p','gws-customize-notice'), content = el(doc,'div','gws-customize-content');
  notice.setAttribute('role','status'); notice.hidden = true;
  const importer = createDeckImporter(context), previews = new Set(), tabs = el(doc,'nav','gws-tabs'), tabButtons = new Map();
  let tab = 'table', base = system.settings.current, draft = system.settings.current, revision = system.settings.revision, choice = '', busy = false, conflict = false, work, catalog, decks = [], cancelImport, progress = null;
  body.append(...setup ? [] : [tabs],notice,content); modal.append(body);

  const deckChoice = settings => {
    if (settings.deck.themeId && decks.some(deck => deck.id === settings.deck.instanceId)) return `theme:${settings.deck.themeId}`;
    return decks.some(deck => deck.id === settings.deck.instanceId) ? `deck:${settings.deck.instanceId}` : '';
  };
  // A new table starts with a deck already marked; confirming is one click.
  const suggested = () => deckChoice(base) || (setup ? 'theme:gravewright' : '');
  const changed = () => !same(draft.currency,base.currency) || !same(draft.rules,base.rules) || choice !== suggested();
  function message(key, params) {
    notice.hidden = !key; if (!key) return;
    bindTranslation(notice,'textContent',()=>t(key,params)); notice.setAttribute('role',/error|conflict|hostUpdate/.test(key) ? 'alert' : 'status');
  }
  function update() {
    modal.setAttribute('aria-busy',String(busy));
    for (const node of content.querySelectorAll('button,input,select')) node.disabled = busy || node.dataset.gwsReadOnly === 'true';
    for (const node of tabButtons.values()) node.disabled = busy;
    const save = content.querySelector('[data-gws-save]'); if (save) save.disabled = busy || conflict || (setup ? !choice : !changed());
    const reload = content.querySelector('[data-gws-reload]'); if (reload) reload.hidden = !conflict;
    for (const node of content.querySelectorAll('.gws-deck-option')) node.classList.toggle('gws-deck-selected',choice === `theme:${node.dataset.gwsTheme}`);
  }
  function reset() {base = system.settings.current; draft = system.settings.current; revision = system.settings.revision; choice = suggested(); conflict = false;}
  async function run(task) {
    if (busy || signal.aborted) return;
    busy = true; message(''); update(); work = Promise.resolve().then(task);
    try {await work;} catch (error) {
      conflict = error.code === 'conflict';
      message({conflict:'settings.conflict',cancelled:'settings.importPaused','host-update-required':'settings.hostUpdateRequired'}[error.code] ?? 'settings.error');
    } finally {work = null; cancelImport = null; busy = false; progress?.remove(); progress = null; if (modal.isConnected) update();}
  }
  const writable = node => {node.dataset.gwsReadOnly = String(!isGM); node.disabled = !isGM; return node;};
  function section(title, ...nodes) {const node = el(doc,'section','gws-settings-group'); node.append(el(doc,'h3','',()=>t(title)),...nodes); return node;}
  function toggle(key, hint, checked, change) {
    const label = el(doc,'label','gws-setting-switch'), input = writable(el(doc,'input')); input.type = 'checkbox'; input.checked = checked;
    bindTranslation(label,'title',()=>t(hint)); input.onchange = () => {change(input.checked); update();};
    label.append(input,el(doc,'span','',()=>t(key))); return label;
  }
  function preview(theme) {
    const window = openModal(api,doc,()=>t(theme.titleKey),signal,()=>t('common.close')); window.classList.add('gws-deck-preview');
    previews.add(window); window.addEventListener('close',()=>previews.delete(window),{once:true});
    const grid = el(doc,'div','gws-modal-body gws-card-gallery');
    for (const card of theme.cards) {const figure = el(doc,'figure','gws-card-preview'), img = el(doc,'img'); img.src = assets.url(card.front); img.alt = card.name; img.loading = 'lazy'; figure.append(img,el(doc,'figcaption','',card.name)); grid.append(figure);}
    window.append(grid);
  }
  function deckSection() {
    const gallery = el(doc,'div','gws-deck-gallery'); gallery.setAttribute('role','radiogroup'); bindTranslation(gallery,'aria-label',()=>t('settings.decks'));
    const select = decks.some(deck => deck.id !== base.deck.instanceId || !base.deck.themeId) || choice.startsWith('deck:') ? writable(el(doc,'select')) : null;
    for (const theme of catalog.themes) {
      const node = el(doc,'div','gws-deck-option'), label = el(doc,'label'), input = writable(el(doc,'input')), image = el(doc,'img','gws-deck-cover');
      node.dataset.gwsTheme = theme.id; input.type = 'radio'; input.name = 'gws-deck'; input.dataset.gwsDeckTheme = theme.id; input.checked = choice === `theme:${theme.id}`;
      input.onchange = () => {choice = `theme:${theme.id}`; if (select) select.value = ''; update();};
      image.src = assets.url(theme.preview); image.alt = ''; const title = el(doc,'span','gws-deck-name'); title.append(input,el(doc,'strong','',()=>t(theme.titleKey))); label.append(image,title);
      const see = el(doc,'button','gws-button gws-link',()=>t('settings.preview')); see.type = 'button'; see.onclick = () => preview(theme);
      node.append(label,see); gallery.append(node);
    }
    if (!select) return section('settings.decks',gallery);
    select.dataset.gwsDeck = ''; bindTranslation(select,'aria-label',()=>t('settings.existingDeck'));
    const empty = el(doc,'option','','—'); empty.value = ''; select.append(empty);
    for (const deck of decks) {const option = el(doc,'option','',deck.name); option.value = deck.id; select.append(option);}
    select.value = choice.startsWith('deck:') ? choice.slice(5) : '';
    select.onchange = () => {choice = select.value ? `deck:${select.value}` : ''; for (const input of gallery.querySelectorAll('input')) input.checked = false; update();};
    const row = el(doc,'label','gws-setting-row'); row.append(el(doc,'span','',()=>t('settings.existingDeck')),select);
    return section('settings.decks',gallery,row);
  }
  function renderTable() {
    const name = writable(el(doc,'input')); name.type = 'text'; name.maxLength = 60; name.value = draft.currency.label; name.dataset.gwsCurrencyLabel = '';
    bindTranslation(name,'placeholder',()=>t('rules.gold')); bindTranslation(name,'aria-label',()=>t('settings.currencyName')); name.oninput = () => {draft.currency.label = name.value; update();};
    const row = el(doc,'label','gws-setting-row'); row.append(el(doc,'span','',()=>t('settings.currencyName')),name);
    const rules = el(doc,'div','gws-setting-switches');
    rules.append(toggle('settings.usePowerPoints','settings.usePowerPointsHint',!draft.rules.noPowerPoints,value=>{draft.rules.noPowerPoints = !value;}));
    for (const key of Object.keys(RULE_DEFAULTS).filter(key => key !== 'noPowerPoints')) {
      const node = toggle(`settings.rule.${key}`,`settings.rule.${key}.hint`,draft.rules[key],value=>{draft.rules[key] = value;}); node.querySelector('input').dataset.gwsRule = key; rules.append(node);
    }
    rules.append(toggle('settings.showCurrency','settings.showCurrencyHint',draft.currency.enabled,value=>{draft.currency.enabled = value;}));
    content.append(deckSection(),section('settings.rules',row,rules));
    if (!isGM) return;
    const footer = el(doc,'footer','gws-modal-footer'), reload = el(doc,'button','gws-button',()=>t('settings.reload')), save = el(doc,'button','gws-button gws-primary',()=>t(setup ? 'settings.finish' : 'common.save'));
    reload.type = save.type = 'button'; reload.dataset.gwsReload = ''; save.dataset.gwsSave = ''; footer.append(reload,save); content.append(footer);
    reload.onclick = () => void run(async () => {await system.settings.refresh(); decks = (await api.cards.state()).decks; reset(); render();});
    save.onclick = () => void run(saveAll);
  }
  async function deckOf() {
    if (choice === deckChoice(base)) return base.deck;
    decks = (await api.cards.state()).decks;
    if (choice.startsWith('deck:')) {
      const deck = decks.find(value => value.id === choice.slice(5)); if (!deck) throw Object.assign(new Error('deck-required'),{code:'deck-required'});
      return {instanceId:deck.id,name:deck.name,themeId:''};
    }
    const theme = catalog.themes.find(value => `theme:${value.id}` === choice); if (!theme) return base.deck;
    cancelImport = new AbortController(); progress = el(doc,'progress','gws-import-progress'); progress.max = theme.cards.length + 1; progress.value = 0;
    content.querySelector('.gws-modal-footer').prepend(progress);
    return importer.importTheme(theme,{name:t(theme.titleKey),signal:cancelImport.signal,onProgress:state => {if (!progress) return;
      progress.value = state.completed; bindTranslation(progress,'aria-label',()=>t('settings.importProgress',state));}});
  }
  async function saveAll() {
    // Stop before importing when another GM has already changed the table.
    await system.settings.refresh(); if (system.settings.revision !== revision) throw Object.assign(new Error('conflict'),{code:'conflict'});
    const deck = await deckOf();
    await system.settings.save({...draft,deck},{expectedRevision:revision});
    if (setup) {queueMicrotask(() => modal.close()); return;}
    decks = (await api.cards.state()).decks; reset(); render(); message('settings.saved');
  }
  function renderAbout() {
    const section = el(doc,'section','gws-package-about'), logo = el(doc,'img','gws-permission-logo');
    logo.src = assets.url(OFFICIAL_LOGO); logo.alt = 'Savage Worlds Fan Product';
    const copy = el(doc,'div','gws-package-about-copy');
    copy.append(el(doc,'h3','',PUBLIC_PACKAGE_NAME));
    const permission = el(doc,'p','gws-permission-notice',PERMISSION_NOTICE); permission.lang = 'en'; permission.setAttribute('translate','no');
    const website = el(doc,'a','gws-button',()=>t('permission.officialRules')); website.href = 'https://peginc.com/'; website.target = '_blank'; website.rel = 'noopener noreferrer';
    copy.append(permission,website); section.append(logo,copy); content.append(section);
    const previous = system.compatibility?.current;
    if (previous && previous.state !== 'absent') {
      const migration = el(doc,'section','gws-settings-group'), open = el(doc,'button','gws-button',()=>t('legacy.title')); open.type = 'button'; open.onclick = () => openLegacyMigration(context,system);
      migration.dataset.gwsLegacyMigration = '';
      migration.append(el(doc,'p','',()=>t(previous.active ? 'legacy.active' : previous.active === false ? 'legacy.inactive' : 'legacy.unknown')),open);
      content.append(migration);
    }
  }
  function render() {
    content.replaceChildren();
    for (const [id,node] of tabButtons) node.setAttribute('aria-selected',String(tab === id));
    if (!catalog) {content.append(el(doc,'p','',()=>t('common.loading'))); return;}
    if (tab === 'table') renderTable(); else renderAbout();
    update();
  }
  tabs.setAttribute('role','tablist'); bindTranslation(tabs,'aria-label',()=>t('settings.title'));
  for (const [id,key] of [['table','settings.table'],['about','permission.about']]) {
    const node = el(doc,'button','gws-tab',()=>t(key)); node.type = 'button'; node.setAttribute('role','tab'); node.dataset.gwsSettingsTab = id; node.onclick = () => {tab = id; render();}; tabButtons.set(id,node); tabs.append(node);
  }
  const releases = [system.settings.subscribe(() => {
    if (!modal.isConnected || busy || system.settings.revision === revision) return;
    // Another GM finished the first configuration.
    if (setup) {modal.close(true); return;}
    if (changed()) {conflict = true; message('settings.conflict'); update(); return;}
    reset(); render();
  }), system.subscribeLanguage?.(() => {
    refreshTranslations(modal); for (const window of previews) if (window.isConnected) refreshTranslations(window);
  }), system.compatibility?.subscribe(() => {if (modal.isConnected && !busy && tab === 'about' && !content.contains(doc.activeElement)) render();})];
  const release = () => {for (const callback of releases) callback?.();};
  modal.addEventListener('gravewright:sheet-flush',event => event.detail?.waitUntil?.(work ?? Promise.resolve()));
  modal.addEventListener('close',() => {release(); cancelImport?.abort(); if (system.customization === modal) system.customization = null;},{once:true});
  context.onDispose?.(() => {release(); modal.close(true);});
  render();
  try {catalog = validateDeckCatalog(await assets.json('assets/action-decks/catalogue.json')); decks = (await api.cards.state()).decks; reset(); render();}
  catch {message('settings.error');}
  modal.setAttribute('aria-busy',String(busy));
  if (setup) content.querySelector('[data-gws-save]')?.focus({preventScroll:true});
  return modal;
}

/** Open the first configuration once the table is ready and its entry window is closed. */
export function openFirstSetup(context, system, {doc = globalThis.document, limit = 5000} = {}) {
  if (!system.settings.isGM || system.settings.revision !== null) return () => {};
  const started = Date.now(); let timer;
  const stop = () => {clearTimeout(timer); context.signal.removeEventListener('abort',stop);};
  context.signal.addEventListener('abort',stop,{once:true});
  const attempt = () => {
    if (context.signal.aborted || system.settings.revision !== null) return stop();
    const entering = doc.querySelector('.entry-preferences-modal') || !doc.querySelector('[data-onboarding-ready=true]') && Date.now() - started < limit;
    if (entering) {timer = setTimeout(attempt,250); return;}
    stop(); void openCustomization(context,system,{setup:true}).catch(() => {});
  };
  attempt(); return stop;
}
