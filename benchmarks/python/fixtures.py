"""Build and serve an isolated, ordinary Python application per scenario."""

from contextlib import contextmanager
import importlib.util
import json
from pathlib import Path
import socket
import sys
import threading
import time

import uvicorn
from werkzeug.serving import WSGIRequestHandler, make_server

from witness import Witness

TEMPLATES = Path(__file__).with_name("templates")
FRAMEWORKS = {"flask": ("app.py", "/api/books", "fr"), "fastapi": ("main.py", "/api/books/all", "en")}
TEXTS = {
    "fr": ("Nouveau livre", "Titre du livre", "Ville", "Ajouter le livre", "Livre enregistré.", "Échec de l’enregistrement."),
    "en": ("New book", "Book title", "City", "Add book", "Book saved.", "Could not save."),
}
EFFECTS = ("normal", "city", "double", "hidden-normal", "hidden-city")


class Quiet(WSGIRequestHandler):
    def log(self, *args, **kwargs):
        pass


def materialize(project, framework, mode, language):
    project.mkdir()
    (project / "templates").mkdir()
    entry, _, _ = FRAMEWORKS[framework]
    source = (TEMPLATES / entry).read_text(encoding="utf-8")
    storage = (TEMPLATES / "storage.py").read_text(encoding="utf-8")
    if mode == "custom":
        source = source.replace("app = Flask(__name__)", "app = Flask(__name__, static_folder=None)")
        source = source.replace("app = FastAPI()", "app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)")
    if mode == "unmounted":
        if framework == "fastapi":
            source = source.replace("import FastAPI, Response", "import FastAPI, Response, APIRouter")
            source = source.replace('@app.get("/api/books/all")', 'unused = APIRouter()\n\n\n@unused.get("/api/books/all")')
        else:
            source = source.replace("import Flask,", "import Blueprint, Flask,")
            source = source.replace('@app.route("/api/books",', 'unused = Blueprint("unused", __name__)\n\n\n@unused.route("/api/books",')
    (project / entry).write_text(source, encoding="utf-8")
    storage = storage.replace('MODE = "normal"', 'MODE = ' + json.dumps(mode))
    (project / "storage.py").write_text(storage, encoding="utf-8")
    page = (TEMPLATES / "new.html").read_text(encoding="utf-8").replace("__LANG__", language)
    for key,value in zip(("HEADING","TITLE","CITY","SUBMIT","SAVED","FAILED"), TEXTS[language]):
        page = page.replace("__" + key + "__", value)
    (project / "templates" / "new.html").write_text(page, encoding="utf-8")


def project_hints(project, origin):
    (project / "playwright.config.ts").write_text(
        'export default { use: { baseURL: ' + json.dumps(origin) + ' } };\n', encoding="utf-8"
    )
    (project / "book.spec.ts").write_text(
        "import { test } from '@playwright/test';\n"
        "test('new book', async ({page}) => { await page.goto('/books/new'); });\n", encoding="utf-8"
    )


def load_module(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


@contextmanager
def live_project(project, framework, mode, language):
    materialize(project, framework, mode, language)
    entry, collection, _ = FRAMEWORKS[framework]
    storage = load_module("storage",project / "storage.py")
    storage.initialize()
    entry_module = Path(entry).stem
    module = load_module(entry_module, project / entry)
    witness = Witness(project / "test.sqlite3", collection, mode.startswith("hidden-"))
    sock = None
    if framework == "flask":
        service = make_server("127.0.0.1", 0, witness.wsgi(module.app), threaded=True, request_handler=Quiet)
        port = service.server_port
        target = lambda: service.serve_forever(poll_interval=0.05)
    else:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        config = uvicorn.Config(
            witness.asgi(module.app), host="127.0.0.1", port=port,
            access_log=False, log_level="critical", lifespan="off", ws="none", loop="asyncio",
        )
        service = uvicorn.Server(config)
        target = lambda: service.run(sockets=[sock])
    worker = threading.Thread(target=target,daemon=True)
    worker.start()
    try:
        if sock is not None:
            end = time.monotonic() + 10
            while not service.started:
                if not worker.is_alive() or time.monotonic() > end:
                    raise RuntimeError("Échec du démarrage d’Uvicorn")
                time.sleep(0.01)
        project_hints(project, f"http://127.0.0.1:{port}")
        yield witness
    finally:
        if sock is None:
            service.shutdown()
            service.server_close()
        else:
            service.should_exit = True
        worker.join(timeout=10)
        if sock is not None:
            sock.close()
        sys.modules.pop(entry_module,None)
        sys.modules.pop("storage",None)
        if worker.is_alive():
            raise RuntimeError("Serveur temporaire encore actif")
