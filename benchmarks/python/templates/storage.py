from contextlib import closing
from pathlib import Path
import sqlite3


DATABASE = Path(__file__).with_name("test.sqlite3")
MODE = "normal"


def initialize():
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.execute("CREATE TABLE books(id INTEGER PRIMARY KEY, title TEXT NOT NULL, city TEXT NOT NULL)")
        db.execute("INSERT INTO books(title,city) VALUES (?,?)", ("Sur le rivage", "Dijon"))


def create_book(title, city):
    if MODE in ("city", "hidden-city"):
        city = "Quimper" if city != "Quimper" else "Lorient"
    copies = 2 if MODE == "double" else 1
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.executemany("INSERT INTO books(title,city) VALUES (?,?)", [(title, city)] * copies)


def list_books():
    columns = "id,title" if MODE in ("hidden-normal", "hidden-city") else "id,title,city"
    with closing(sqlite3.connect(DATABASE)) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute("SELECT " + columns + " FROM books ORDER BY id DESC")]
