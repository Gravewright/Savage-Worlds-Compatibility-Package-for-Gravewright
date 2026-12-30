/** The host's own windows and styles, and the sheet a system draws, for tests in a browser. */
import {Lifetime} from '/static/gravewright_modules/lifetime.js';
import {createScreen} from '/static/gravewright_modules/screen.js';
import {createStyles} from '/static/gravewright_modules/styles.js';

/** `api.screen`, `api.signal` and the loaded styles of one running module; `stop` ends it. */
export async function hostWindows(paths = ['styles.css', 'sheet.css']) {
  const failures = [], report = error => failures.push(error), life = new Lifetime(report);
  const assets = {url: path => '/' + path, text: async path => (await fetch('/' + path)).text()};
  const styles = createStyles({life, assets, report}), loaded = paths.map(path => styles.api.load(path));
  await Promise.all(loaded.map(style => style.ready));
  const screen = createScreen({module: {id: 'gravewright.savage-worlds', life, styles}, role: 'gm', t: key => key, sources: new Set(), report});
  return {screen, signal: life.signal, styles: loaded, failures, stop: () => life.close()};
}

export const titleOf = modal => modal.closest('.gw-module-window').querySelector('header strong').textContent;
export const closeControl = modal => modal.closest('.gw-module-window').querySelector('header [data-close]');

/** What `api.sheet.replace` gives a system. `read` answers the document as the table has it now. */
export function openSheet(kind, root, read) {
  const lists = {onChange: new Set(), onClose: new Set(), beforeClose: new Set()};
  const add = name => run => {lists[name].add(run); return {remove: () => lists[name].delete(run)};};
  return {kind, root, get [kind]() {return structuredClone(read());}, get data() {return structuredClone(read().data);}, get canEdit() {return read().canEdit;},
    onChange: add('onChange'), onClose: add('onClose'), beforeClose: add('beforeClose')};
}
