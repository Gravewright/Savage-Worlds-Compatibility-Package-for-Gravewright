import { cloneData } from './model.js';
import { selectCard, mustRedraw, groupCombatants, cardFromScore, cardDisplay } from './initiative.js';
import { validateDeckChoice, nativeCardFacts } from './deck-config.js';
import { advanceClocks, combatClockPhases } from './clocks.js';

const uuid = () => globalThis.crypto?.randomUUID?.() ?? `tracker-${Date.now()}-${Math.random()}`;
export const identity = entry => entry.token_id ? { tokenId: entry.token_id } : { actorId: entry.actor_id };
export const sheetContext = entry => entry.token_id ? { tokenId: entry.token_id } : {};
const error = code => Object.assign(new Error(code), { code });
const isCurrent = entry => entry.current === true || entry.is_current === true;
/** Several independent tasks at a time. Every one settles before an error is reported. */
async function each(values, task, limit = 4) {
  const results = [], failures = [];
  for (let index = 0; index < values.length; index += limit) for (const outcome of await Promise.allSettled(values.slice(index, index + limit).map(task)))
    outcome.status === 'fulfilled' ? results.push(outcome.value) : failures.push(outcome.reason);
  if (failures.length) throw failures[0];
  return results;
}
const safePart = value => encodeURIComponent(String(value)).slice(0, 130);
export const bennyCount = value => Math.max(0, Math.trunc(Number(value) || 0));
export const npcBennyTarget = view => view.actorType === 'npc' || view.data?.profile?.kind === 'extra'
  || ['ally', 'enemy'].includes(view.data?.profile?.role);

