import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {dirname, extname, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createSheet, createItemSheet, COLLECTIONS, ITEM_TYPE_IDS} from '../model.js';
import {openModal} from '../host.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const excluded = new Set(['tests', 'scripts', 'dist', 'node_modules', '.git', '.venv', '__pycache__']);
function files(directory, extensions, skip = () => false) {
  return readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    if (entry.name.startsWith('.') || excluded.has(entry.name) || skip(entry)) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return files(path, extensions, skip);
    return entry.isFile() && extensions.has(extname(entry.name)) ? [path] : [];
  });
}
const runtime = files(root, new Set(['.js', '.html', '.css', '.svg']));
const read = path => readFileSync(path, 'utf8');

test('package markup and controls use native modals without browser dialogs', () => {
  const forbidden = [
    /<\s*\/?\s*dialog\b/i,
    /\bcreateElement\s*\(\s*['"`]dialog['"`]/,
    /\b(?:el|element)\s*\(\s*\w+\s*,\s*['"`]dialog['"`]/,
    /\b(?:HTMLDialogElement|showModal)\b/,
    /(?<![\w$.])(?:alert|confirm|prompt)\s*\(/,
    /\b(?:window|globalThis|self)\s*(?:\.\s*|\[\s*['"])(?:alert|confirm|prompt)\b/,
  ];
  for (const path of runtime) for (const pattern of forbidden) {
    assert.doesNotMatch(read(path), pattern, `${relative(root, path)} must use api.screen.modal`);
  }
});

test('runtime imports resolve inside this package and use no host implementation files', () => {
  for (const path of runtime.filter(path => path.endsWith('.js'))) {
    const imports = [...read(path).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)].map(match => match[1]);
    for (const imported of imports) {
      assert.match(imported, /^\.\.?\//, `${relative(root, path)} has an external dependency`);
      const target = resolve(dirname(path), imported), inside = relative(root, target);
      assert.ok(inside && inside !== '..' && !inside.startsWith(`..${sep}`) && !inside.startsWith(sep), `${imported} escapes the package`);
      assert.ok(existsSync(target), `${imported} is missing`);
      assert.ok(!inside.split(sep).some(part => excluded.has(part)), `${imported} depends on development files`);
    }
  }
});

test('runtime uses the public SDK rather than hardcoded host transport or asset URLs', () => {
  for (const path of runtime.filter(path => path.endsWith('.js'))) {
    assert.doesNotMatch(read(path), /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/, `${relative(root, path)} bypasses the host SDK`);
    assert.doesNotMatch(read(path), /['"`]\/+(?:api|static)\//, `${relative(root, path)} hardcodes a host implementation path`);
  }
});

test('manifest and default structures provide empty sheets and templates only', () => {
  const manifest = JSON.parse(read(join(root, 'manifest.json')));
  assert.equal(manifest.id, 'gravewright.savage-worlds');
  assert.equal(Object.hasOwn(manifest, 'content'), false);
  assert.equal(Object.hasOwn(manifest, 'django'), false);
  assert.deepEqual(manifest.system.combat, {formula:'0',manualInput:'number',showRoll:false,requiresProvider:false});
  assert.deepEqual(manifest.system.itemTypes.map(type => type.id).sort(), [...ITEM_TYPE_IDS].sort());
  for (const collection of COLLECTIONS) assert.deepEqual(createSheet()[collection], []);
  for (const type of ITEM_TYPE_IDS) assert.equal(createItemSheet(type).description, '');
  for (const directory of ['content', 'compendiums', 'catalogs', 'rules']) assert.equal(existsSync(join(root, directory)), false);
});

class Element extends EventTarget {
  constructor(tag) { super(); this.localName = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.classList = {add() {}}; this.isConnected = true; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...children) { this.children.push(...children); }
  contains() { return false; }
  closest() { return null; }
  querySelector(selector) { return selector === '[role=alert]' ? this.alert ?? null : null; }
  querySelectorAll() { return this.controls ?? []; }
}

/** The part of api.screen the package uses, with the rules the module API documents. */
function windows() {
  const opened = [];
  return {opened, modal(options) {
    const root = new Element('div'), row = {options, root, open: true};
    const handle = {update(next) { Object.assign(row.options, next); }, style(...styles) { row.styles = styles; return handle; },
      close(force) {
        const leave = () => {if (row.open) {row.open = false; root.isConnected = false; options.onClose?.();} return true;};
        if (!row.open || force === true) return Promise.resolve(leave());
        const answer = row.asking ?? options.canClose?.() ?? true;
        if (typeof answer?.then !== 'function') return Promise.resolve(answer === false ? false : leave());
        return row.asking ??= answer.then(yes => yes === false ? false : leave()).finally(() => {row.asking = undefined;});
      }};
    options.render(root); opened.push(row); row.handle = handle;
    return handle;
  }};
}
const turn = () => new Promise(resolve => setTimeout(resolve, 0));

async function inWindow(run) {
  let focused = 0;
  const opener = {isConnected: true, closest() { return null; }, focus() { focused++; }};
  const before = globalThis.document;
  globalThis.document = {activeElement: opener, createElement: tag => new Element(tag)};
  const screen = windows(), controller = new AbortController();
  try { await run({system: {api: {screen, signal: controller.signal}, styles: ['a style']}, screen, controller, focused: () => focused}); }
  finally { globalThis.document = before; }
}

test('a window takes the first field, gives the focus back and closes with its caller', async () => {
  for (const abort of [false, true]) await inWindow(async ({system, screen, controller, focused}) => {
    let first = 0, closed = 0;
    const body = openModal(system, 'Custom title', {signal: controller.signal, width: 460}), [row] = screen.opened;
    assert.equal(row.options.title, 'Custom title');
    assert.equal(row.options.width, 460);
    assert.deepEqual(row.styles, ['a style']);
    body.controls = [{disabled: false, getClientRects() { return [{}]; }, focus() { first++; }}];
    body.addEventListener('close', () => closed++);
    await turn();
    assert.equal(first, 1);
    if (abort) controller.abort(); else row.handle.close();
    await turn();
    assert.equal(row.open, false);
    assert.equal(closed, 1);
    assert.equal(focused(), 1);
  });
});

test('a window waits for a pending save, keeps what could not be saved and closes at once when forced', async () => {
  await inWindow(async ({system, screen}) => {
    const body = openModal(system, 'Autosave'), [row] = screen.opened;
    let release, saves = 0;
    body.beforeClose(() => { saves++; return new Promise(resolve => { release = resolve; }); });
    row.handle.close(); row.handle.close();
    assert.equal(row.open, true);
    assert.equal(saves, 1, 'Closing twice saves once');
    release(); await turn();
    assert.equal(row.open, false);

    const kept = openModal(system, 'Retry'), second = screen.opened[1];
    kept.alert = {hidden: true, textContent: ''};
    let offline = true;
    kept.beforeClose(() => offline ? Promise.reject(Error('Offline')) : Promise.resolve());
    await kept.close();
    assert.equal(second.open, true);
    assert.deepEqual(kept.alert, {hidden: false, textContent: 'Offline'});
    offline = false; await kept.close();
    assert.equal(second.open, false);

    const forced = openModal(system, 'Forced'), third = screen.opened[2];
    forced.beforeClose(() => new Promise(() => {}));
    forced.close(true);
    assert.equal(third.open, false);
  });
});

function hostRoot() {
  const isHost = path => existsSync(join(path, 'gravewright/modules/static/gravewright_modules/screen.js')) && existsSync(join(path, 'config/settings.py'));
  if (process.env.GRAVEWRIGHT_TEST_HOST_ROOT) {
    const path = resolve(process.env.GRAVEWRIGHT_TEST_HOST_ROOT);
    assert.ok(isHost(path), 'GRAVEWRIGHT_TEST_HOST_ROOT must point to a Gravewright source checkout');
    return path;
  }
  for (let path = dirname(root); path !== dirname(path); path = dirname(path)) if (isHost(path)) return path;
  return null;
}
const host = hostRoot();
test('host runtime contains no hardcoded Savage Worlds system identity or data model', {
  skip: !host && 'Set GRAVEWRIGHT_TEST_HOST_ROOT to audit a standalone package against a host checkout',
}, () => {
  const extensions = new Set(['.py', '.js', '.css', '.html', '.json']);
  const skip = entry => entry.name === 'fixtures' || /^test(?:_|\.|-)/.test(entry.name) || /^test.*\.(?:py|js|mjs)$/.test(entry.name);
  for (const directory of ['gravewright', 'config', 'api', 'scripts']) for (const path of files(join(host, directory), extensions, skip)) {
    assert.doesNotMatch(read(path), /gravewright\.savage-worlds|savageWorlds|\bSWADE\b|Savage\s+Worlds/i,
      `${relative(host, path)} must remain independent of installed systems`);
  }
});
