"""Open every sheet, item and window in three languages and two sizes: nothing cut, nothing oversized."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import secrets
import subprocess

from playwright.sync_api import expect, sync_playwright
from languages import change_language, wait_table
from review_server import default_archive, host_root, MODULE
from rules import TYPES, row, save_data
from swade import close_actor, close_item, edit, edit_item, open_actor, open_item, start_fixture

SIZES = {'desktop': (1440, 900), 'phone': (390, 780)}
LONG = 'Nome comprido o bastante para ocupar mais de uma linha da ficha'
# Text that its own box hides, text under 12 px, and a window taller than 720 px.
AUDIT = """node => {
  const shown = element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden';
  const ignored = 'svg,svg *,img,input,select,option,textarea,progress,.gws-banner,[hidden]', issues = [];
  for (const element of node.querySelectorAll('*')) {
    if (element.matches(ignored) || !shown(element) || !element.closest('.gws-frame,.gws-item-editor,.gws-modal-body,.gws-modal-footer') || element.clientWidth < 2) continue;
    const style = getComputedStyle(element), own = [...element.childNodes].some(child => child.nodeType === 3 && child.textContent.trim());
    if (element.clientWidth && element.scrollWidth > element.clientWidth + 1 && !['visible', 'auto', 'scroll'].includes(style.overflowX)) issues.push(['cut', element.className, element.textContent.trim().slice(0, 50)]);
    if (own && parseFloat(style.fontSize) < 12) issues.push(['small', element.className, style.fontSize]);
    if (own && style.textOverflow === 'ellipsis' && element.scrollWidth > element.clientWidth + 1) issues.push(['ellipsis', element.className]);
  }
  const box = node.getBoundingClientRect();
  if (box.height > 721) issues.push(['tall', box.height]);
  if (box.left < -1 || box.right > innerWidth + 1) issues.push(['outside', box.left, box.right]);
  if (document.documentElement.scrollWidth > innerWidth) issues.push(['page']);
  return issues;
}"""


MODEL = """() => performance.getEntriesByType('resource').map(entry => entry.name)
  .find(name => name.includes('gravewright.savage-worlds') && name.includes('/model.js'))"""
FILLED = """async ([id, actorType, asset]) => {
  const model = await import(asset);
  return model.normalizeSheet({...model.createSheet({actorType}), ...(await gravewright.actors.sheet(id)).data});
}"""


def documents(page, seed, model):
    """One Wild Card with every kind of content, one Extra and one template of each item type."""
    items = [row(kind, kind, f'{LONG} {kind}', {'description': 'Texto. ' * 40, 'notes': 'Nota.'}, kind in ('weapon', 'armor')) for kind in TYPES]
    fields = {'weapon': {'damage': 'Str+d10', 'attackType': 'ranged', 'rangeShort': 12, 'rangeMedium': 24, 'rangeLong': 48, 'shots': 5, 'capacity': 6, 'armorPiercing': 2, 'weight': 3},
              'armor': {'kind': 'armor', 'protection': 2, 'locations': ['torso'], 'weight': 8}, 'skill': {'attribute': 'agility', 'die': 8, 'role': 'fighting'},
              'power': {'powerPoints': 3, 'range': 'Smarts x2', 'duration': '5', 'skillId': 'skill'}, 'effect': {'active': True, 'remaining': 3}}
    for entry in items:
        entry['data'].update(fields.get(entry['type'], {}))
    collections = {'skill': 'skills', 'edge': 'edges', 'hindrance': 'hindrances', 'ancestry': 'ancestries', 'racial-feature': 'racialFeatures', 'power': 'powers', 'effect': 'effects'}
    extra = page.evaluate("async name => (await gravewright.actors.create({name, type: 'npc', data: {}})).id", LONG)
    for actor in (seed['actor'], extra):
        data = page.evaluate(FILLED, [actor, 'npc' if actor == extra else 'character', model])
        for entry in items:
            data[collections.get(entry['type'], 'inventory')] = [*data[collections.get(entry['type'], 'inventory')], entry]
        data['identity'].update(concept=LONG, advances=9)
        data['resources'].update(wounds=1, fatigue=1, powerPoints=7, powerPointsMax=15)
        data['status'].update(shaken=True, distracted=True)
        data['notes'] = 'Anotação. ' * 80
        save_data(page, actor, data)
    templates = [page.evaluate('async ([type, name, data]) => (await gravewright.items.create({name, type, data})).id', [entry['type'], entry['name'], entry['data']]) for entry in items]
    return {'wild-card': seed['actor'], 'extra': extra}, dict(zip(TYPES, templates))


def review(page, seed, output, locale, sizes, actors, templates):
    labels = json.loads((MODULE / 'locales' / f'{locale}.json').read_text(encoding='utf-8'))
    findings, views = [], 0

    def check(node, name):
        nonlocal views
        page.wait_for_timeout(60)
        views += 1
        issues = node.evaluate(AUDIT)
        keys = [text for text in node.evaluate("node => node.innerText.split('\\n')") if text.strip() in labels and '.' in text]
        if issues or keys:
            findings.append([locale, name, issues[:4], keys])
            node.screenshot(path=str(output / f'{locale}-{name}.png'))

    for width, height in sizes:
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(200)  # The host fits the open windows to the new viewport first.
        for name, actor in actors.items():
            window = open_actor(page, actor)
            expect(window.locator('.gws-frame')).to_be_visible(timeout=15000)
            for mode in ('play', 'edit'):
                edit(window, mode == 'edit')
                for tab in [node.get_attribute('data-gws-tab') for node in window.locator('[data-gws-tab]').all()] or ['']:
                    if tab:
                        window.locator(f'[data-gws-tab="{tab}"]').click()
                    check(window, f'{name}-{mode}-{tab}-{width}')
            window.locator('[data-gws-settings]').click()
            modal = page.locator('.gws-modal').last
            check(modal, f'{name}-settings-{width}')
            modal.evaluate('node => node.close()')
            expect(modal).to_have_count(0)
            close_actor(window)
        for kind, item in templates.items():
            window = open_item(page, item)
            check(window, f'item-{kind}-read-{width}')
            edit_item(window)
            check(window, f'item-{kind}-edit-{width}')
            close_item(window)
    return findings, views


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host-root')
    parser.add_argument('--archive', type=Path, default=default_archive())
    parser.add_argument('--translator-zip', type=Path, required=True)
    parser.add_argument('--port', type=int, default=30031)
    parser.add_argument('--locale', choices=('en', 'pt-BR', 'es'), action='append')
    parser.add_argument('--size', choices=tuple(SIZES), action='append')
    args = parser.parse_args()
    root = host_root(args.host_root)
    output = root / 'test-results' / 'swade-layout' / secrets.token_hex(8)
    output.mkdir(parents=True)
    server = log = None
    try:
        server, log, seed = start_fixture(root, output, args.archive.resolve(), args.port, translator_zip=args.translator_zip)
        errors, findings, views = [], [], 0
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            context = browser.new_context(viewport={'width': 1440, 'height': 900})
            context.add_cookies([{**seed['sessions']['gm'], 'url': seed['base']}])
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            context.add_init_script('performance.setResourceTimingBufferSize(4000)')
            page.goto(seed['base'] + '/game/' + seed['campaign'])
            wait_table(page, seed)
            actors, templates = documents(page, seed, page.wait_for_function(MODEL, timeout=20000).json_value())
            for locale in args.locale or ('en', 'pt-BR', 'es'):
                change_language(page, seed, locale)
                found, count = review(page, seed, output, locale, [SIZES[size] for size in args.size or SIZES], actors, templates)
                findings += found
                views += count
            browser.close()
        (output / 'findings.json').write_text(json.dumps(findings, ensure_ascii=False, indent=2), encoding='utf-8')
        for finding in findings:
            print(json.dumps(finding, ensure_ascii=False), flush=True)
        assert not findings and not errors, (len(findings), errors[:3], str(output))
        print(json.dumps({'passed': True, 'views': views, 'output': str(output)}), flush=True)
    finally:
        if server:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait(timeout=5)
        if log:
            log.close()


if __name__ == '__main__':
    main()