/** Native APIs retain authorization and transaction boundaries; table storage never contains hidden card faces. */
export function createTrackerController({ api, storage, sceneId, settings, compatibility, t = key => key }) {
  const key = `initiative.scene.${safePart(sceneId)}`;
  const intentKey = `${key}.intent.pending`, acknowledgedIntents = new Set();
  // Sheets already read here, reused while the table reports the same revision.
  const known = new Map();
  let state, cards, publicRecord, owner, operation, privateRecord, intentRecord;
  const hasIntent = kind => /^(transition-|benny-|hold-|command-)/.test(kind);
  const undealt = () => state.active && (publicRecord?.value.round !== state.round || publicRecord?.value.encounterId !== state.encounterId);
  const completion = journal => publicRecord?.value.completedOperations?.find(receipt => receipt.id === journal.value.id
    && receipt.owner === journal.value.owner && receipt.kind === journal.value.kind);
  const paused = (record = publicRecord?.value) => state?.active === true && record?.paused === true
    && record.pausedEncounterId === state.encounterId;
  function deckSelection(record = publicRecord?.value ?? {}) {
    // Existing configured choices are explicit scene choices. An inherited
    // choice becomes fixed for the active encounter or its pending operation.
    if (record.deckConfigured === true && (record.deckSource !== 'table' || state?.active || record.operation))
      return { id: record.deckId, configured: true, source: record.deckSource ?? 'scene' };
    const inherited = settings?.current?.deck;
    if (inherited?.instanceId) return { id: inherited.instanceId, configured: true, source: 'table' };
    return { id: record.deckSource === 'table' ? '' : record.deckId, configured: false, source: '' };
  }
  function snapshot() {
    const stored = publicRecord?.value ?? {}, choice = deckSelection(stored), deck = choice.configured
      ? cards?.decks?.find(value => value.id === choice.id) ?? null : null;
    const tracker = { ...stored, deckId: choice.id ?? '', deckName: deck?.name ?? stored.deckName ?? '',
      deckConfigured: choice.configured, deckSource: choice.source };
    const cardFaces = {}, authorized = [];
    for (const native of [...(cards?.hand ?? []), ...(cards?.cards ?? [])]) {
      if (!deck || native.deck_instance_id !== deck.id || !native.frontUrl) continue;
      try { authorized.push(nativeCardFacts(native, { deckId: deck.id })); } catch { /* Native hidden faces have no values. */ }
    }
    if (state?.active && tracker.encounterId === state.encounterId) for (const entry of state.combatants) {
      const cardId = tracker.actionCards?.[entry.id];
      const face = authorized.find(value => value.id === cardId)
        ?? (cards?.isGM ? authorized.find(value => value.score === entry.initiative) : null);
      if (face) cardFaces[entry.id] = { id: face.id, name: face.name, frontUrl: face.frontUrl, backUrl: face.backUrl };
    }
    return { state: cloneData(state), isGM: cards?.isGM === true, paused: paused(), dealt: !undealt(),
      resumable: cards?.isGM === true && !!stored.operation && stored.operation.owner === owner, tracker: cloneData(tracker),
      deck: cloneData(deck), decks: cloneData(cards?.decks ?? []), cardFaces };
  }
  async function refresh() {
    [state, cards, publicRecord] = await Promise.all([api.combat.state({ sceneId }), api.cards.state({ sceneId }), storage.table.get(key)]);
    // Only its owner can finish an operation that was left open.
    if (cards?.isGM && publicRecord?.value.operation && !owner) owner = (await storage.user.get('initiative.owner'))?.value;
    return snapshot();
  }
  /** Take what an event already carries: the encounter or the cards this member can see. */
  function project(received) {
    if (!state || !cards) return null;
    const older = received.state && received.state.version < state.version;
    if (received.state?.combatants && !older) state = received.state;
    if (Array.isArray(received.cards?.decks)) cards = received.cards;
    return snapshot();
  }
  async function syncPublic() {
    publicRecord = await storage.table.get(key);
    return snapshot();
  }
  function requireRunning() {
    if (paused()) throw error('combat-paused');
  }
  function requireDeck() {
    const selection = deckSelection();
    if (!selection.configured) throw error('deck-required');
    const choice = validateDeckChoice(cards, selection.id);
    const deck = cards.decks.find(value => value.id === choice.id);
    const available = Number(deck.draw_count || 0) + Number(deck.discard_count || 0)
      + [...(cards.hand ?? []), ...(cards.cards ?? [])].filter(value => value.deck_instance_id === choice.id).length;
    if (available < 1) throw error('deck-empty');
    return deck;
  }
  async function pinDeck() {
    const deck = requireDeck();
    if (publicRecord?.value.deckConfigured === true && publicRecord.value.deckId === deck.id) return deck;
    await writePublic(value => {
      const current = deckSelection(value);
      if (current.id !== deck.id || !current.configured) throw error('conflict');
      if (value.operation && value.deckId !== deck.id) throw error('operation-busy');
      const changed = value.deckId !== deck.id || value.deckConfigured !== true;
      value.deckId = deck.id; value.deckName = deck.name; value.deckConfigured = true; value.deckSource = current.source;
      if (changed) { value.needsShuffle = true; value.actionCards = {}; }
    });
    return deck;
  }
  async function selectDeck(deckId) {
    await refresh();
    const choice = validateDeckChoice(cards, deckId);
    if (state.active) throw error('deck-locked');
    await writePublic(value => {
      if (value.operation) throw error('operation-busy');
      value.deckConfigured = true; value.deckId = choice.id; value.deckName = choice.name; value.deckSource = 'scene';
      value.needsShuffle = true; value.actionCards = {};
    });
    return snapshot();
  }
  async function setPaused(value) {
    await refresh();
    if (!cards.isGM) throw error('permission_denied');
    if (!state.active) throw error('combat-not-started');
    await writePublic(record => {
      if (record.operation) throw error('operation-busy');
      record.paused = value;
      record.pausedEncounterId = value ? state.encounterId : '';
    });
    return snapshot();
  }
  async function writePublic(update) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = attempt || !publicRecord ? await storage.table.get(key) : publicRecord;
      const value = cloneData(current?.value ?? { schemaVersion: 1, deckId: '', encounterId: '', round: 0, needsShuffle: false, phase: 'ready', gmBennies: 0 });
      if (operation && value.operation && value.operation.id !== operation.id) throw error('operation-busy');
      update(value);
      try { publicRecord = await storage.table.set(key, value, { expectedRevision: current?.revision ?? null }); return value; }
      catch (failure) { if (failure.code !== 'conflict' || attempt === 3) throw failure; }
    }
  }
  async function ownerId() {
    if (owner) return owner;
    let value = await storage.user.get('initiative.owner');
    if (!value) {
      try { value = await storage.user.set('initiative.owner', uuid(), { expectedRevision: null }); }
      catch (failure) { if (failure.code !== 'conflict') throw failure; value = await storage.user.get('initiative.owner'); }
    }
    return owner = value.value;
  }
  /** Forget a confirmed action. Its public receipt prevents a duplicate even when this cleanup fails. */
  async function acknowledgeIntent(journal) {
    if (!completion(journal)) throw error('operation-busy');
    acknowledgedIntents.add(journal.value.id);
    const saved = intentRecord?.value.id === journal.value.id ? intentRecord : journal;
    try { await storage.user.delete(intentKey, { expectedRevision: saved.revision }); intentRecord = null; }
    catch {
      try {
        const current = await storage.user.get(intentKey);
        intentRecord = current?.value.id === journal.value.id && !current.value.confirmed
          ? await storage.user.set(intentKey, { ...current.value, confirmed: true }, { expectedRevision: current.revision }) : current;
      } catch { intentRecord = undefined; }
    }
    return snapshot();
  }
  const settled = journal => !journal || journal.value.confirmed || acknowledgedIntents.has(journal.value.id);
  /** A reserved action that never reached the table leaves nothing to finish. */
  const abandoned = journal => journal.value.stage === 'prepared' && publicRecord?.value.operation?.id !== journal.value.id && !completion(journal);
  async function recoverIntent(kind) {
    if (!cards?.isGM) return null;
    const journal = intentRecord = await storage.user.get(intentKey);
    if (settled(journal)) return null;
    if (completion(journal)?.cancelled) {
      if (journal.value.kind === kind) return journal;
      await acknowledgeIntent(journal); return null;
    }
    if (journal.value.kind !== kind) {
      // The public receipt proves the earlier transition ended; only its private note was left behind.
      if (completion(journal) && /^transition-/.test(journal.value.kind)) { await acknowledgeIntent(journal); return null; }
      if (abandoned(journal)) return null; throw error('operation-busy');
    }
    if (completion(journal)) return journal;
    if (journal.value.stage === 'running' && publicRecord?.value.operation?.id !== journal.value.id) throw error('operation-busy');
    return null;
  }
  async function reserveIntent(kind, round, owner, pending, details) {
    const current = intentRecord;
    if (!settled(current) && !(current.value.kind !== kind || !pending && current.value.encounterId !== state.encounterId ? abandoned(current) : false)) {
      if (current.value.kind !== kind || current.value.owner !== owner) throw error('operation-busy');
      if (current.value.stage === 'running' && pending?.id !== current.value.id) throw error('operation-busy');
      if (!pending && current.value.encounterId !== state.encounterId) throw error('operation-busy');
      return current;
    }
    const value = {id: pending?.id || uuid(), owner, kind, round, encounterId: state.encounterId,
      details: cloneData(details), stage: pending ? 'running' : 'prepared', confirmed: false};
    return intentRecord = await storage.user.set(intentKey, value, {expectedRevision: current?.revision ?? null});
  }
  function recordCompletion(value, completed, cancelled = false) {
    const previous = Array.isArray(value.completedOperations) ? value.completedOperations : [];
    value.completedOperations = [...previous.filter(receipt => receipt.id !== completed.id),
      {id: completed.id, owner: completed.owner, kind: completed.kind, round: completed.round, ...(cancelled ? {cancelled: true} : {})}].slice(-32);
  }
  const operationKey = id => `${key}.operation.${id}`;
  /** Reserve one recoverable operation. `ready` means the caller has just read the table and its intent. */
  async function begin(kind, round, requestedId, details = {}, ready = false) {
    if (!ready) await refresh();
    if (!cards.isGM) throw error('permission_denied');
    const progressesCombat = !kind.startsWith('gm-benny-');
    if (progressesCombat) {requireRunning(); await compatibility?.assertReady();}
    const owner = await ownerId();
    const pending = publicRecord?.value?.operation;
    if (pending && (pending.owner !== owner || pending.kind !== kind || requestedId && pending.id !== requestedId)) throw error('operation-busy');
    if (hasIntent(kind)) {
      if (!ready) {
        const recovered = await recoverIntent(kind);
        if (recovered) return {completed: true, journal: recovered};
      }
      requestedId = (await reserveIntent(kind, round, owner, pending, details)).value.id;
      if (pending && pending.id !== requestedId) throw error('operation-busy');
    }
    if (pending) operation = pending;
    else {
      operation = { id: requestedId || uuid(), owner, kind, round };
      const reserved = operation;
      try {
        await writePublic(value => {
          if (value.operation && value.operation.id !== reserved.id) throw error('operation-busy');
          if (progressesCombat && paused(value)) throw error('combat-paused');
          value.operation = reserved;
        });
      } catch (failure) { operation = null; throw failure; }
    }
    const [saved] = await Promise.all([pending ? storage.user.get(operationKey(operation.id)) : null,
      hasIntent(kind) && intentRecord.value.stage !== 'running'
        ? storage.user.set(intentKey, {...intentRecord.value, stage: 'running'}, {expectedRevision: intentRecord.revision}).then(record => { intentRecord = record; }) : null]);
    privateRecord = saved ? await withSteps(saved)
      : { revision: null, value: { groups: null, selected: {}, steps: {}, jokersWild: settings?.current?.rules?.jokersWild !== false } };
    return {completed: false, journal: hasIntent(kind) ? intentRecord : null};
  }
  /** Version 0.1 kept each step in its own record. An operation it left open still finishes here. */
  async function withSteps(record) {
    const steps = { ...record.value.steps }, prefix = `${key}.step.${operation.id}.`;
    for (const stepKey of record.value.stepKeys ?? []) {
      const step = await storage.user.get(stepKey);
      if (step && stepKey.startsWith(prefix)) steps[decodeURIComponent(stepKey.slice(prefix.length))] ??= step.value;
    }
    return { ...record, value: { ...record.value, steps } };
  }
  async function savePrivate(changes) {
    privateRecord = await storage.user.set(operationKey(operation.id), { ...privateRecord.value, ...changes }, { expectedRevision: privateRecord.revision });
  }
  /** One native command whose identity is stored before it is sent, so a lost answer replays the same command.
   * Its result reaches storage with the next checkpoint: replaying it before then returns the same result. */
  async function nativeStep(name, domain, method, build) {
    for (let attempt = 0; attempt < 4; attempt++) {
      let step = privateRecord.value.steps[name];
      if (step?.done) return cloneData(step.result);
      if (!step) {
        const { payload, changes } = await build(attempt > 0);
        step = { requestId: uuid(), payload, done: false };
        await savePrivate({ ...changes, steps: { ...privateRecord.value.steps, [name]: step } });
      }
      try {
        const result = await api[domain][method](step.payload, { requestId: step.requestId });
        privateRecord.value.steps[name] = { ...step, done: true, result: domain === 'cards' ? cloneData(result) : null };
        return result;
      } catch (failure) {
        if (failure.code !== 'conflict' || attempt === 3) throw failure;
        // A rejected version did not mutate. Rebase with a NEW command identity.
        delete privateRecord.value.steps[name];
      }
    }
  }
  /** Save one sheet once per operation: the mark inside the sheet proves an earlier save. */
  async function actorStep(name, entry, change, view) {
    const mark = privateRecord.value.steps[name]?.requestId ?? `${operation.id}:${name}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = attempt || !view ? await api.actors.sheet(entry.actor_id, sheetContext(entry)) : view;
      if (current.data?.combat?.trackerOperations?.includes(mark)) return current;
      if (!current.canEdit) throw error('permission_denied');
      let data = cloneData(current.data); const changed = change(data); if (changed && typeof changed === 'object') data = changed; data.combat ??= {};
      data.combat.trackerOperations = [...(Array.isArray(data.combat.trackerOperations) ? data.combat.trackerOperations : []), mark].slice(-16);
      try {
        return await api.actors.saveSheet({ actorId: entry.actor_id, tokenId: entry.token_id ?? null, name: current.name, version: current.version, sheetVersion: current.sheetVersion, data }, { requestId: uuid() });
      } catch (failure) { if (failure.code !== 'conflict' || attempt === 3) throw failure; }
    }
  }
  async function sameEncounter() {
    const encounterId = state.encounterId; state = await api.combat.state({ sceneId });
    if (state.encounterId !== encounterId) throw error('conflict');
  }
  /** Commands that name their final value: repeating one changes nothing, so they need no journal. */
  async function setCombat(method, payload = {}) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const result = await api.combat[method]({ ...payload, sceneId, version: state.version }, { requestId: uuid() });
        if (Array.isArray(result?.combatants) && Number.isInteger(result.version)) state = result; else await sameEncounter();
        return;
      } catch (failure) { if (failure.code !== 'conflict' || attempt === 3) throw failure; await sameEncounter(); }
    }
  }
  const combatant = entry => state.combatants.find(value => value.id === entry.id);
  async function setInitiative(targets) {
    for (const { entry, value } of targets) if (combatant(entry)?.initiative !== value) await setCombat('setInitiative', { ...identity(entry), value });
  }
  async function setTurn(entry) { if (!isCurrent(combatant(entry) ?? entry)) await setCombat('setTurn', identity(entry)); }
  /** The sheet behind each combatant. Linked tokens share the actor's; unchanged sheets are not read again. */
  async function readViews(entries) {
    const [actors, tokens] = await Promise.all([api.actors.list(),
      entries.some(entry => entry.token_id) && api.tokens?.state ? api.tokens.state({ mapId: sceneId }) : null]);
    const actorById = new Map(actors.map(actor => [actor.id, actor])), tokenById = new Map((tokens?.tokens ?? []).map(token => [token.id, token]));
    const documents = new Map(), documentFor = new Map();
    for (const entry of entries) {
      const token = tokenById.get(entry.token_id), linked = !entry.token_id || token?.linkMode === 'linked';
      const documentKey = linked ? `actor:${entry.actor_id}` : `token:${entry.token_id}`, actor = actorById.get(entry.actor_id);
      const own = linked ? actor?.sheetVersion : token?.version;
      documentFor.set(entry.id, documentKey);
      documents.set(documentKey, { entry: { actor_id: entry.actor_id, token_id: linked ? null : entry.token_id },
        revision: Number.isInteger(actor?.version) && Number.isInteger(own) ? `${actor.version}:${own}` : null });
    }
    const views = new Map(await each([...documents], async ([documentKey, { entry, revision }]) => {
      const saved = known.get(documentKey);
      if (revision && saved?.revision === revision) return [documentKey, saved.view];
      const view = await api.actors.sheet(entry.actor_id, sheetContext(entry));
      if (revision && view.version === Number(revision.split(':')[0])) known.set(documentKey, { revision, view }); else known.delete(documentKey);
      return [documentKey, view];
    }));
    return new Map(entries.map(entry => [entry.id, views.get(documentFor.get(entry.id))]));
  }
  const clockDocument = (entry, view) => view.tokenId ? ['token', view.tokenId] : ['actor', entry.actor_id];
  async function clockPlan(combat, phases) {
    const documents = new Map(), sources = new Map(), entries = combat.combatants.slice(0, 64), views = await readViews(entries);
    for (const entry of entries) {
      const view = views.get(entry.id), independent = !!view.tokenId, documentKey = clockDocument(entry, view);
      sources.set(entry.id, {actorId: entry.actor_id, tokenId: entry.token_id ?? '', independent});
      documents.set(JSON.stringify(documentKey), {documentKey,
        entry: {actor_id: entry.actor_id, token_id: independent ? view.tokenId : null}});
    }
    return {documents: [...documents.values()], events: phases.map(phase => {
      const source = sources.get(phase.entry.id);
      if (!source) throw error('not_found');
      return {...source, phase: phase.phase, roundBoundary: phase.roundBoundary};
    })};
  }
  async function applyClockPlan(name, plan) {
    const views = await readViews(plan.documents.map((document, index) => ({ ...document.entry, id: index })));
    await each([...plan.documents.entries()], async ([index, document]) => {
      const advance = data => {
        let value = data, changed = false;
        const clockKeys = new Set();
        for (const event of plan.events) {
          const isCurrent = document.documentKey[0] === 'token'
            ? document.entry.token_id === event.tokenId
            : !event.independent && document.entry.actor_id === event.actorId;
          const result = advanceClocks(value, {...event, isCurrent, documentKey: document.documentKey, clockKeys});
          value = result.sheet; changed ||= result.changed;
        }
        return {sheet: value, changed};
      };
      const view = views.get(index);
      if (advance(view.data).changed) await actorStep(`clocks-${name}-${index}`, document.entry, data => advance(data).sheet, view);
    });
  }
  /** Start, next and previous. The plan of durations is stored together with the command. */
  async function transitionStep(name, method) {
    const clocked = ['nextTurn', 'nextRound'].includes(method);
    await nativeStep(name, 'combat', method, async again => {
      if (again) state = await api.combat.state({ sceneId });
      const payload = { sceneId, version: state.version };
      return clocked ? { payload, changes: { clockPlans: { ...privateRecord.value.clockPlans, [name]: await clockPlan(state, combatClockPhases(state, method)) } } } : { payload };
    });
    if (!clocked) return;
    const plan = privateRecord.value.clockPlans?.[name];
    if (!plan) throw error('clock-plan-missing');
    await applyClockPlan(name, plan);
  }
  async function resetDeck(deckId) {
    await nativeStep('deck-reset', 'cards', 'reset', async () => {
      const deck = (await api.cards.state({ sceneId })).decks.find(value => value.id === deckId);
      if (!deck) throw error('deck-not-found'); return { payload: { deck_instance_id: deckId, version: deck.version } };
    });
    cards = await api.cards.state({ sceneId });
  }
  async function finish(update) {
    const old = operation, revision = privateRecord.revision;
    await writePublic(value => { update(value); if (hasIntent(old.kind)) recordCompletion(value, old); value.operation = null; });
    operation = null; privateRecord = null;
    // Once the public checkpoint commits, the private journal can be removed safely.
    const [confirmed] = await Promise.all([refresh(),
      revision === null ? null : storage.user.delete(operationKey(old.id), { expectedRevision: revision }).catch(() => { /* Nonessential cleanup. */ })]);
    return confirmed;
  }
  const gmJournalKey = `${key}.gm-benny.pending`;
  const grantTarget = entry => `${entry.actor_id}:${entry.token_id ?? ''}`;
  async function clearGMJournal(journal) {
    try {
      const current = await storage.user.get(gmJournalKey);
      if (current?.value.id === journal.value.id) await storage.user.delete(gmJournalKey, { expectedRevision: current.revision });
    } catch { /* A completed public receipt makes journal cleanup safe to retry. */ }
  }
  async function beginGMBenny(kind, payload, validate) {
    await refresh(); if (!cards.isGM) throw error('permission_denied');
    let journal = await storage.user.get(gmJournalKey);
    if (journal) {
      if (journal.value.kind !== kind || JSON.stringify(journal.value.payload) !== JSON.stringify(payload)) throw error('operation-busy');
      if (publicRecord?.value.gmBennyReceipts?.some(receipt => receipt.id === journal.value.id && receipt.stage === 'done')) {
        await clearGMJournal(journal); operation = null; privateRecord = null;
        return { journal, completed: true };
      }
    } else {
      if (publicRecord?.value.operation) throw error('operation-busy');
      await validate();
      const value = { id: uuid(), kind, payload: cloneData(payload), owner: await ownerId() };
      journal = await storage.user.set(gmJournalKey, value, { expectedRevision: null });
    }
    await begin(kind, state.round, journal.value.id);
    return { journal, completed: false };
  }
  function gmReceipt(value, journal, stage) {
    const prior = Array.isArray(value.gmBennyReceipts) ? value.gmBennyReceipts : [];
    value.gmBennyReceipts = [...prior.filter(receipt => receipt.id !== journal.value.id),
      { id: journal.value.id, kind: journal.value.kind, ...journal.value.payload, stage }].slice(-32);
  }
  async function adjustGMBennies(delta) {
    if (!Number.isSafeInteger(delta) || !delta) throw error('invalid-benny-count');
    const { journal, completed } = await beginGMBenny('gm-benny-adjust', { delta }, () => {
      const amount = bennyCount(publicRecord?.value.gmBennies) + delta;
      if (amount < 0) throw error('insufficient-gm-bennies');
      if (!Number.isSafeInteger(amount)) throw error('invalid-benny-count');
    });
    if (completed) return refresh();
    const result = await finish(value => {
      if (!value.gmBennyReceipts?.some(receipt => receipt.id === journal.value.id && receipt.stage === 'done')) {
        const amount = bennyCount(value.gmBennies) + delta;
        if (amount < 0) throw error('insufficient-gm-bennies');
        if (!Number.isSafeInteger(amount)) throw error('invalid-benny-count');
        value.gmBennies = amount; gmReceipt(value, journal, 'done');
      }
    });
    await clearGMJournal(journal); return result;
  }
  async function spendGMBenny(entry) {
    const payload = { target: grantTarget(entry), actorId: entry.actor_id, tokenId: entry.token_id ?? null };
    const { journal, completed } = await beginGMBenny('gm-benny-grant', payload, async () => {
      if (bennyCount(publicRecord?.value.gmBennies) < 1) throw error('insufficient-gm-bennies');
      const current = await api.actors.sheet(entry.actor_id, sheetContext(entry));
      if (!current.canEdit) throw error('permission_denied');
      if (!npcBennyTarget(current)) throw error('not-npc');
      if (bennyCount(current.data?.resources?.bennies) > 0) throw error('benny-already-available');
    });
    if (completed) return refresh();
    // The debit and its durable marker commit together before the native credit.
    await writePublic(value => {
      if (value.gmBennyReceipts?.some(receipt => receipt.id === journal.value.id)) return;
      if (bennyCount(value.gmBennies) < 1) throw error('insufficient-gm-bennies');
      value.gmBennies = bennyCount(value.gmBennies) - 1; gmReceipt(value, journal, 'funded');
    });
    await actorStep('gm-benny-credit', entry, data => {
      data.resources ??= {}; data.resources.bennies = bennyCount(data.resources.bennies) + 1;
    });
    const result = await finish(value => { gmReceipt(value, journal, 'done'); });
    await clearGMJournal(journal); return result;
  }
  async function draw(name, deckId, count = 1) {
    const result = await nativeStep(name, 'cards', 'draw', () => ({ payload: { deck_instance_id: deckId, count, destination: 'hand', face_state: 'face_up' } }));
    if (!Array.isArray(result?.cards) || result.cards.length !== count) throw error('invalid-card-response');
    try { return result.cards.map(card => nativeCardFacts(card, { deckId, requireFace: true })); }
    catch { throw error('invalid-action-card'); }
  }
  /** The first card of every slot comes in one draw. Only a card the sheet refuses is drawn again. */
  async function drawGroups(groups, deckId, limit) {
    const slots = groups.flatMap((group, index) => group.config.holding ? [] : Array.from({ length: group.config.draw }, () => index));
    const dealt = [], candidates = groups.map(() => []);
    for (let start = 0; start < slots.length; start += 50) dealt.push(...await draw(`draw-${start}`, deckId, Math.min(50, slots.length - start)));
    for (const [slot, index] of slots.entries()) {
      const { config } = groups[index]; let card = dealt[slot];
      for (let retry = 1; retry < limit && mustRedraw(card, config); retry++) [card] = await draw(`draw-${slot}-${retry}`, deckId);
      if (mustRedraw(card, config)) throw error('invalid-action-card');
      candidates[index].push(card);
    }
    return groups.map((group, index) => group.config.holding ? { holding: true, score: 0 } : selectCard(candidates[index], group.config.keep));
  }
  async function dealRound(ready = false) {
    if (ready !== true) await refresh();
    requireRunning();
    if (!state.active || !state.combatants.length) return snapshot();
    await pinDeck();
    if (!publicRecord?.value.operation && !undealt()) return snapshot();
    await begin('deal', state.round, undefined, {}, true);
    const deckId = requireDeck().id;
    if (publicRecord.value.needsShuffle) await resetDeck(deckId);
    if (!privateRecord.value.groups) {
      const views = await readViews(state.combatants);
      const groups = groupCombatants(state.combatants, new Map([...views].map(([id, view]) => [id, view.data])));
      // Stored together with the first draw.
      Object.assign(privateRecord.value, { groups, encounterId: state.encounterId,
        role: Object.fromEntries(state.combatants.map(entry => [entry.id, views.get(entry.id).data?.profile?.role ?? ''])),
        redrawLimit: Math.max(1, Math.trunc(Number(cards.decks.find(value => value.id === deckId)?.draw_count) || 0)) });
    }
    const { groups, role, redrawLimit, jokersWild } = privateRecord.value;
    if (Object.keys(privateRecord.value.selected).length !== groups.length)
      await savePrivate({ selected: { ...await drawGroups(groups, deckId, redrawLimit) } });
    const selected = groups.map((_, index) => privateRecord.value.selected[index]);
    await setInitiative(groups.flatMap((group, index) => group.combatants.map(entry => ({ entry, value: selected[index].score }))));
    const jokers = test => jokersWild === false ? 0 : groups.filter((group, index) => selected[index].joker && test(role[group.combatants[0]?.id])).length;
    const playerJokers = jokers(value => value === 'player' || value === 'ally'), enemyJokers = jokers(value => value === 'enemy');
    const views = await readViews(groups.flatMap(group => group.combatants)), jokerByDocument = new Map();
    for (const [index, group] of groups.entries()) for (const entry of group.combatants) {
      const view = views.get(entry.id), documentKey = JSON.stringify(clockDocument(entry, view));
      jokerByDocument.set(documentKey, { view, entry: view.tokenId ? entry : { ...entry, token_id: null },
        joker: !!selected[index].joker || jokerByDocument.get(documentKey)?.joker === true });
    }
    await each([...[...jokerByDocument.values()].entries()], ([number, { view, entry, joker }]) =>
      (view.data?.combat?.joker === true) === joker && view.data?.combat?.cardInitiative === true ? null
        : actorStep(`joker-${number}`, entry, data => { data.combat ??= {}; data.combat.joker = joker; data.combat.cardInitiative = true; }, view));
    // Beneficiaries are explicit user role settings; actor type alone is never authorization.
    if (playerJokers || enemyJokers) await award('award', view => {
      const kind = view.data?.profile?.role; return kind === 'player' ? playerJokers : kind === 'enemy' && view.data?.profile?.kind === 'wild-card' ? enemyJokers : 0;
    });
    const first = state.combatants.find(entry => entry.initiative > 0 && !entry.defeated);
    if (first) await setTurn(first);
    return finish(value => {
      value.encounterId = privateRecord.value.encounterId; value.round = operation.round;
      value.actionCards = {};
      for (const [index, group] of groups.entries()) for (const entry of group.combatants)
        if (!entry.hidden && selected[index].id) value.actionCards[entry.id] = selected[index].id;
      value.needsShuffle = selected.some(card => card.joker); value.phase = 'ready'; value.paused = false; value.pausedEncounterId = '';
      value.gmBennies = bennyCount(value.gmBennies) + enemyJokers;
    });
  }
  async function award(name, amountOf) {
    const entries = (await api.actors.list()).map(actor => ({ id: actor.id, actor_id: actor.id, token_id: null })), views = await readViews(entries);
    await each([...entries.entries()], ([index, entry]) => {
      const view = views.get(entry.id), amount = amountOf(view);
      return amount ? actorStep(`${name}-${index}`, entry, data => { data.resources ??= {}; data.resources.bennies = bennyCount(data.resources.bennies) + amount; }, view) : null;
    });
  }
  async function transition(method, ready = false) {
    if (!ready) await refresh();
    requireRunning();
    if (!cards.isGM) throw error('permission_denied');
    const kind = `transition-${method}`, recovered = await recoverIntent(kind);
    if (recovered) {
      if (!completion(recovered)?.cancelled && undealt()) await dealRound(true);
      return acknowledgeIntent(recovered);
    }
    if (method === 'start') await pinDeck();
    if (publicRecord?.value.operation?.kind === 'deal') return dealRound(true);
    if (publicRecord?.value.operation?.kind === 'round-start') return beginRound();
    if (!publicRecord?.value.operation && undealt() && method !== 'start') return dealRound(true);
    const { journal } = await begin(kind, state.round, undefined, {}, true);
    await transitionStep('transition', method);
    await finish(() => {});
    if (undealt()) await dealRound(true);
    return acknowledgeIntent(journal);
  }
  async function start() {
    await refresh();
    const journal = intentRecord = await storage.user.get(intentKey);
    if (!settled(journal) && !completion(journal)?.cancelled && !abandoned(journal)) return transition('start', true);
    if (!settled(journal) && completion(journal)?.cancelled) await acknowledgeIntent(journal);
    if (paused()) return setPaused(false);
    await pinDeck();
    if (state.active && publicRecord?.value.operation?.kind !== 'transition-start') return dealRound(true);
    return transition('start', true);
  }
  async function beginRound() {
    await refresh(); if (!cards.isGM) throw error('permission_denied');
    requireRunning();
    if (publicRecord?.value.phase === 'playing' && !publicRecord.value.operation) return snapshot();
    await begin('round-start', state.round, undefined, {}, true);
    const first = state.combatants.find(entry => entry.initiative > 0 && !entry.defeated);
    if (first) {
      if (!privateRecord.value.roundStartPlan)
        await savePrivate({ roundStartPlan: await clockPlan(state, [{entry: first, phase: 'start', roundBoundary: false}]) });
      await setTurn(first);
      await applyClockPlan('round-start', privateRecord.value.roundStartPlan);
    }
    return finish(value => { value.phase = 'playing'; });
  }
  async function bennyCard(entry) {
    await refresh();
    const kind = `benny-${entry.actor_id}-${entry.token_id ?? ''}-${entry.id}`, recovered = await recoverIntent(kind);
    if (recovered) return acknowledgeIntent(recovered);
    if (!state.active) throw error('combat-not-started');
    requireRunning(); if (publicRecord?.value.phase !== 'ready') throw error('round-already-started');
    const sheet = await api.actors.sheet(entry.actor_id, sheetContext(entry));
    if (!publicRecord?.value.operation && bennyCount(sheet.data?.resources?.bennies) < 1) throw error('insufficient-bennies');
    const { journal } = await begin(kind, state.round, undefined, {initiative: entry.initiative}, true);
    const deckId = publicRecord.value.deckId;
    await actorStep('benny-pay', entry, data => { if (bennyCount(data.resources?.bennies) < 1) throw error('insufficient-bennies'); data.resources.bennies = bennyCount(data.resources.bennies) - 1; });
    const [drawn] = await draw('benny-draw', deckId), existing = cardFromScore(journal.value.details.initiative);
    if (!privateRecord.value.bennyChoice) {
      const groupId = sheet.data?.profile?.initiative?.groupId, members = [entry];
      if (groupId) {
        const others = state.combatants.filter(candidate => candidate.id !== entry.id), views = await readViews(others);
        members.push(...others.filter(candidate => views.get(candidate.id).data?.profile?.initiative?.groupId === groupId));
      }
      await savePrivate({ bennyChoice: selectCard(existing ? [existing, drawn] : [drawn]), bennyMembers: members });
    }
    const { bennyChoice: chosen, bennyMembers: targets, jokersWild } = privateRecord.value, role = sheet.data?.profile?.role;
    await setInitiative(targets.map(target => ({ entry: target, value: chosen.score })));
    if (chosen.joker) for (const [index, target] of targets.entries()) await actorStep(`benny-joker-${index}`, target, data => { data.combat ??= {}; data.combat.joker = true; });
    // The fresh Joker must still award Bennies.
    if (drawn.joker && jokersWild !== false) await award('benny-award', view => {
      const kind = view.data?.profile?.role;
      return Number(role !== 'enemy' && kind === 'player' || role === 'enemy' && kind === 'enemy' && view.data?.profile?.kind === 'wild-card');
    });
    await finish(value => {
      value.actionCards ??= {};
      if (chosen.id) for (const member of targets) if (!member.hidden) value.actionCards[member.id] = chosen.id;
      if (drawn.joker) value.needsShuffle = true;
      if (drawn.joker && jokersWild !== false && role === 'enemy') value.gmBennies = bennyCount(value.gmBennies) + 1;
    });
    return acknowledgeIntent(journal);
  }
  async function hold(entry, holding) {
    await refresh();
    const kind = `hold-${entry.id}-${holding}`, recovered = await recoverIntent(kind);
    if (recovered) {
      if (!completion(recovered)?.cancelled && undealt()) await dealRound(true);
      return acknowledgeIntent(recovered);
    }
    if (!state.active) throw error('combat-not-started');
    requireRunning();
    const view = await api.actors.sheet(entry.actor_id, sheetContext(entry));
    if (holding && (view.data.status?.shaken || view.data.status?.stunned || view.data.status?.incapacitated)) throw error('cannot-hold');
    // Reserve the operation before changing the sheet or turn; another GM's
    // pause cannot interleave with a partially completed Hold/Release action.
    const { journal } = await begin(kind, state.round, undefined, {current: isCurrent(entry)}, true);
    await actorStep('holding-state', entry, data => { data.status ??= {}; data.status.holding = holding; });
    if (holding && journal.value.details.current) await transitionStep('holding-next', 'nextTurn');
    else if (!holding) await setTurn(entry);
    await finish(() => {});
    if (undealt()) await dealRound(true);
    return acknowledgeIntent(journal);
  }
  /** One native change of the encounter that names its final value. */
  async function command(method, payload) {
    await refresh();
    requireRunning();
    if (!cards.isGM) throw error('permission_denied');
    if (publicRecord?.value.operation) throw error('operation-busy');
    await setCombat(method, payload);
    return snapshot();
  }
  /** Finish the operation this GM left open, such as after closing the page halfway. */
  async function finishPending() {
    await refresh();
    const pending = publicRecord?.value.operation;
    if (!pending) return snapshot();
    if (pending.owner !== await ownerId()) throw error('operation-busy');
    const { kind } = pending;
    if (kind === 'deal') return dealRound(true);
    if (kind === 'round-start') return beginRound();
    if (kind.startsWith('transition-')) return transition(kind.slice('transition-'.length), true);
    for (const entry of state.combatants) {
      if (kind === `hold-${entry.id}-true` || kind === `hold-${entry.id}-false`) return hold(entry, kind.endsWith('-true'));
      if (kind === `benny-${entry.actor_id}-${entry.token_id ?? ''}-${entry.id}`) return bennyCard(entry);
    }
    const saved = await storage.user.get(gmJournalKey);
    if (kind === 'gm-benny-adjust' && saved) return adjustGMBennies(saved.value.payload.delta);
    if (kind === 'gm-benny-grant' && saved) return spendGMBenny({ actor_id: saved.value.payload.actorId, token_id: saved.value.payload.tokenId });
    throw error('operation-busy');
  }
  async function stop() {
    await refresh(); if (!cards.isGM) throw error('permission_denied');
    if (publicRecord?.value.operation?.kind?.startsWith('gm-benny-')) throw error('operation-busy');
    const cancelled = publicRecord?.value.operation, journal = intentRecord = await storage.user.get(intentKey);
    const entries = state.combatants, views = await readViews(entries);
    await api.combat.stop({ sceneId });
    // A cancelled setup needs a fresh complete deck; its partial scores remain editable native state.
    operation = null;
    await writePublic(value => {
      if (cancelled && hasIntent(cancelled.kind)) recordCompletion(value, cancelled, true);
      if (!settled(journal)) recordCompletion(value, journal.value, true);
      value.operation = null; value.round = 0; value.encounterId = ''; value.actionCards = {}; value.needsShuffle = true; value.phase = 'ready'; value.paused = false; value.pausedEncounterId = '';
      if (value.deckSource === 'table') { value.deckConfigured = false; value.deckId = ''; value.deckName = ''; }
    });
    const jokers = new Map(entries.filter(entry => views.get(entry.id).data?.combat?.joker).map(entry => [JSON.stringify(clockDocument(entry, views.get(entry.id))), entry]));
    await each([...jokers.values()], async entry => {
      const view = views.get(entry.id), data = cloneData(view.data); data.combat.joker = false;
      await api.actors.saveSheet({ actorId: entry.actor_id, tokenId: view.tokenId ?? null, name: view.name, version: view.version, sheetVersion: view.sheetVersion, data });
    });
    if (!settled(journal)) await acknowledgeIntent(journal);
    return refresh();
  }
  return { refresh, syncPublic, project, readViews, finishPending, snapshot, selectDeck, dealRound, beginRound, bennyCard, adjustGMBennies, spendGMBenny, hold, command, transition,
    start, stop, pause: () => setPaused(true), resume: () => setPaused(false), next: () => transition('nextTurn'), previous: () => transition('previousTurn'),
    nextRound: () => transition('nextRound'), previousRound: () => transition('previousRound') };
}
