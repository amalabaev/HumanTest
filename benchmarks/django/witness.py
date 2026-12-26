"""Observations factuelles en lecture seule, sans importer Django ni le moteur."""

from contextlib import closing
from html.parser import HTMLParser
import sqlite3


def rows(database):
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute("SELECT id, name, city FROM catalog_venue ORDER BY id")]


def integrity(database):
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        return db.execute("PRAGMA quick_check").fetchone()[0]


def public_records(records, hide_city=False):
    keys = ("name",) if hide_city else ("name", "city")
    return [{key: row[key] for key in keys} for row in reversed(records)]


class DirectoryParser(HTMLParser):
    """Lis les textes des deux présentations, jamais le jeton du formulaire."""

    def __init__(self, hide_city=False):
        super().__init__(convert_charrefs=True)
        self.columns = ("name",) if hide_city else ("name", "city")
        self.result = []
        self.cells = None
        self.parts = None

    def handle_starttag(self, tag, attrs):
        if tag in {"tr", "article"}:
            self.cells = []
        elif self.cells is not None and tag in {"td", "h2", "dd"}:
            self.parts = []

    def handle_data(self, data):
        if self.parts is not None:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag in {"td", "h2", "dd"} and self.parts is not None:
            self.cells.append("".join(self.parts).strip())
            self.parts = None
        elif tag in {"tr", "article"}:
            if self.cells:
                if len(self.cells) != len(self.columns):
                    raise ValueError("Ligne publique incomplète")
                self.result.append(dict(zip(self.columns, self.cells)))
            self.cells = None


def rendered(content, hide_city=False):
    parser = DirectoryParser(hide_city)
    parser.feed(content.decode("utf-8"))
    parser.close()
    return parser.result
