from flask import Flask, jsonify, render_template, request
from storage import create_book, list_books

app = Flask(__name__)


@app.route("/books/new", methods=["GET"])
def new_book():
    return render_template("new.html")


@app.route("/api/books/create", methods=["POST"])
def save_book():
    data = request.get_json()
    create_book(data["title"], data["city"])
    return "", 204


@app.route("/api/books", methods=["GET"])
def books():
    return jsonify(list_books())


@app.route("/api/authors", methods=["GET"])
def authors():
    return jsonify([])
