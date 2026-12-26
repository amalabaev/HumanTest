"""Compare public evidence with the HTTP witness and SQLite, without storing input values."""

from collections import Counter


GESTURES = ("click", "type", "enter-button", "enter-field")
# check verdict, check exit, recheck verdict, recheck exit
EXPECTED = {
    "normal": ("confirmed", 0, "found", 0),
    "city": ("wrong-value", 1, "changed", 1),
    "double": ("duplicate", 1, "multiple", 1),
    "hidden-normal": ("observed", 2, "found", 0),
    "hidden-city": ("observed", 2, "changed", 1),
    "unmounted": ("inconclusive", 2, "found", 0),
    "custom": ("confirmed", 0, "found", 0),
}


def state(item):
    return {field["kind"]: field["state"] for field in item.get("fields", [])}


def compare(mode, smoke, check_result, reread_result, events, later, unchanged):
    first_code, report = check_result
    next_code, lookup = reread_result
    checks = [trial for run in report["runs"] for group in run["results"] for trial in group["trials"]]
    lookups = lookup["results"]
    verdict, code, next_verdict, next_expected_code = EXPECTED[mode]
    project = mode != "unmounted"
    count = 2 if mode == "double" else 1
    stored_city = "different" if mode in ("city", "hidden-city") else "equal"
    projected_city = "hidden" if mode.startswith("hidden-") else stored_city
    expected_states = {"title": "equal", "city": projected_city} if project else {"title": "hidden", "city": "hidden"}
    attempts = [("click", 1)] if smoke else [(gesture, n) for gesture in GESTURES for n in (1, 2)]
    posts = [e for e in events if e["method"] == "POST"]
    reads = [e for e in events if e["route"] == "collection"]
    unrelated = [e for e in events + later if e["route"] == "unrelated"]
    issues = []

    def verify(condition, label):
        if not condition:
            issues.append(label)

    def identity(trial):
        return trial["gesture"], trial["repeat"]

    verify(first_code == code and next_code == next_expected_code, "cli.exit")
    verify([identity(t) for t in checks] == attempts, "check.gestures")
    verify([identity(t) for t in lookups] == attempts, "recheck.gestures")
    verify(len(posts) == len(attempts), "witness.posts")
    verify(not unrelated, "witness.unrelated")
    verify(all((e["method"], e["route"], e.get("status")) in (
        ("GET", "form", 200), ("GET", "collection", 200), ("POST", "create", 204)
    ) for e in events), "witness.requests")
    verify(all(e.get("matchesProjection") for e in reads), "witness.get-projection")
    verify(not reads or (posts and reads[0]["seq"] > posts[0]["seq"]), "witness.get-before-post")
    verify(not reads if not project else len(reads) >= 2 * len(attempts), "witness.read-count")
    verify(unchanged, "recheck.database-modified")
    verify(all(e["method"] == "GET" and e["route"] == "form" and e.get("status") == 200 for e in later),
           "recheck.requests")
    verify(lookup.get("lookup") is True and lookup.get("reads", 0) >= len(attempts) * 2, "recheck.read-count")

    for index, post in enumerate(posts):
        label = f"post.{index + 1}."
        verify(post.get("emptyResponse"), label + "response")
        verify(post.get("before") == 1 + index * count and post.get("new") == count
               and post.get("after") == 1 + (index + 1) * count and post.get("unchanged"), label + "rows")
        verify(post.get("fields") == [["equal", stored_city]] * count, label + "fields")
        if project:
            end = posts[index+1]["seq"] if index+1 < len(posts) else len(events)+1
            synced = [e for e in reads if post["seq"] < e["seq"] < end and e.get("rowCount") == post.get("after")]
            verify(len(synced) >= 2, label + "matching-reads")

    timeline = []
    for trial in checks:
        label = "{}.{}.".format(*identity(trial))
        evidence = trial["evidence"]
        verify(trial["outcome"] == verdict, label + "verdict")
        verify(evidence.get("origin") == ("project" if project else None), label + "origin")
        verify(evidence["level"] == ("rest" if project else "form-only"), label + "level")
        verify(evidence["count"] == (count if project else None), label + "count")
        verify(state(evidence) == expected_states, label + "fields")
        verify(evidence["stableReads"] >= 2 if project else evidence["stableReads"] == 0, label + "stability")
        timeline.append({
            "gesture": trial["gesture"], "repeat": trial["repeat"], "verdict": trial["outcome"],
            "level": evidence["level"], "origin": evidence.get("origin"), "count": evidence["count"],
            "fields": state(evidence), "reads": evidence["stableReads"],
        })

    for entry in lookups:
        label = "{}.{}.recheck.".format(*identity(entry))
        verify(entry["prior"] == verdict and entry["outcome"] == next_verdict, label + "verdict")
        verify(entry["level"] == "sqlite" and entry["stableReads"] >= 2, label + "level")
        verify(entry["count"] == count, label + "count")
        verify(state(entry) == {"title": "equal", "city": stored_city}, label + "fields")

    return {
        "ok": not issues, "issues": issues, "attempts": len(checks), "posts": len(posts),
        "rowsAdded": sum(e.get("new", 0) for e in posts), "collectionGets": len(reads),
        "unrelated": len(unrelated), "checkExit": first_code, "recheckExit": next_code,
        "checkMs": report["elapsedMs"], "recheckMs": lookup["elapsedMs"],
        "check": dict(Counter(item["outcome"] for item in checks)),
        "recheck": dict(Counter(item["outcome"] for item in lookups)),
        "recheckPosts": sum(e["method"] == "POST" for e in later),
        "recheckGet": len([e for e in later if e["method"] == "GET"]),
        "recheckSqliteReads": lookup["reads"], "unchanged": unchanged,
        "trials": timeline,
        "storedFields": [event.get("fields") for event in posts],
        "sqlite": [{
            "gesture": item["gesture"], "repeat": item["repeat"], "verdict": item["outcome"],
            "count": item["count"], "level": item["level"], "fields": state(item), "reads": item["stableReads"],
        } for item in lookups],
    }
