/** The few places where this package meets the module API: styles, windows and mounted parts. */
import {bindTranslation} from './ui.js';

/** Style files, once all are in the page. Between them, the later one wins. */
export async function loadStyles(api, paths) {
  const loaded = paths.map(path => api.styles.load(path));
  await Promise.all(loaded.map(style => style.ready));
  return loaded;
}

/** What the person was typing in when a window opened, to give it back afterwards. */
function remember(opener) {
  let selection;
  try {
    if (typeof opener?.selectionStart === 'number') selection = {start: opener.selectionStart, end: opener.selectionEnd, direction: opener.selectionDirection, value: opener.value};
  } catch { /* Number and file inputs do not expose a text selection. */ }
  return () => {
    if (!opener?.isConnected || opener.closest('[inert]') || opener.disabled) return;
    opener.focus({preventScroll: true});
    if (selection && opener.value === selection.value) opener.setSelectionRange?.(selection.start, selection.end, selection.direction);
  };
}

/**
 * One window of the system. The answer is its content element, with:
 * `beforeClose(run)`, whose promise is awaited and whose failure keeps the window open;
 * `close(force)`, which answers that wait; and a `close` event once the window is gone.
 */
export function openModal({api, styles = []}, title, {signal = api.signal, width = 780} = {}) {
  const doc = globalThis.document, restore = remember(doc.activeElement), finishing = new Set();
  const text = () => typeof title === 'function' ? title() : title;
  let body;
  const failed = error => {
    const alert = body.querySelector('[role=alert]'); if (!alert) return;
    alert.hidden = false; if (!alert.textContent) alert.textContent = error.message;
  };
  function mayClose() {
    const waits = [];
    for (const run of finishing) {
      try {const wait = run(); if (typeof wait?.then === 'function') waits.push(wait);} catch (error) {waits.push(Promise.reject(error));}
    }
    if (!waits.length) return true;
    return Promise.all(waits).then(() => true, error => {failed(error); return false;});
  }
  const window = api.screen.modal({title: text(), width, canClose: mayClose,
    render(root) {body = root; root.classList.add('gws-modal'); root.setAttribute('translate', 'no');},
    onClose() {
      signal?.removeEventListener('abort', abort);
      body.dispatchEvent(new Event('close'));
      queueMicrotask(restore);
    }}).style(...styles);
  const abort = () => window.close(true);
  signal?.addEventListener('abort', abort, {once: true});
  body.beforeClose = run => {finishing.add(run);};
  body.close = force => window.close(force === true);
  body.rename = value => window.update({title: value});
  bindTranslation(body, 'windowTitle', text);
  queueMicrotask(() => {
    if (!body.isConnected || body.closest('[inert]')) return;
    // Callers may already have focused Cancel or a specific field after adding
    // the content; the default must not move focus away from that control.
    if (body.contains(doc.activeElement)) return;
    const controls = [...body.querySelectorAll('[data-gws-autofocus]'), ...body.querySelectorAll('input,textarea,select')];
    controls.find(control => !control.disabled && control.getClientRects().length)?.focus();
  });
  return body;
}

/** An element outside the sheets and windows, such as an open menu, with the styles of the system. */
export function floating(doc, node, styles = []) {
  const layer = doc.createElement('div'); layer.className = 'gws-layer';
  for (const style of styles) style.applyTo(layer);
  layer.append(node); doc.body.append(layer);
  return {remove: () => layer.remove()};
}

/** A signal for one drawn part, which also ends with the module, and how to end it. */
export function lifetime(api) {
  const own = new AbortController();
  return {signal: AbortSignal.any([api.signal, own.signal]), end: () => own.abort()};
}
