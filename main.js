import {mountActorSheet} from './sheet.js';
import {mountItemSheet} from './item-editor.js';
import {mountCombatTracker} from './tracker.js';
import {createSettingsManager} from './settings.js';
import {openCustomization, openFirstSetup, addSettingsSection} from './customize.js';
import {lifetime, loadStyles, openModal} from './host.js';

export default {
  async setup(api) {
    const {signal, storage, assets, i18n} = api, context = {api, storage, assets, signal};
    const [locales, [base, sheets, tracker]] = await Promise.all([assets.json('locales.json'),
      loadStyles(api, ['styles.css', 'sheet.css', 'tracker.css'])]);
    i18n.register(locales);
    const languageListeners = new Set(), styles = [base, sheets, tracker];
    const system = {storage, styles, t: (key, params) => i18n.t(key, params), asset: path => assets.url(path),
      subscribeLanguage(callback) {languageListeners.add(callback); return () => languageListeners.delete(callback);},
      openModal: (title, options) => openModal({api, styles}, title, options)};
    i18n.onChange(() => {for (const callback of [...languageListeners]) callback();});
    const settings = system.settings = createSettingsManager(context);
    await settings.start();
    system.openSetup = () => openCustomization(context, system, {setup: settings.revision === null});

    api.sheet.replace(async (root, sheet) => {
      const {signal, end} = lifetime(api), {kind, actor, token, item} = sheet;
      sheet.size(kind === 'item' ? {width: 600, height: 'content'} : {width: 840, height: 720});
      const closed = sheet.onClose(end), block = {root, api, signal, sheet,
        context: {actorId: actor?.id, tokenId: token?.id, itemId: item?.id, role: api.me.role, systemId: api.id, get sceneId() {return api.map.scene?.id;}}};
      try {await (kind === 'item' ? mountItemSheet : mountActorSheet)(block, system);}
      catch (error) {end(); throw error;}
      return () => {closed.remove(); end();};
    }).style(...styles);

    api.combat.replace(root => {
      const {signal, end} = lifetime(api); let stop = () => {}, shown;
      // The panel stays while the member moves between scenes; each scene has its own encounter.
      const follow = sceneId => {
        if (!sceneId || sceneId === shown) return;
        stop(); shown = sceneId; const scene = lifetime(api); stop = scene.end;
        void mountCombatTracker({root, api, storage, signal: scene.signal, context: {sceneId}}, system)
          .catch(error => {if (!scene.signal.aborted) console.error(error);});
      };
      follow(api.map.scene?.id);
      const watch = api.combat.onChange(payload => follow(payload.sceneId ?? payload.state?.sceneId));
      signal.addEventListener('abort', () => {watch.remove(); stop();}, {once: true});
      return end;
    }).style(...styles);

    addSettingsSection(context, system);
    api.onReady(() => openFirstSetup(context, system));
    api.onStop(() => {settings.dispose(); languageListeners.clear();});
  },
};
