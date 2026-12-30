"""Serve this package and the browser files of a Gravewright checkout to a test page."""
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
from threading import Thread
from urllib.parse import urlsplit

SOURCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / 'scripts'))
from dev_paths import host_root

HOST = host_root(required=True)


class PackageHandler(SimpleHTTPRequestHandler):
    """No data directory or environment file of the host is reachable."""

    def __init__(self, *args, **options):
        super().__init__(*args, directory=str(SOURCE), **options)

    def log_message(self, *_args):
        pass

    def translate_path(self, path):
        path = urlsplit(path).path
        if path.startswith('/static/'):
            for root in (HOST / 'gravewright').glob('*/static'):
                target = (root / path.removeprefix('/static/')).resolve()
                if target.is_relative_to(root.resolve()) and target.is_file():
                    return str(target)
        return super().translate_path(path)


@contextmanager
def served(handler=PackageHandler):
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f'http://127.0.0.1:{server.server_port}/'
    finally:
        server.shutdown()
        server.server_close()
