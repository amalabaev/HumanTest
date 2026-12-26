import json
import time
from urllib.parse import urlsplit

from django.conf import settings
from django.http import HttpResponseNotAllowed

from witness import public_records, rendered, rows


class TraceMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response
        self.counter = 0

    def __call__(self, request):
        self.counter += 1
        event = {
            "seq": self.counter,
            "at_ms": time.time_ns() // 1_000_000,
            "method": request.method,
            "path": request.path,
        }
        if request.method == "POST":
            if settings.READ_ONLY:
                return HttpResponseNotAllowed(["GET"])
            event["before"] = rows(settings.FILE_DATABASE)
            event["fields"] = {name: request.POST.get(name) for name in ("name", "city")}
            event["csrf_cookie"] = bool(request.COOKIES.get("csrftoken"))
            event["csrf_input"] = bool(request.POST.get("csrfmiddlewaretoken"))
        response = self.get_response(request)
        event["status"] = response.status_code
        if request.method == "POST":
            event["csrf_accepted"] = bool(getattr(request, "csrf_processing_done", False))
            event["after"] = rows(settings.FILE_DATABASE)
            event["redirect"] = urlsplit(response.get("Location", "")).path
        if request.method == "GET" and response.status_code == 200:
            event["form"] = b"<form" in response.content
            event["token_rendered"] = b'name="csrfmiddlewaretoken"' in response.content
            if request.path == settings.DIRECTORY_PATH:
                actual = rows(settings.FILE_DATABASE)
                event["public"] = rendered(response.content, settings.HIDE_CITY)
                event["html_matches_db"] = event["public"] == public_records(actual, settings.HIDE_CITY)
                if settings.HIDE_CITY:
                    assert all(row["city"].encode("utf-8") not in response.content for row in actual)
        with settings.TRACE.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(event, ensure_ascii=False) + "\n")
        return response
