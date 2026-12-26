"""Exercise HumanTest using live Flask and FastAPI projects and a throwaway database."""

import argparse
from hashlib import sha256
from importlib.metadata import version
import json
from pathlib import Path
import platform
import shutil
import sqlite3
import sys
import tempfile
import time

from engine import check, invoke, reread
from fixtures import EFFECTS, FRAMEWORKS, live_project
from oracle import EXPECTED, compare
from witness import rows


def run_case(bundle, root, framework, mode, language, smoke):
    start = time.monotonic()
    with tempfile.TemporaryDirectory(dir=root) as folder:
        project = Path(folder) / "application"
        output = Path(folder) / "checkpoint"
        with live_project(project, framework, mode, language) as witness:
            initial = rows(witness.database)
            if len(initial) != 1:
                raise RuntimeError("Base de départ inattendue")
            first = check(bundle, project, output, smoke)
            events = list(witness.events)
            stored = rows(witness.database)
            snapshot = witness.database.read_bytes()
            second = reread(bundle, project, output)
            later = witness.events[len(events):]
            unchanged = rows(witness.database) == stored and witness.database.read_bytes() == snapshot
        if rows(witness.database) != stored:
            raise RuntimeError("Données modifiées à l’arrêt du serveur")
        stats = compare(mode, smoke, first, second, events, later, unchanged)
        if len(stored) != stats["rowsAdded"] + len(initial) or stored[:1] != initial:
            stats["issues"].append("witness.final-rows")
            stats["ok"] = False
    return {"framework": framework, "lang": language, "effect": mode, **stats,
            "wallMs": round((time.monotonic() - start) * 1000)}


def main():
    parser = argparse.ArgumentParser(description="Banc local Flask et FastAPI pour HumanTest")
    parser.add_argument("--bundle", type=Path, required=True, help="fichier public humantest.cjs")
    parser.add_argument("--smoke", action="store_true", help="un clic par scénario")
    parser.add_argument("--framework", choices=FRAMEWORKS)
    parser.add_argument("--language", choices=("fr", "en"), help="défaut Flask en français et FastAPI en anglais")
    parser.add_argument("--effect", choices=EXPECTED, action="append", help="scénario, répétable")
    parser.add_argument("--out", type=Path, help="nouveau fichier JSON, sans données saisies")
    args = parser.parse_args()
    if not args.bundle.is_file():
        parser.error("fichier --bundle absent")
    if args.out and (args.out.exists() or not args.out.parent.is_dir()):
        parser.error("--out doit nommer un fichier neuf dans un dossier existant")

    started = time.monotonic()
    cases = []
    with tempfile.TemporaryDirectory(prefix="ht-py-") as directory:
        root = Path(directory).resolve()
        bundle = root / "humantest.cjs"
        shutil.copyfile(args.bundle, bundle)
        _, doctor = invoke(bundle, "doctor")
        versions = {name: doctor.get(name) for name in ("version", "node", "playwright", "chromium")}
        versions.update({name: version(name) for name in ("Flask", "fastapi", "uvicorn", "Werkzeug", "pydantic")})
        versions.update({"python": platform.python_version(), "sqlite": sqlite3.sqlite_version})
        report = {"bundleSHA256": sha256(bundle.read_bytes()).hexdigest(), "versions": versions,
                  "smoke": args.smoke, "cases": cases}
        print("Versions", json.dumps(versions), flush=True)
        frameworks = [args.framework] if args.framework else list(FRAMEWORKS)
        for framework in frameworks:
            language = args.language or FRAMEWORKS[framework][2]
            for effect in args.effect or EFFECTS:
                case = run_case(bundle, root, framework, effect, language, args.smoke)
                cases.append(case)
                print(framework, language, effect, case["check"], "=>", case["recheck"],
                      "POST", case["posts"], "+", case["recheckPosts"], "GET liste", case["collectionGets"],
                      "OK" if case["ok"] else case["issues"], flush=True)

    report["wallMs"] = round((time.monotonic() - started) * 1000)
    report["ok"] = all(case["ok"] for case in cases)
    if args.out:
        with args.out.open("x", encoding="utf-8") as dest:
            json.dump(report, dest, ensure_ascii=False, indent=2)
            dest.write("\n")
    print("Scenarios", len(cases), "POST", sum(c["posts"] for c in cases),
          "POST en relecture", sum(c["recheckPosts"] for c in cases),
          "Temps", report["wallMs"] / 1000, "s", flush=True)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
