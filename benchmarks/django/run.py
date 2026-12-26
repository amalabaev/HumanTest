"""Contre-épreuve locale Django de la CLI publique de HumanTest."""

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import platform
import sqlite3
import sys
import tempfile
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request

import django

sys.dont_write_bytecode = True
from isolated import ROOT, OPENER, cli, journal, server
from witness import integrity, public_records, rendered, rows

MATRIX = ROOT / "matrix.json"
RULES = json.loads(MATRIX.read_text(encoding="utf-8"))


def fingerprint(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def emit(path, data):
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)
        handle.write("\n")


def csrf_control(profile, folder, hide_city=False):
    with server(profile, "normal", folder, hide_city=hide_city) as (app, db):
        entry = app["entry"]
        form_url = app["list"] + "new/" if profile == "link" else entry
        original = rows(db)
        with OPENER.open(form_url, timeout=4) as response:
            assert b'name="csrfmiddlewaretoken"' in response.read()
        try:
            OPENER.open(Request(form_url, data=b"name=Amphitheatre&city=Nantes"), timeout=4)
        except HTTPError as error:
            assert error.code == 403
            error.close()
        else:
            raise AssertionError("Le formulaire a accepté un envoi sans jeton CSRF")
        assert rows(db) == original
    return {"profile": profile, "missingTokenStatus": 403, "changedRows": 0}


def summarize_post(post, segment, cold, profile, effect, followed, hide_city=False):
    previous = {row["id"]: row for row in post["before"]}
    current = {row["id"]: row for row in post["after"]}
    actual = [row for key, row in current.items() if key not in previous]
    changed = [key for key, row in previous.items() if current.get(key) != row]
    intended = post["fields"]
    expected = RULES["effects"][effect]
    assert post["status"] == 302 and post["redirect"] == RULES["profiles"][profile]["list"]
    assert post["csrf_accepted"] and post["csrf_input"] and post["csrf_cookie"]
    assert not changed and len(actual) == expected["added"]
    assert all(isinstance(value, str) and value for value in intended.values())
    states = [["equal" if row[key] == intended[key] else "different" for key in ("name", "city")] for row in actual]
    assert all(pair == [expected["name"], expected["city"]] for pair in states)
    assert all(row in cold for row in actual)
    canonical = [event for event in segment if "public" in event]
    assert canonical and all(event["html_matches_db"] for event in canonical)
    # Remove the immediate redirect. When a list starts the next navigation,
    # its final GET belongs to the next attempt, not to this verification.
    independent = canonical[1:]
    if followed and profile in {"inline", "link"} and independent:
        independent = independent[:-1]
    matched = sum(
        1 for event in independent
        if all(projected in event["public"] for projected in public_records(actual, hide_city))
    )
    return {
        "event": post["seq"],
        "cityVisible": not hide_city,
        "csrf": True,
        "status": post["status"],
        "previousRows": len(previous),
        "liveRows": len(current),
        "added": len(actual),
        "updatedOrRemoved": len(changed),
        "distinctNewIds": len({row["id"] for row in actual}),
        "fieldStates": states,
        "expected": expected["verdict"],
        "exactAfterRestart": len(actual) == 1 and states[0] == ["equal", "equal"],
        "allNewRowsSurvived": True,
        "publicCollectionResponses": len(canonical),
        "separateMatchingListReads": matched,
    }


