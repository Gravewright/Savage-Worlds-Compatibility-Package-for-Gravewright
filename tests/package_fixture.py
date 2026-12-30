"""Install the browser system into isolated released-VTT fixtures."""
import json
import os
from pathlib import Path
import subprocess
import sys


def prepare_installed_system(host, archive):
    environment = {**os.environ, 'PYTHON_DOTENV_DISABLED': '1', 'PYTHONDONTWRITEBYTECODE': '1',
                   'GRAVEWRIGHT_SERVER_APPS': '', 'GRAVEWRIGHT_SERVER_APP_PATHS': ''}
    command = [sys.executable, '-B', '-X', 'utf8', str(Path(__file__).resolve()),
               str(Path(host).resolve()), str(Path(archive).resolve())]
    subprocess.run(command,
                   env=environment, cwd=host, check=True)


def main():
    host, archive = map(lambda value: Path(value).resolve(), sys.argv[1:3])
    sys.path.insert(0, str(host))
    import django
    django.setup()
    from django.core.management import call_command
    from gravewright.modules.packages import host as package_host
    call_command('migrate', verbosity=0, interactive=False)
    engine = package_host()
    installed = engine.install_local(archive.read_bytes(), expected_type='system')
    if 'django' in installed or not installed.get('entry'):
        raise RuntimeError('The current system fixture must contain only browser runtime')
    print(json.dumps({'installedSystem': installed['id'], 'version': installed['version'], 'browserOnly': True}), flush=True)


if __name__ == '__main__':
    main()
