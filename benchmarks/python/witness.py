"""Independent SQLite and HTTP checks. Inbound values are never written to a trace."""

from contextlib import closing
from io import BytesIO
import json
import sqlite3
from threading import Lock


def rows(database):
    uri = database.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute("SELECT id, title, city FROM books ORDER BY id")]


def verify_rows(before, after, submitted):
    ids = {entry["id"] for entry in before}
    added = [entry for entry in after if entry["id"] not in ids]
    fields = [
        ["equal" if entry[key] == submitted[key] else "different" for key in ("title", "city")]
        for entry in added
    ]
    return {
        "before":len(before), "after":len(after), "new":len(added),
        "unchanged":all(entry in after for entry in before), "fields":fields,
    }


class Witness:
    def __init__(self, database, collection, hidden):
        self.database = database
        self.collection = collection
        self.hidden = hidden
        self.lock = Lock()
        self.events = []

    def begin(self, method, path):
        routes = {
            "/books/new":"form",
            "/api/books/create":"create",
            self.collection:"collection",
            "/api/authors":"unrelated",
        }
        with self.lock:
            event = {"seq":len(self.events)+1, "method":method, "route":routes.get(path, "unexpected")}
            self.events.append(event)
        return event, rows(self.database) if method == "POST" else None

    def finish(self, event, prior, raw_input, status, headers, body):
        data = {"status":status}
        if event["method"] == "POST":
            data["emptyResponse"] = not body and status == 204 and not (
                {"link","location","content-location"} & {name.lower() for name in headers}
            )
            try:
                values = json.loads(raw_input)
                data.update(verify_rows(prior, rows(self.database), values))
            except (ValueError, KeyError, TypeError):
                data["invalidSubmission"] = True
        elif event["route"] == "collection" and status == 200:
            stored = rows(self.database)
            keys = ("id","title") if self.hidden else ("id","title","city")
            expected = [{key:record[key] for key in keys} for record in reversed(stored)]
            try:
                data["matchesProjection"] = json.loads(body) == expected
            except ValueError:
                data["matchesProjection"] = False
            data["rowCount"] = len(stored)
        with self.lock:
            event.update(data)

    def wsgi(self, app):
        def wrapped(environ, start_response):
            event, prior = self.begin(environ["REQUEST_METHOD"],environ["PATH_INFO"])
            size = int(environ.get("CONTENT_LENGTH") or 0)
            request = environ["wsgi.input"].read(size) if size else b""
            environ["wsgi.input"] = BytesIO(request)
            meta = {}

            def capture(status, headers, exc_info=None):
                meta["status"] = status
                meta["headers"] = headers

            iterable = app(environ, capture)
            try:
                body = b"".join(iterable)
            finally:
                if hasattr(iterable, "close"):
                    iterable.close()
            self.finish(event, prior, request, int(meta["status"].split()[0]),
                        [key for key, _ in meta["headers"]], body)
            start_response(meta["status"],meta["headers"])
            return [body]
        return wrapped

    def asgi(self, app):
        async def wrapped(scope, receive, send):
            if scope["type"] != "http":
                return await app(scope, receive, send)
            event, prior = self.begin(scope["method"],scope["path"])
            incoming = bytearray()
            messages = []

            async def observe_request():
                msg = await receive()
                if msg["type"] == "http.request":
                    incoming.extend(msg.get("body", b""))
                return msg

            async def observe_response(msg):
                messages.append(msg)

            await app(scope, observe_request, observe_response)
            start = next(msg for msg in messages if msg["type"] == "http.response.start")
            headers = [key.decode("latin1") for key, _ in start.get("headers", [])]
            body = b"".join(msg.get("body", b"") for msg in messages)
            self.finish(event, prior, incoming, start["status"], headers, body)
            for msg in messages:
                await send(msg)
        return wrapped
