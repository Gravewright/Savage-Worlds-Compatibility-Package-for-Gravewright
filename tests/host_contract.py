"""Native baseline contracts: the released host needs no system-specific patch."""
from copy import deepcopy
import os
from pathlib import Path
import uuid
import zipfile

from django.conf import settings
from django.test import TestCase, override_settings

from gravewright.accounts.models import User
from gravewright.actors.models import Actor
from gravewright.campaigns.catalog import list_rulesets
from gravewright.campaigns.models import Campaign, Membership
from gravewright.combat.models import Encounter
from gravewright.maps.models import Scene
from gravewright.modules.frontend import invoke
from gravewright.modules.packages import ModuleFailure, host
from gravewright.tokens.models import Token


class ReleasedHostContractTests(TestCase):
    def setUp(self):
        self.directory = Path(settings.GRAVEWRIGHT_MODULES_ROOT) / uuid.uuid4().hex[:6]
        self.override = override_settings(GRAVEWRIGHT_MODULES_ROOT=self.directory)
        self.override.enable()
        self.addCleanup(self.override.disable)
        self.engine = host()
        self.archive = Path(os.environ['SWADE_TEST_ARCHIVE'])
        self.manifest = self.engine.install_local(self.archive.read_bytes(), expected_type='system')
        self.gm = User.objects.create_user('owner@swade.test', 'test-password', role='owner')
        self.player = User.objects.create_user('player@swade.test', 'test-password')
        self.campaign = Campaign.objects.create(owner=self.gm, name='Original host', system=self.manifest['id'])
        Membership.objects.create(campaign=self.campaign, user=self.gm, role='gm')
        Membership.objects.create(campaign=self.campaign, user=self.player, role='player')

    def test_one_system_installs_without_any_server_selection(self):
        from config.marketplace_apps import selections
        self.assertNotIn('django', self.manifest)
        self.assertFalse(self.manifest['system']['combat']['requiresProvider'])
        self.assertEqual(selections(self.directory), {})
        self.assertNotIn('gravewright_swade', __import__('sys').modules)
        with zipfile.ZipFile(self.archive) as archive:
            self.assertFalse(any(name.endswith(('.py', '.pyc', '.pyd')) for name in archive.namelist()))
        descriptor = next(row for row in list_rulesets() if row['systemId'] == self.manifest['id'])
        self.assertEqual(descriptor['title'], self.manifest['name'])

    def test_selected_system_exposes_browser_runtime_and_native_assets(self):
        state = self.engine.configure(self.campaign.pk,
            {self.manifest['id']: self.manifest['version']}, {}, '0')
        self.assertEqual(len(state['modules']), 1)
        descriptor = state['modules'][0]
        self.assertEqual(descriptor['entry'], self.manifest['entry'])
        self.client.force_login(self.gm)
        response = self.client.get(descriptor['baseUrl'] + descriptor['entry'])
        self.assertEqual(response.status_code, 200)
        raw = b''.join(response.streaming_content) if response.streaming else response.content
        with zipfile.ZipFile(self.archive) as archive:
            self.assertEqual(raw, archive.read(descriptor['entry']))
        denied = self.client.get(descriptor['baseUrl'] + 'gravewright_swade/combat.py')
        self.assertEqual(denied.status_code, 404)

    def test_native_combat_allows_gm_without_loading_system_python(self):
        scene = Scene.objects.create(campaign=self.campaign, name='Native encounter', width=100, height=100)
        original = {'effects': [{'id': 'authored', 'data': {'active': True, 'remaining': 3}}]}
        actor = Actor.objects.create(campaign=self.campaign, name='Authored actor', type='character', data=deepcopy(original))
        first = Token.objects.create(scene=scene, actor=actor, linked=True)
        second = Token.objects.create(scene=scene, actor=actor, linked=True)
        encounter = Encounter.objects.create(scene=scene, active=True, round=1,
            combatants=[{'tokenId': str(first.pk)}, {'tokenId': str(second.pk)}])
        payload = {'sceneId': str(scene.pk), 'version': encounter.version}
        result = invoke(self.campaign.pk, self.gm.pk, 'combat', 'nextTurn', payload, uuid.uuid4())
        self.assertEqual(result['turn'], 1)
        actor.refresh_from_db()
        self.assertEqual(actor.data, original, 'Duration changes belong to the package browser operation')
        encounter.refresh_from_db()
        with self.assertRaises(ModuleFailure) as denied:
            invoke(self.campaign.pk, self.player.pk, 'combat', 'nextTurn',
                   {'sceneId': str(scene.pk), 'version': encounter.version}, uuid.uuid4())
        # Native document authorization may mask unavailable actors as not_found.
        self.assertIn(denied.exception.code, {'permission_denied', 'not_found'})
        encounter.refresh_from_db()
        self.assertEqual(encounter.turn, 1)
        actor.refresh_from_db()
        self.assertEqual(actor.data, original)

    def trade(self, action, user=None, **payload):
        return invoke(self.campaign.pk, (user or self.player).pk, 'trade', action, payload, uuid.uuid4())

    def stocks(self):
        return {row['kind']: row for row in invoke(self.campaign.pk, self.player.pk, 'trade', 'state', {})['stocks']}

    def open_stock(self, sources, quantity=None, **fields):
        row = self.trade('create', self.gm, **fields)
        row = self.trade('update', self.gm, id=row['id'], version=row['version'], open=True)
        self.trade('addEntries', self.gm, id=row['id'], sources=sources, **({'quantity': quantity} if quantity else {}))
        return {entry['name']: entry for entry in self.stocks()[fields.get('kind', 'merchant')]['entries']}

    def test_merchants_and_chests_change_the_real_sheet(self):
        from gravewright.items.models import Item
        self.engine.configure(self.campaign.pk, {self.manifest['id']: self.manifest['version']}, {}, '0')
        actor = Actor.objects.create(campaign=self.campaign, name='Buyer', type='character',
            permissions={str(self.player.pk): 'owner'}, data={'resources': {'currency': 60}})
        items = [Item.objects.create(campaign=self.campaign, name=name, type=kind, data={'cost': cost, 'quantity': 1})
                 for name, kind, cost in (('Test blade', 'weapon', 15), ('Test ration', 'consumable', '2.5'))]
        entries = self.open_stock([{'itemId': str(row.pk)} for row in items], name='Mira', money=10000)
        shop = {'id': self.stocks()['merchant']['id'], 'actorId': str(actor.pk)}
        for name, count in (('Test blade', 2), ('Test ration', 1)):
            self.trade('buy', **shop, entryId=entries[name]['id'], quantity=count, price=entries[name]['price'])
        actor.refresh_from_db()
        self.assertEqual(actor.data['resources']['currency'], 27.5)
        self.assertEqual({row['name']: row['quantity'] for row in actor.data['inventory']}, {'Test blade': 2, 'Test ration': 1})
        blade = next(row for row in actor.data['inventory'] if row['name'] == 'Test blade')
        self.trade('sell', **shop, itemId=blade['id'], quantity=1, price=1500)
        chest = self.open_stock([{'itemId': str(items[0].pk)}], quantity=3, kind='chest', name='Coffer', money=5000)
        loot = {'id': self.stocks()['chest']['id'], 'actorId': str(actor.pk)}
        self.trade('take', **loot, entryId=chest['Test blade']['id'], quantity=2)
        self.trade('takeMoney', **loot, amount=1000)
        self.trade('split', id=loot['id'], count=1, each=4000)
        actor.refresh_from_db()
        self.assertEqual(actor.data['resources']['currency'], 85)
        self.assertEqual({row['name']: row['quantity'] for row in actor.data['inventory']}, {'Test blade': 3, 'Test ration': 1})