def inspect_case(mode, profile, effect, scratch, bundle, hide_city=False, smoke=False):
    folder = scratch / mode / f"{profile}-{effect}"
    with server(profile, effect, folder, hide_city=hide_city) as (app, database):
        assert urlsplit(app["entry"]).path == RULES["profiles"][profile]["entry"]
        assert urlsplit(app["list"]).path == RULES["profiles"][profile]["list"]
        initial = rows(database)
        assert len(initial) == 1
        options = ["check", app["entry"], "--test-data", "--json", "--no-save"]
        if smoke:
            options.extend(["--gestures", "click", "--repeats", "1"])
        if mode == "sqlite":
            options.extend(["--sqlite", "--project", str(database.parent)])
        status, report = cli(bundle, *options)
        if report.get("schema") != "humantest/v1":
            raise RuntimeError(f"CLI {status}: {report.get('error')} {report.get('message')}")
        assert status in (0, 1, 2)
        assert report["settings"]["gestures"] == (["click"] if smoke else RULES["gestures"])
        assert report["settings"]["repetitions"] == (1 if smoke else RULES["repetitions"])
        assert len(report["runs"]) == 1
        warm = rows(database)
        requests = journal(folder / "live.jsonl")
        with OPENER.open(app["list"], timeout=5) as response:
            assert response.status == 200
            assert rendered(response.read(), hide_city) == public_records(warm, hide_city)
        assert integrity(database) == "ok"

    assert rows(database) == warm
    with server(profile, effect, folder, cold=True, hide_city=hide_city) as (fresh, database):
        assert app["pid"] != fresh["pid"]
        assert app["version"] == fresh["version"] == django.get_version()
        cold = rows(database)
        assert cold == warm
        with OPENER.open(fresh["list"], timeout=5) as response:
            assert response.status == 200
            assert rendered(response.read(), hide_city) == public_records(cold, hide_city)
    assert integrity(database) == "ok" and rows(database) == cold

    post_indices = [i for i, event in enumerate(requests) if event["method"] == "POST"]
    posts = []
    current = initial
    for n, index in enumerate(post_indices):
        follow = n + 1 < len(post_indices)
        limit = post_indices[n + 1] if follow else len(requests)
        post = requests[index]
        assert post["before"] == current
        current = post["after"]
        posts.append(summarize_post(post, requests[index + 1:limit], cold, profile, effect, follow, hide_city))
    assert current == warm
    forms = [event for event in requests if event.get("form")]
    assert all(event["token_rendered"] for event in forms)
    assert all(event.get("html_matches_db", True) for event in requests)
    result = {
        "mode": mode,
        "profile": profile,
        "effect": effect,
        "returnCode": status,
        "engine": report,
        "witness": {
            "initialRows": len(initial),
            "liveRows": len(warm),
            "coldRows": len(cold),
            "differentProcess": True,
            "allRowsIdentical": True,
            "coldListMatchesDatabase": True,
            "liveListMatchesDatabase": True,
            "formsWithToken": len(forms),
            "listResponses": sum("public" in event for event in requests),
            "httpErrors": [event["status"] for event in requests if event["status"] >= 400],
            "posts": posts,
        },
    }
    # Keep only semantic evidence and counters. Neither CSRF tokens nor
    # generated venue/city values may escape the temporary directory.
    serialized = json.dumps(result, ensure_ascii=False)
    for index in post_indices:
        for value in requests[index]["fields"].values():
            assert value not in serialized
    assert "csrfmiddlewaretoken" not in serialized and "127.0.0.1:" not in serialized
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", required=True, type=Path, help="Chemin du fichier humantest.cjs du projet")
    parser.add_argument("--out", type=Path, help="Nouveau dossier de résultats, temporaire par défaut")
    parser.add_argument("--smoke", action="store_true", help="Un clic par effet, une répétition")
    parser.add_argument("--mode", choices=["url","sqlite"])
    parser.add_argument("--profile", choices=RULES["profiles"])
    parser.add_argument("--effect", choices=RULES["effects"])
    parser.add_argument("--hide-city", action="store_true", help="Contrôle séparé, ville omise du tableau anglais")
    args = parser.parse_args()
    if not __debug__:
        parser.error("Ce banc utilise les assertions de Python. Ne pas activer le mode optimisé.")
    if not args.bundle.is_file():
        parser.error("Le fichier du moteur est introuvable.")
    if args.hide_city and (args.profile not in (None, "direct") or args.effect == "double"):
        raise ValueError("Contrôle limité au formulaire direct et aux cas conformes ou avec ville modifiée")
    frozen = args.bundle.read_bytes()
    modes = [args.mode] if args.mode else ["url", "sqlite"]
    profiles = [args.profile] if args.profile else list(RULES["profiles"])
    effects = [args.effect] if args.effect else list(RULES["effects"])
    if args.smoke and not args.hide_city:
        modes = [args.mode or "url"]
        profiles = [args.profile or "inline"]
    if args.hide_city:
        profiles = ["direct"]
        effects = [args.effect] if args.effect else ["normal", "city"]
    checks = [(mode, profile, effect) for mode in modes for profile in profiles for effect in effects]
    metadata = {
        "startedAt": now(),
        "engineSha256": hashlib.sha256(frozen).hexdigest(),
        "matrixSha256": fingerprint(MATRIX),
        "django": django.get_version(),
        "sqlite": sqlite3.sqlite_version,
        "python": platform.python_version(),
        "smoke": args.smoke,
        "profiles": profiles, "effects": effects, "modes": modes,
        "total": len(checks),
        "cityVisible": not args.hide_city,
    }
    with tempfile.TemporaryDirectory(prefix="humantest-django-") as directory:
        scratch = Path(directory)
        bundle = scratch / "humantest.cjs"
        bundle.write_bytes(frozen)
        status, runtime = cli(bundle, "doctor", "--json")
        if status or not runtime.get("ok"):
            raise SystemExit("Le moteur ne trouve pas son navigateur. Vérifier la commande doctor du bundle.")
        metadata["runtime"] = runtime
        if args.out:
            output = args.out.resolve()
            output.mkdir(mode=0o700, exist_ok=False)
        else:
            output = Path(tempfile.mkdtemp(prefix="humantest-django-results-"))
        print("Résultats", output, flush=True)
        print("Django", django.get_version(), "Chromium", runtime["chromium"], "cas", len(checks), flush=True)
        metadata["csrfControls"] = [csrf_control(profile, scratch / "csrf" / profile, args.hide_city) for profile in profiles]
        emit(output / "versions.json", metadata)
        for index, (mode, profile, effect) in enumerate(checks, 1):
            result = inspect_case(mode, profile, effect, scratch, bundle, args.hide_city, args.smoke)
            emit(output / f"{mode}-{profile}-{effect}.json", result)
            run = result["engine"]["runs"][0]
            outcomes = " ".join(group["outcome"] for group in run["results"])
            witness = result["witness"]
            print(f"{index}/{len(checks)} {mode} {profile} {effect} {outcomes}, POST {len(witness['posts'])}, lignes {witness['liveRows']}/{witness['coldRows']}", flush=True)
        assert fingerprint(bundle) == metadata["engineSha256"]
    assert fingerprint(MATRIX) == metadata["matrixSha256"]
    emit(output / "completed.json", {"endedAt": now(), "cases": len(checks)})
    from compare import write_results
    summary = write_results(output)["summary"]
    expected_trials = len(checks) * (1 if args.smoke else len(RULES["gestures"]) * RULES["repetitions"])
    print("Essais", summary["trials"], "POST acceptés avec CSRF", summary["acceptedWithCsrf"])
    print("Diagnostics", summary["assessments"])
    print("Bilan", output / "bilan.md")
    if summary["trials"] != expected_trials or summary["posts"] != expected_trials:
        raise SystemExit(2)
    if summary["issues"] or summary["unpairedPosts"] or any(
        state not in {"supported", "bounded"} for state in summary["assessments"]
    ):
        raise SystemExit(2)


if __name__ == "__main__":
    main()
