import { cardFromScore, cardDisplay } from './initiative.js';
import { el, openModal, bindTranslation, refreshTranslations } from './ui.js';
import { openLegacyMigration } from './legacy-ui.js';
import { createTrackerController, identity, bennyCount, npcBennyTarget } from './tracker-controller.js';
export { createTrackerController };

// Table storage has no change event. Only a pause made on another screen waits for this check.
const ACTIVE_CHECK = 4000, IDLE_CHECK = 60000, PENDING_CHECK = 1000, SETTLE = 250;
// Drawn for this package on a 24 px grid.
const GLYPHS = {
  start: 'M4 4l11 11M20 4 9 15M13 17l4-4M11 17l-4-4M15.2 15.2 20 20M8.8 15.2 4 20', stop: 'M6 21V3.5M6 4.5h12l-3 4 3 4H6',
  pause: 'M8.5 5v14M15.5 5v14', resume: 'm8 5 11 7-11 7Z', previous: 'M20 12H5M11 6l-6 6 6 6', next: 'M4 12h15M13 6l6 6-6 6',
  nextRound: 'M19.4 8.6a8.2 8.2 0 1 0 .6 5M20 3.6v5.2h-5.2M9 12.4h6M12 9.4v6',
  deal: 'M8.5 6.5 16 4.6a1 1 0 0 1 1.2.7l2.8 11a1 1 0 0 1-.7 1.2l-7.5 1.9a1 1 0 0 1-1.200-.7L7.800 7.700a1 1 0 0 1 .7-1.200ZM7 9.500l-2.400.900a1 1 0 0 0-.6 1.300l3.300 8.300a1 1 0 0 0 1.300.6l2.400-.9M14 9.300l1.900 2.200-.7 2.800-1.900-2.200Z',
  beginRound: 'M12 3.500l2.300 5 5.400.600-4 3.700 1.100 5.400L12 15.500l-4.800 2.700 1.100-5.400-4-3.700 5.400-.6Z',
  add: 'M5.8 8a3.7 3.7 0 1 0 7.4 0 3.7 3.7 0 1 0-7.4 0M2.8 20c.2-4 2.6-6 6.7-6 2 0 3.6.5 4.8 1.4M18.5 14v7M15 17.5h7',
  deck: 'M7 3.500h9a1.500 1.500 0 0 1 1.500 1.500v11a1.500 1.500 0 0 1-1.500 1.500H7A1.500 1.500 0 0 1 5.500 16V5A1.500 1.500 0 0 1 7 3.500ZM8.500 20.500h10a2 2 0 0 0 2-2v-11M11.500 7.500l2.200 3-2.200 3-2.200-3Z',
  holding: 'M7 3.5h10M7 20.5h10M8.500 3.500c0 4.500 7 5 7 8.500s-7 4-7 8.500M15.500 3.500c0 4.500-7 5-7 8.500s7 4 7 8.500',
  benny: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17ZM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM12 3.500V7M12 17v3.500M3.500 12H7M17 12h3.500',
  minus: 'M6 12h12', plus: 'M12 6v12M6 12h12', actions: 'M12 5h.01M12 12h.01M12 19h.01',
};
const progressOf = kind => kind === 'deal' ? 'deal' : /start$/.test(kind) && kind !== 'round-start' ? 'start'
  : /Round$|^round-start$|beginRound/.test(kind) ? 'round' : /Turn$|^hold-/.test(kind) ? 'turn' : kind === 'stop' ? 'stop' : 'update';

