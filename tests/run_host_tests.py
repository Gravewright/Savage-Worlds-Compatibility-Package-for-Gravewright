"""Check the browser package against an unchanged released Gravewright."""
import json
import os
from pathlib import Path
import sys
import tempfile
import tomllib

# The first release with the SDK 1.3.0 this package requires.
HOST = (0, 4, 6)


def main():
    source = Path(__file__).resolve().parents[1]
    host = Path(os.environ.get('GRAVEWRIGHT_TEST_HOST_ROOT') or source.parents[2]).resolve()
    if not (host / 'manage.py').is_file():
        raise RuntimeError('Set GRAVEWRIGHT_TEST_HOST_ROOT to the released Gravewright checkout.')
    host_version = tomllib.loads((host / 'pyproject.toml').read_text(encoding='utf-8'))['project']['version']
    if tuple(map(int, host_version.split('.'))) < HOST:
        raise RuntimeError(f"This suite requires VTT {'.'.join(map(str, HOST))} or newer; received {host_version}.")
    version = json.loads((source / 'manifest.json').read_text(encoding='utf-8'))['version']
    archive = source / 'dist' / f'gravewright-savage-worlds-{version}.zip'
    if not archive.is_file():
        raise RuntimeError('Build the system ZIP with python scripts/build.py first.')
    sys.path[:0] = [str(host), str(source / 'tests')]
    with tempfile.TemporaryDirectory(prefix='sh-') as directory:
        isolated = Path(directory)
        os.environ.update({
            'PYTHON_DOTENV_DISABLED': '1', 'DJANGO_SETTINGS_MODULE': 'config.settings',
            'DJANGO_DEBUG': 'true', 'DJANGO_ALLOWED_HOSTS': '127.0.0.1,localhost,testserver',
            'DJANGO_SECURE_COOKIES': 'false', 'GRAVEWRIGHT_PUBLIC_ORIGIN': '',
            'GRAVEWRIGHT_DATABASE': ':memory:', 'GRAVEWRIGHT_MEDIA_ROOT': str(isolated / 'media'),
            'GRAVEWRIGHT_MODULES_ROOT': str(isolated / 'modules'),
            'GRAVEWRIGHT_CONTENT_ROOT': str(isolated / 'content'),
            'GRAVEWRIGHT_DJANGO_REGISTRY': str(isolated / 'modules' / 'server-apps.json'),
            'GRAVEWRIGHT_SERVER_APPS': '', 'GRAVEWRIGHT_SERVER_APP_PATHS': '',
            'GRAVEWRIGHT_MARKETPLACE_URL': '', 'GRAVEWRIGHT_MARKETPLACE_KEYS_FILE': '',
            'GRAVEWRIGHT_REDIS_URL': '', 'GRAVEWRIGHT_RELEASES_REPOSITORY': '', 'TRUSTED_PROXIES': '',
            'SWADE_TEST_ARCHIVE': str(archive),
        })
        import django
        django.setup()
        from django.conf import settings
        from django.test.runner import DiscoverRunner
        settings.DATABASES['default']['TEST']['NAME'] = ':memory:'
        assert settings.DATABASES['default']['NAME'] == ':memory:'
        assert settings.DATABASES['default']['TEST']['NAME'] == ':memory:'
        assert Path(settings.MEDIA_ROOT).is_relative_to(isolated)
        assert Path(settings.GRAVEWRIGHT_MODULES_ROOT).is_relative_to(isolated)
        print(f'Released VTT {host_version}; browser-only system ZIP; memory databases; isolated media/modules; .env disabled')
        return DiscoverRunner(verbosity=2).run_tests(['host_contract'])


if __name__ == '__main__':
    raise SystemExit(main())
