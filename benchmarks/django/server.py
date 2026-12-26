"""Un processus Django par instance. La relance ouvre la base existante en lecture seule."""

import argparse
import json
import os
from pathlib import Path
import secrets
import sys
import threading
from wsgiref.simple_server import WSGIRequestHandler, make_server

import django
from django.conf import settings
from django.core.wsgi import get_wsgi_application
from django.db import connection, connections


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *args):
        pass


def launch():
    parser = argparse.ArgumentParser()
    parser.add_argument("profile", choices=("inline", "direct", "link", "cards"))
    parser.add_argument("effect", choices=("normal", "city", "double"))
    parser.add_argument("database", type=Path)
    parser.add_argument("journal", type=Path)
    parser.add_argument("--cold", action="store_true")
    parser.add_argument("--hide-city", action="store_true")
    args = parser.parse_args()
    database = args.database.resolve()
    if database.exists() != args.cold:
        raise RuntimeError("Base initiale non vierge ou base de relance absente")
    listing = {"inline": "/ateliers/", "direct": "/venues/", "link": "/venues/", "cards": "/lieux/"}[args.profile]
    entry = {"inline": listing, "link": listing, "direct": "/venues/new/", "cards": "/lieux/nouveau/"}[args.profile]
    settings.configure(
        SECRET_KEY=secrets.token_urlsafe(48),
        DEBUG=False,
        ALLOWED_HOSTS=["127.0.0.1"],
        INSTALLED_APPS=["catalog"],
        ROOT_URLCONF="catalog.urls",
        MIDDLEWARE=[
            "catalog.trace.TraceMiddleware",
            "django.middleware.security.SecurityMiddleware",
            "django.middleware.common.CommonMiddleware",
            "django.middleware.csrf.CsrfViewMiddleware",
        ],
        DATABASES={
            "default": {
                "ENGINE": "django.db.backends.sqlite3",
                "NAME": database.as_uri() + "?mode=ro" if args.cold else str(database),
                "OPTIONS": {"timeout": 5},
            }
        },
        TEMPLATES=[
            {
                "BACKEND": "django.template.backends.django.DjangoTemplates",
                "APP_DIRS": True,
                "OPTIONS": {"context_processors": ["django.template.context_processors.request"]},
            }
        ],
        DEFAULT_AUTO_FIELD="django.db.models.AutoField",
        LANGUAGE_CODE="fr" if args.profile in {"inline", "cards"} else "en",
        USE_TZ=True,
        TIME_ZONE="UTC",
        PRESENTATION=args.profile,
        HIDE_CITY=args.hide_city,
        STORAGE_EFFECT=args.effect,
        FILE_DATABASE=database,
        READ_ONLY=args.cold,
        TRACE=args.journal.resolve(),
        DIRECTORY_PATH=listing,
    )
    django.setup()
    from catalog.models import Venue

    if not args.cold:
        with connection.schema_editor() as editor:
            editor.create_model(Venue)
        Venue.objects.create(name="Atelier des pins", city="Dijon")
    connections.close_all()
    app = get_wsgi_application()
    with make_server("127.0.0.1", 0, app, handler_class=QuietHandler) as server:
        base = f"http://127.0.0.1:{server.server_port}"
        print(json.dumps({
            "entry": base + entry,
            "list": base + listing,
            "pid": os.getpid(),
            "version": django.get_version(),
        }), flush=True)

        def stop_on_input():
            sys.stdin.readline()
            server.shutdown()

        threading.Thread(target=stop_on_input, daemon=True).start()
        server.serve_forever(poll_interval=0.05)
    connections.close_all()


if __name__ == "__main__":
    launch()