/** The package owns controls and rules; the native panel supplies its layout. */
export async function mountCombatTracker(block, system) {
  const { root, api, storage, context, signal } = block, doc = root.ownerDocument, t = system.t;
  const controller = createTrackerController({ api, storage, sceneId: context.sceneId, settings: system.settings,
    compatibility: system.compatibility, t });
  const shell = el(doc, 'section', 'gws-tracker gw-combat-panel'); shell.setAttribute('translate', 'no');
  const target = el(doc, 'div', 'gw-combat-panel__state'); shell.append(target); root.append(shell);
  // The host's delegated handlers stay on the containing panel. These controls own their events.
  shell.addEventListener('click', event => event.stopPropagation(), { signal });
  const pending = new Set();
  let view, busy = false, progress = 'update', failure = '', disposed = false, retryTask, currentModal, actionMenu;
  let reading, dirty = false, received = {}, rereadTimer, checkTimer, pendingTimer, pendingWait = PENDING_CHECK, pendingId, checkedAt = 0, lastRender = '';
  // Each part keeps its nodes until its own content changes, so a turn rebuilds
  // neither the other rows nor scrolling or focus.
  const parts = new Map(), rows = new Map(), tools = new Map(), controls = new Set();
  const lockable = (node, disabled) => { node.gwsLocked = !!disabled; node.disabled = busy || node.gwsLocked; controls.add(node); return node; };
  function part(name, content, build) {
    const saved = parts.get(name); if (saved?.content === content) return saved.node;
    const node = build(); parts.set(name, { content, node }); return node;
  }
  function place(parent, nodes) {
    const kept = new Set(nodes);
    for (const child of [...parent.children]) if (!kept.has(child)) child.remove();
    nodes.forEach((node, index) => { if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] || null); });
    return parent;
  }
  const failureText = () => { const key = `tracker.error.${failure}`, value = t(key); return value === key ? t('tracker.error.unavailable') : value; };
  // The host sends an empty name when this member may not know who it is.
  const nameOf = entry => String(entry?.name || '').trim() || t('tracker.unknown');
  function glyph(name) {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = doc.createElementNS(svg.namespaceURI, 'path');
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
    path.setAttribute('d', GLYPHS[name]); svg.append(path); return svg;
  }

  // Commands
  function updateModalControls() {
    if (!currentModal?.isConnected) return;
    for (const node of currentModal.querySelectorAll('[data-gws-tracker-modal-button]'))
      node.disabled = busy || view?.paused === true || node.dataset.gwsCommitted === 'true' || node.dataset.gwsTrackerUnavailable === 'true';
  }
  function modalFailure() {
    if (!currentModal?.isConnected) return;
    let notice = currentModal.querySelector('.gws-modal-notice');
    if (!notice) { notice = el(doc, 'p', 'gws-modal-notice'); notice.setAttribute('role', 'alert'); currentModal.append(notice); }
    bindTranslation(notice, 'textContent', failureText);
  }
  async function run(task, status = 'update') {
    if (busy || disposed) return;
    const holder = actionMenu?.trigger || (shell.contains(doc.activeElement) ? doc.activeElement : null);
    busy = true; progress = status; failure = ''; retryTask = task; render(); updateModalControls();
    let complete; const completion = new Promise(resolve => { complete = resolve; }); pending.add(completion);
    try {
      await reading; if (disposed) return;
      await task(); retryTask = undefined;
    } catch (error) { failure = error.code || 'unavailable'; modalFailure(); await controller.refresh().catch(() => {}); }
    finally {
      busy = false; pending.delete(completion); complete();
      if (!disposed) {
        // Every command ends with an authorized read; older event projections stay out.
        if (received.state?.version <= controller.snapshot().state?.version) received = {};
        view = controller.snapshot(); render(); updateModalControls(); returnFocus(holder); watchPending();
        if (dirty && (received.state || received.cards)) void synchronize();
        dirty = false;
      }
    }
  }
  function returnFocus(holder) {
    if (!holder || currentModal?.isConnected || doc.activeElement && doc.activeElement !== doc.body) return;
    const { gwsTrackerMenu: menu, gwsTrackerAction: action } = holder.dataset;
    const next = holder.isConnected && !holder.disabled ? holder : menu ? target.querySelector(`[data-gws-tracker-menu="${CSS.escape(menu)}"]`)
      : target.querySelector('[data-gws-tracker-primary]:not(:disabled)') ?? (action ? target.querySelector(`[data-gws-tracker-action="${action}"]`) : null);
    if (next && !next.disabled) next.focus({ preventScroll: true });
  }
  function button(key, task, { icon, status, primary = false, danger = false } = {}) {
    const node = el(doc, 'button', icon ? 'gw-combat-icon' : 'gws-button', icon ? undefined : () => t(key)); node.type = 'button'; node.dataset.gwsTrackerAction = key;
    if (icon) { node.append(glyph(icon)); bindTranslation(node, 'aria-label', () => t(key)); bindTranslation(node, 'title', () => t(key)); }
    if (primary) node.classList.add('gw-combat-icon--primary'); if (danger) node.classList.add('gw-combat-icon--danger');
    node.addEventListener('click', () => void run(task, status), { signal }); return node;
  }
  /** One toolbar button, kept for as long as the panel is open. */
  function tool(key, task, { disabled = false, labelled = false, ...options } = {}) {
    let node = tools.get(key);
    if (!node) {
      node = button(key, task, options); tools.set(key, node);
      if (labelled) { node.classList.add('gws-tracker-main'); node.dataset.gwsTrackerPrimary = ''; node.append(el(doc, 'span', '', () => t(key))); }
    }
    return lockable(node, disabled);
  }

  // Panel
  const isPending = () => !!view.tracker.operation, isLocked = () => view.paused || isPending();
  function header(state, shown) {
    const current = shown.find(entry => entry.current || entry.is_current), index = shown.indexOf(current);
    const next = shown.find(entry => entry.is_next) || (current ? shown.slice(index + 1).find(entry => !entry.defeated) : null);
    const node = part('header', JSON.stringify([state.active, state.round, current?.id, current?.name]), () => {
      const value = el(doc, 'header', 'gw-combat-header');
      value.append(el(doc, 'strong', 'gw-combat-header__title', () => t(state.active ? 'tracker.round' : 'tracker.inactive', { round: state.round })));
      if (state.active && current) value.append(el(doc, 'span', 'gw-combat-header__current', () => nameOf(current)));
      return value;
    });
    // Progress takes the place of the next name, so the list never moves.
    const running = busy ? progress : isPending() && !view.resumable ? progressOf(view.tracker.operation.kind) : '';
    const aside = part('aside', '', () => el(doc, 'div', 'gws-tracker-aside'));
    node.classList.toggle('is-running', !!running);
    place(aside, [...state.active && next && view.dealt ? [part('next', JSON.stringify([next.id, next.name]), () => el(doc, 'span', 'gw-combat-header__next', () => t('tracker.nextUp', { name: nameOf(next) })))] : [],
      ...running ? [part('progress', running, () => { const label = el(doc, 'span', 'gws-tracker-progress', () => t(`tracker.progress.${running}`)); label.setAttribute('role', 'status'); return label; })] : []]);
    if (aside.parentElement !== node) node.append(aside);
    return node;
  }
  /** The wide button is always the next thing to do in the fight. */
  function primary(state) {
    const locked = isPending(), options = { labelled: true, primary: true, disabled: locked };
    if (!state.active) return tool('tracker.start', controller.start, { ...options, icon: 'start', status: 'start', disabled: locked || !state.combatants.length || !view.deck });
    if (view.paused) return tool('tracker.resume', controller.resume, { ...options, icon: 'resume' });
    if (!view.dealt) return tool('tracker.deal', () => controller.dealRound(), { ...options, icon: 'deal', status: 'deal' });
    if (view.tracker.phase !== 'playing') return tool('tracker.beginRound', controller.beginRound, { ...options, icon: 'beginRound', status: 'round' });
    return tool('tracker.next', controller.next, { ...options, icon: 'next', status: 'turn' });
  }
  function toolbars(state) {
    const locked = isLocked(), playing = view.dealt && view.tracker.phase === 'playing';
    const main = part('toolbar', '', () => el(doc, 'div', 'gw-combat-toolbar')), second = part('rollbar', '', () => el(doc, 'div', 'gw-combat-rollbar'));
    place(main, !state.active ? [primary(state)] : [
      tool('tracker.previous', controller.previous, { icon: 'previous', status: 'turn', disabled: locked || !view.dealt }), primary(state),
      tool('tracker.nextRound', controller.nextRound, { icon: 'nextRound', status: 'round', disabled: locked || !playing }),
      ...view.paused ? [] : [tool('tracker.pause', controller.pause, { icon: 'pause', disabled: locked })],
      tool('tracker.stop', controller.stop, { icon: 'stop', status: 'stop', danger: true }),
    ]);
    const bennies = bennyCount(view.tracker.gmBennies), pool = part('bennies', '', () => {
      const node = el(doc, 'div', 'gws-tracker-bennies'); node.setAttribute('role', 'group'); bindTranslation(node, 'aria-label', () => t('tracker.gmBennies'));
      const label = el(doc, 'span', 'gws-tracker-bennies-label'); label.append(glyph('benny'), el(doc, 'span', '', () => t('tracker.gmBennies'))); node.append(label); return node;
    });
    const count = part('benny-count', String(bennies), () => { const node = el(doc, 'output', '', String(bennies)); node.setAttribute('aria-live', 'polite'); return node; });
    place(pool, [pool.firstElementChild, tool('tracker.gmBennyRemove', () => controller.adjustGMBennies(-1), { icon: 'minus', disabled: isPending() || !bennies }), count,
      tool('tracker.gmBennyAdd', () => controller.adjustGMBennies(1), { icon: 'plus', disabled: isPending() })]);
    place(second, [pool, tool('tracker.add', add, { icon: 'add', disabled: locked }), tool('tracker.configureDeck', deckSettings, { icon: 'deck', disabled: state.active || isPending() })]);
    return [main, second];
  }
  function notices(state) {
    const shown = [], { isGM } = view, resumable = isGM && !busy && view.resumable;
    if (view.paused) shown.push(part('paused', '', () => el(doc, 'p', 'gws-tracker-status gws-tracker-paused', () => t('tracker.paused'))));
    else if (state.active && !view.dealt && !isGM) shown.push(part('waiting', '', () => el(doc, 'p', 'gws-tracker-status', () => t('tracker.notDealt'))));
    else if (state.active && view.dealt && view.tracker.phase !== 'playing') shown.push(part('phase', '', () => el(doc, 'p', 'gws-tracker-status gws-tracker-phase', () => t('tracker.ready'))));
    if (isGM && !state.active && !view.deck) shown.push(part('deck', '', () => {
      const node = el(doc, 'div', 'gws-tracker-status gws-tracker-deck-needed'); node.append(el(doc, 'span', '', () => t('tracker.deckNeeded')));
      if (system.openSetup) node.append(lockable(button('tracker.chooseDeck', async () => { void system.openSetup(); }), false));
      return node;
    }));
    if (failure || resumable) shown.push(part('failure', JSON.stringify([failure, resumable, !!retryTask]), () => {
      const node = el(doc, 'div', `gws-tracker-status${failure ? ' gws-tracker-error' : ''}`); node.setAttribute('role', failure ? 'alert' : 'status');
      node.append(el(doc, 'span', '', failure ? failureText : () => t('tracker.interrupted')));
      if (resumable) node.append(lockable(button(failure ? 'common.retry' : 'tracker.finish', controller.finishPending, { status: progressOf(view.tracker.operation.kind) }), false));
      else if (retryTask && !isPending()) node.append(lockable(button('common.retry', retryTask), false));
      return node;
    }));
    const legacy = system.compatibility?.current;
    if (legacy && legacy.state !== 'absent') {
      const message = legacy.active ? 'tracker.error.legacy-server-active' : legacy.state === 'unknown' ? 'tracker.error.legacy-status-unavailable' : 'legacy.inactive';
      shown.push(part('legacy', message, () => { const node = el(doc, 'div', 'gws-tracker-status gws-tracker-compatibility');
        node.append(el(doc, 'span', '', () => t(message)), lockable(button('legacy.title', async () => { openLegacyMigration(block, system); }), false)); return node; }));
    }
    return shown;
  }
  function imageAddress(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try { const url = new URL(value, doc.baseURI); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; } catch { return ''; }
  }
  function portrait(entry) {
    const wrap = el(doc, 'span', 'gw-combat-combatant__portrait'), initial = el(doc, 'span', 'gw-combat-combatant__initial', nameOf(entry).charAt(0).toUpperCase());
    wrap.setAttribute('aria-hidden', 'true'); wrap.append(initial);
    const source = imageAddress(entry.portrait_url || entry.portraitUrl || entry.token_url);
    if (source) {
      const image = el(doc, 'img'); image.src = source; image.alt = ''; image.loading = 'lazy'; initial.hidden = true;
      image.addEventListener('error', () => { image.remove(); initial.hidden = false; }, { once: true }); wrap.append(image);
    }
    return wrap;
  }
  /** The address of the dealt card. Packaged decks draw it for every member of the table. */
  function cardImage(card, face) {
    const deck = system.settings?.current?.deck;
    if (card && deck?.themeId && deck.instanceId === view.tracker.deckId && system.asset) {
      const name = card.joker ? `joker-${card.joker}` : `${card.suit}-${({ 11: 'j', 12: 'q', 13: 'k', 14: 'a' })[card.rank] ?? card.rank}`;
      return imageAddress(system.asset(`assets/action-decks/${deck.themeId}/${name}.webp`));
    }
    return imageAddress(face?.frontUrl);
  }
  /** The value in large type beside the whole card; the card opens at a readable size. */
  function cardView(entry, face) {
    const card = cardFromScore(entry.initiative), holding = entry.initiative === 0;
    const name = () => holding ? t('status.holding') : card?.joker ? t('tracker.joker') : card ? cardDisplay(card) : face?.name || t('tracker.noCard');
    const slot = el(doc, 'div', 'gw-combat-combatant__score gws-tracker-draw');
    if (card?.suit === 'hearts' || card?.suit === 'diamonds') slot.classList.add('is-red');
    if (card?.joker) slot.classList.add('is-joker');
    const source = holding ? '' : cardImage(card, face);
    const node = el(doc, source ? 'button' : 'span', 'gws-tracker-card'); if (source) node.type = 'button'; else node.setAttribute('role', 'img');
    bindTranslation(node, 'aria-label', name);
    const drawn = el(doc, 'span', 'gws-tracker-drawn'); drawn.setAttribute('aria-hidden', 'true');
    if (holding) { node.classList.add('is-holding'); drawn.append(glyph('holding')); }
    else if (card?.joker) drawn.append(glyph('beginRound'));
    else if (card) { const [rank, suit] = cardDisplay(card).split(' '); drawn.append(el(doc, 'b', '', rank), el(doc, 'span', '', suit)); }
    else node.classList.add('is-empty');
    node.append(drawn); slot.append(node);
    if (!source) { bindTranslation(node, 'title', name); return slot; }
    const label = el(doc, 'span', 'gws-tracker-value', name), image = el(doc, 'img'); label.setAttribute('aria-hidden', 'true');
    image.src = source; image.alt = ''; image.draggable = false; drawn.hidden = true; slot.prepend(label); node.prepend(image);
    image.addEventListener('error', () => { image.remove(); label.remove(); drawn.hidden = false; node.disabled = true; closeZoom(); }, { once: true });
    node.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') openZoom(node, source); }, { signal });
    for (const type of ['pointerleave', 'blur']) node.addEventListener(type, closeZoom, { signal });
    node.addEventListener('click', event => { if (zoom?.owner === node && event.detail === 0 || zoom?.pinned) closeZoom(); else openZoom(node, source, true); }, { signal });
    return slot;
  }
  let zoom;
  function closeZoom() { zoom?.events.abort(); zoom?.node.remove(); zoom = undefined; }
  function openZoom(owner, source, pinned = false) {
    closeZoom();
    const browser = doc.defaultView, node = el(doc, 'div', 'gws-tracker-zoom directory-context-menu'), events = new AbortController(), image = el(doc, 'img'); image.src = source; image.alt = ''; node.setAttribute('aria-hidden', 'true'); node.append(image);
    const box = owner.getBoundingClientRect(), panel = shell.getBoundingClientRect(), width = Math.min(240, browser.innerWidth * .6), height = width * 1.5, gap = 12;
    const left = panel.left - width - gap >= gap ? panel.left - width - gap : panel.right + width + gap * 2 <= browser.innerWidth ? panel.right + gap : Math.max(gap, box.left - width - gap);
    node.style.width = `${width}px`; node.style.left = `${left}px`;
    node.style.top = `${Math.max(gap, Math.min(browser.innerHeight - height - gap, box.top + box.height / 2 - height / 2))}px`;
    // The host leaves Escape to an open menu; here it closes only the enlarged card.
    doc.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeZoom(); } }, { signal: events.signal, capture: true });
    doc.body.append(node); zoom = { node, owner, pinned, events };
  }
  function resourceBar(value, entry) {
    const max = Number(value.max), current = Number(value.value);
    if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(current)) return null;
    const bar = el(doc, 'div', 'gw-combat-bar'), track = el(doc, 'span', 'gw-combat-bar__track'), fill = el(doc, 'span', 'gw-combat-bar__fill');
    bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', `${value.label || nameOf(entry)}: ${current}/${max}`);
    fill.style.width = `${Math.max(0, Math.min(100, current / max * 100))}%`; track.append(fill);
    bar.append(track, el(doc, 'span', 'gw-combat-bar__value', `${current}/${max}`)); return bar;
  }
  function combatant(entry, face, next, locked) {
    const current = entry.current || entry.is_current;
    const row = el(doc, 'article', 'gw-combat-combatant gws-tracker-row'); row.dataset.gwsCombatant = entry.id;
    for (const [value, name] of [[current, 'is-current'], [next, 'is-next'], [entry.has_acted, 'has-acted'], [entry.defeated, 'is-defeated'], [entry.hidden, 'is-hidden-combatant']]) if (value) row.classList.add(name);
    row.append(el(doc, 'span', `gw-combat-combatant__position${current ? ' gw-combat-combatant__turn-star' : ''}`, current ? '★' : String(entry.position)), portrait(entry));
    const main = el(doc, 'div', 'gw-combat-combatant__main'); main.append(el(doc, 'span', 'gw-combat-combatant__name gws-tracker-name', () => nameOf(entry)));
    const meta = [entry.conditions_count && `${entry.conditions_count} ⊘`, entry.effects_count && `${entry.effects_count} ✦`].filter(Boolean);
    const holding = view.state.active && entry.initiative === 0;
    if (meta.length || holding || entry.defeated || entry.hidden) main.append(el(doc, 'span', 'gw-combat-combatant__meta',
      () => [...meta, holding && t('status.holding'), entry.defeated && t('tracker.defeated'), entry.hidden && t('tracker.hidden')].filter(Boolean).join(' · ')));
    for (const value of entry.bars || (entry.bar ? [entry.bar] : [])) { const bar = resourceBar(value, entry); if (bar) main.append(bar); }
    row.append(main); if (view.state.active) row.append(cardView(entry, face));
    if (view.isGM) {
      const slot = el(doc, 'div', 'gw-combat-combatant__actions'), trigger = el(doc, 'button', 'gw-combat-menu__trigger'); trigger.type = 'button';
      trigger.dataset.gwsTrackerMenu = entry.id; trigger.dataset.gwsTrackerAction = 'tracker.actions'; trigger.append(glyph('actions'));
      for (const name of ['aria-label', 'title']) bindTranslation(trigger, name, () => t('tracker.actions'));
      trigger.setAttribute('aria-haspopup', 'menu'); trigger.setAttribute('aria-expanded', 'false');
      trigger.addEventListener('click', () => void openActions(trigger, entry), { signal });
      trigger.addEventListener('keydown', event => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); void openActions(trigger, entry, event.key === 'ArrowUp'); } }, { signal });
      slot.append(lockable(trigger, locked)); row.append(slot);
    }
    return row;
  }
  function list(state, shown) {
    const node = part('list', '', () => el(doc, 'div', 'gw-combat-list')), locked = isLocked(), seen = new Set(), theme = system.settings?.current?.deck?.themeId;
    const current = shown.findIndex(entry => entry.current || entry.is_current);
    const next = shown.find(entry => entry.is_next) || (current < 0 ? null : shown.slice(current + 1).find(entry => !entry.defeated));
    const entries = shown.map((value, index) => {
      const entry = { ...value, position: value.position || index + 1 }, face = view.cardFaces[entry.id], isNext = state.active && value === next;
      const content = JSON.stringify([entry, face, isNext, locked, view.isGM, state.active, theme]); seen.add(entry.id);
      if (rows.get(entry.id)?.content !== content) rows.set(entry.id, { content, node: combatant(entry, face, isNext, locked) });
      return rows.get(entry.id).node;
    });
    for (const id of rows.keys()) if (!seen.has(id)) rows.delete(id);
    if (zoom && !entries.some(row => row.contains(zoom.owner))) closeZoom();
    return place(node, entries.length ? entries : [part('empty', '', () => el(doc, 'p', 'tool-empty gw-combat-empty', () => t('tracker.empty')))]);
  }
  function render() {
    if (disposed) return;
    const key = JSON.stringify([view, busy, failure, progress, !!retryTask, system.compatibility?.current?.state]);
    if (key === lastRender) return;
    lastRender = key;
    const menuReturn = actionMenu?.trigger.dataset.gwsTrackerMenu; dismissActions();
    shell.setAttribute('aria-busy', String(busy));
    if (!view?.state) { place(target, [part('loading', '', () => el(doc, 'p', '', () => t('common.loading')))]); return; }
    const { state, isGM } = view, shown = state.combatants.filter(entry => isGM || !entry.hidden);
    target.classList.toggle('is-active', !!state.active);
    place(target, [header(state, shown), ...isGM ? toolbars(state) : [], ...notices(state), list(state, shown)]);
    for (const node of controls) if (target.contains(node)) node.disabled = busy || node.gwsLocked; else controls.delete(node);
    if (menuReturn && !busy) target.querySelector(`[data-gws-tracker-menu="${CSS.escape(menuReturn)}"]`)?.focus({ preventScroll: true });
  }

  // Combatant menu
  function dismissActions(restore = false) {
    const menu = actionMenu; if (!menu) return;
    actionMenu = null; menu.events.abort(); menu.node.remove(); menu.trigger.setAttribute('aria-expanded', 'false');
    if (restore && menu.trigger.isConnected) menu.trigger.focus({ preventScroll: true });
  }
  async function openActions(trigger, entry, last = false) {
    if (actionMenu?.trigger === trigger) { dismissActions(true); return; }
    let sheet;
    try { sheet = (await controller.readViews([entry])).get(entry.id); } catch (error) { failure = error.code || 'unavailable'; render(); return; }
    if (disposed || busy || !trigger.isConnected) return;
    const { state, tracker } = view, ready = state.active && view.dealt && tracker.phase === 'ready', holding = sheet.data?.status?.holding === true, entries = [];
    const item = (key, task, disabled = false, status) => entries.push([key, task, disabled, status]);
    item('tracker.setTurn', () => controller.command('setTurn', identity(entry)), !state.active || !view.dealt, 'turn');
    item(holding ? 'tracker.release' : 'tracker.hold', () => controller.hold(entry, !holding), !state.active, 'turn');
    item('tracker.bennyCard', () => controller.bennyCard(entry), !ready || bennyCount(sheet.data?.resources?.bennies) < 1, 'deal');
    if (npcBennyTarget(sheet)) item('tracker.grantGMBenny', () => controller.spendGMBenny(entry), bennyCount(sheet.data?.resources?.bennies) > 0 || bennyCount(tracker.gmBennies) < 1);
    item(entry.hidden ? 'tracker.reveal' : 'tracker.hide', () => controller.command('toggle', { ...identity(entry), hidden: !entry.hidden }));
    item(entry.defeated ? 'tracker.restore' : 'tracker.defeat', () => controller.command('toggle', { ...identity(entry), defeated: !entry.defeated }));
    item('tracker.remove', () => controller.command('remove', identity(entry)));
    dismissActions();
    const browser = doc.defaultView, events = new AbortController(), options = { signal: events.signal };
    const popup = el(doc, 'div', 'gws-tracker-menu directory-context-menu'), menu = el(doc, 'div', 'gw-combat-menu__list');
    popup.setAttribute('translate', 'no'); menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', nameOf(entry));
    for (const [key, task, disabled, status] of entries) {
      const node = el(doc, 'button', `gw-combat-menu-item${key === 'tracker.remove' ? ' gw-combat-menu-item--danger' : ''}`, () => t(key)); node.type = 'button'; node.disabled = disabled;
      node.setAttribute('role', 'menuitem'); node.dataset.gwsTrackerAction = key; node.addEventListener('click', () => void run(task, status), options); menu.append(node);
    }
    popup.append(menu); doc.body.append(popup); actionMenu = { node: popup, trigger, events }; trigger.setAttribute('aria-expanded', 'true');
    const box = popup.getBoundingClientRect(), anchor = trigger.getBoundingClientRect(), margin = 8, below = anchor.bottom + 4;
    popup.style.left = `${Math.max(margin, Math.min(anchor.right - box.width, browser.innerWidth - box.width - margin))}px`;
    popup.style.top = `${Math.max(margin, Math.min(below + box.height <= browser.innerHeight - margin ? below : anchor.top - box.height - 4, browser.innerHeight - box.height - margin))}px`;
    const choices = () => [...menu.querySelectorAll('button:not(:disabled)')]; choices().at(last ? -1 : 0)?.focus({ preventScroll: true });
    const outside = event => { if (!popup.contains(event.target) && !trigger.contains(event.target)) dismissActions(); };
    doc.addEventListener('pointerdown', outside, { ...options, capture: true });
    browser.addEventListener('resize', () => dismissActions(), options);
    target.querySelector('.gw-combat-list')?.addEventListener('wheel', () => dismissActions(), { ...options, passive: true });
    doc.addEventListener('keydown', event => {
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); dismissActions(true); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); const items = choices(), index = items.indexOf(doc.activeElement);
      items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus();
    }, { ...options, capture: true });
    doc.addEventListener('gravewright:directory-menu', event => { if (event.detail !== popup) dismissActions(); }, options);
    doc.dispatchEvent(new CustomEvent('gravewright:directory-menu', { detail: popup }));
  }

  // Windows
  function openWindow(key) {
    const modal = openModal(api, doc, () => t(key), signal, () => t('common.close')); currentModal = modal; modal.classList.add('gws-tracker-modal');
    modal.addEventListener('gravewright:sheet-flush', event => event.detail?.waitUntil?.(Promise.all([...pending])), { signal });
    modal.addEventListener('close', () => {
      if (currentModal === modal) currentModal = null;
      queueMicrotask(() => { const node = tools.get(key); if (node?.isConnected && !node.disabled) node.focus({ preventScroll: true }); });
    }, { once: true });
    const body = el(doc, 'div', 'gws-modal-body'); modal.append(body); return { modal, body };
  }
  function modalButton(key, action) {
    const node = el(doc, 'button', 'gws-button', () => t(key)); node.type = 'button'; node.disabled = busy; node.dataset.gwsTrackerModalButton = '';
    node.addEventListener('click', () => void run(action), { signal }); return node;
  }
  function choice(name, control) { const row = el(doc, 'div', 'gws-tracker-choice'); row.append(el(doc, 'span', '', name), control); return row; }
  /** A deck chosen here belongs to this scene; the others follow the deck of the table. */
  async function deckSettings() {
    const fresh = await controller.refresh(), { modal, body } = openWindow('tracker.configureDeck');
    for (const deck of fresh.decks) {
      const selected = fresh.tracker.deckConfigured && fresh.tracker.deckId === deck.id;
      const control = modalButton(selected ? 'settings.selected' : 'tracker.selectDeck', async () => { await controller.selectDeck(deck.id); modal.close(); });
      if (selected) { control.dataset.gwsTrackerUnavailable = 'true'; control.disabled = true; } body.append(choice(deck.name, control));
    }
    if (!fresh.decks.length) body.append(el(doc, 'p', 'gws-empty', () => t('tracker.noDecks')));
  }
  async function add() {
    const tokens = await api.tokens.list({ sceneId: context.sceneId }), { body } = openWindow('tracker.add');
    for (const token of tokens) {
      const added = () => { control.dataset.gwsCommitted = 'true'; control.disabled = true; bindTranslation(control, 'textContent', () => t('sheet.added')); };
      const control = modalButton('common.add', async () => { await controller.command('add', { tokenId: token.id }); added(); });
      if (view.state.combatants.some(entry => entry.token_id === token.id)) added();
      body.append(choice(token.name || token.token?.name || (() => t('actorType.npc')), control));
    }
    if (!tokens.length) body.append(el(doc, 'p', 'gws-empty', () => t('tracker.noTokens')));
  }

  // Changes made elsewhere
  const needsDeal = () => !view.paused && view.isGM && view.state.active && !view.dealt && !!view.deck
    && (!view.tracker.operation || view.resumable && view.tracker.operation.kind === 'deal');
  // The deck of the fight was chosen after this screen read the settings: read them again for its artwork.
  let settingsFor = '';
  function followDeck() {
    const { deckId } = view.tracker, settings = system.settings;
    if (!deckId || deckId === settingsFor || !settings?.refresh || settings.current.deck.instanceId === deckId) return;
    settingsFor = deckId; void settings.refresh().catch(() => {});
  }
  function accept(next) { view = next; checkedAt = Date.now(); render(); watchPending(); followDeck(); if (checkEvery !== wait()) schedule(); if (!failure && !busy && needsDeal()) void run(() => controller.dealRound(), 'deal'); }
  /** One read at a time. Without an event projection the whole encounter is read again. */
  function synchronize(full = false) {
    if (disposed || busy) { dirty = true; return reading; }
    if (reading) { dirty = true; return reading; }
    reading = (async () => {
      const known = !full && (received.state || received.cards) ? controller.project(received) : null; received = {};
      if (known) { view = known; render(); }
      const next = await (full ? controller.refresh() : controller.syncPublic());
      if (!disposed && !busy) accept(next);
    })().catch(() => { dirty = true; /* The next event or check reads again. */ }).finally(() => {
      reading = undefined; if (dirty && !busy && !disposed && (received.state || received.cards)) { dirty = false; void synchronize(); }
    });
    return reading;
  }
  function changed(name, payload) {
    if (disposed || context.tableId && payload?.tableId && payload.tableId !== context.tableId) return;
    const scene = payload?.state?.sceneId; if (name === 'state' && scene && scene !== context.sceneId) return;
    if (payload?.state) received[name] = payload.state;
    void synchronize(!payload?.state);
  }
  // Names, conditions and bars come from the encounter; a burst of changes needs one read.
  function reread() { clearTimeout(rereadTimer); rereadTimer = setTimeout(() => { if (view?.state.combatants.length) void synchronize(true); }, SETTLE); }
  const visible = () => !doc.hidden && root.isConnected && root.getClientRects().length > 0;
  const wait = () => view?.state?.active ? ACTIVE_CHECK : IDLE_CHECK;
  let checkEvery = 0;
  function schedule() {
    clearTimeout(checkTimer); if (disposed) return; checkEvery = wait();
    checkTimer = setTimeout(async () => { if (!busy && visible()) await synchronize(); schedule(); }, checkEvery);
  }
  // Another screen releases its command without an event. Look again only while
  // that command is shown as running, less often each time.
  function watchPending() {
    const running = view?.tracker.operation;
    if (!running || running.id !== pendingId) { clearTimeout(pendingTimer); pendingTimer = undefined; pendingWait = PENDING_CHECK; pendingId = running?.id; }
    if (!running || disposed || busy || pendingTimer || view.resumable) return;
    pendingTimer = setTimeout(() => { pendingTimer = undefined; pendingWait = Math.min(ACTIVE_CHECK, pendingWait * 2); void synchronize(); }, pendingWait);
  }
  function returned() { if (!doc.hidden && Date.now() - checkedAt > 5000) void synchronize(true); }

  accept(await controller.refresh());
  const releases = [api.events.on('combat.changed', payload => changed('state', payload)), api.events.on('cards.changed', payload => changed('cards', payload)),
    api.events.on('actors.changed', reread), api.events.on('tokens.changed', reread),
    system.settings?.subscribe(() => { if (!busy && !disposed) accept(controller.snapshot()); }),
    system.compatibility?.subscribe(() => { if (!disposed && !busy) render(); }),
    system.subscribeLanguage?.(() => { refreshTranslations(shell); if (currentModal?.isConnected) refreshTranslations(currentModal); dismissActions(); })];
  doc.addEventListener('visibilitychange', returned, { signal }); doc.defaultView?.addEventListener('focus', returned, { signal });
  shell.addEventListener('scroll', closeZoom, { capture: true, passive: true, signal });
  block.onDispose(() => { disposed = true; dismissActions(); closeZoom(); for (const timer of [rereadTimer, checkTimer, pendingTimer]) clearTimeout(timer); for (const release of releases) release?.(); shell.remove(); });
  return controller;
}
