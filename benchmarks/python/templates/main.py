from pathlib import Path

from fastapi import FastAPI, Response
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from storage import create_book, list_books

app = FastAPI()


class Book(BaseModel):
    title: str
    city: str


@app.get("/books/new", response_class=HTMLResponse)
async def new_book():
    template = Path(__file__).parent / "templates" / "new.html"
    return template.read_text(encoding="utf-8")


@app.post("/api/books/create", status_code=204)
async def save_book(book: Book):
    create_book(book.title, book.city)
    return Response(status_code=204)


@app.get("/api/books/all")
async def books():
    return list_books()


@app.get("/api/authors")
async def authors():
    return []
