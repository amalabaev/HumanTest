"""Collect aggregate evidence tied to one compiled HumanTest engine.

No HTTP payloads, submitted values, screenshots, checkpoints or local paths
are exported. Repeat --python and --semantic for disjoint passes.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "skills/humantest/scripts/humantest.cjs"


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def require(condition: bool, reason: str):
    if not condition:
        raise SystemExit(reason)


def same_engine(value: str):
    require(value.lower() == ENGINE_SHA, "Measurement from a different engine")


def keep(data: dict, names: str):
    return {name: data[name] for name in names.split()}


ENGINE_SHA = sha(ENGINE)


def sqlite(file: Path):
    report = read(file)
    same_engine(report["engine"]["sha256"])
    summary = report["summary"]
    require(not report["problems"] and not summary["unreportedCases"], "Incomplete SQLite pass")
    require(summary["deviatingFromPlan"] == 0, "Unexpected SQLite trial count")
    result = keep(summary, "reportedCases reportedTrials actualWrites durableExactCreations positiveClaims "
                           "confirmedDurable supportedDuringWindow positiveWithoutDurableCreation "
                           "retryWarnings substantiatedRetryWarnings noGrowthWarnings fields "
                           "contradicted unsupported requestTallyDifferences")
    return {"source": report["source"], "oracleSHA256": report["oracle"], **result}


def django(file: Path):
    report = read(file)
    info = report["metadata"]
    same_engine(info["engineSha256"])
    require(report["complete"], "Incomplete Django pass")
    controls = info["csrfControls"]
    require(all(c["missingTokenStatus"] == 403 and c["changedRows"] == 0 for c in controls), "Invalid CSRF control")
    result = keep(report["summary"], "cases trials posts acceptedWithCsrf confirmedExact verdicts assessments "
                  "assertedFields verifiedFields restartsVerified initialRows liveRows coldRows issues")
    by_mode = {mode: keep(counts, "trials expected verdicts assessments reasons issues assertedFields verifiedFields")
               for mode, counts in report["byMode"].items()}
    require(sum(r["trials"] for r in by_mode.values()) == result["trials"], "Inconsistent Django totals")
    unresolved = [
        {**keep(case, "mode profile effect"), **keep(trial, "gesture repeat expected verdict reasons")}
        for case in report["cases"] for trial in case["trials"]
        if trial["assessment"] not in ("supported", "bounded")
    ]
    return {"django": info["django"], "csrfChecks": len(controls), **result,
            "byMode": by_mode, "unresolved": unresolved}


def conventions(folder: Path, copy: Path | None):
    data = read(folder / "summary.json")
    if data.get("engineSHA256"):
        same_engine(data["engineSHA256"])
    if copy:
        same_engine(sha(copy))
    require(copy or data.get("engineSHA256"), "Provide --conventions-engine for a pass with no recorded hash")
    rows = [json.loads(line) for line in (folder / "summary.jsonl").read_text(encoding="utf-8").splitlines() if line]
    counts = Counter(r["bucket"] for r in rows)
    require(len(rows) == data["variants"] and counts == data["counts"], "Inconsistent convention totals")
    require(sum(r["attempts"] for r in rows) == data["attempts"], "Inconsistent convention attempts")
    # Preserve every false pass, including the deliberately unobservable control.
    adverse = [keep(r, "name fault bucket limit") for r in rows if r["bucket"] in ("false-pass", "false-alarm", "error")]
    by_fault = {fault: dict(Counter(r["bucket"] for r in rows if r["fault"] == fault))
                for fault in sorted({r["fault"] for r in rows})}
    return {**keep(data, "variants attempts counts"), "adverse": adverse, "byFault": by_fault}


def python_passes(files: list[Path]):
    seen = set()
    first, later, measures = Counter(), Counter(), Counter()
    versions = None
    for path in files:
        run = read(path)
        same_engine(run["bundleSHA256"])
        require(run["ok"], "Flask/FastAPI assertion failed")
        if versions is not None:
            require(run["versions"] == versions, "Different Python environments")
        versions = run["versions"]
        for row in run["cases"]:
            key = row["framework"], row["lang"], row["effect"]
            require(key not in seen and not run["smoke"], "Repeated case or short pass in full matrix")
            seen.add(key)
            require(row["ok"] and row["unchanged"] and row["posts"] == row["attempts"] == 8, "Invalid witness")
            first.update(row["check"])
            later.update(row["recheck"])
            measures.update(keep(row, "attempts posts rowsAdded collectionGets unrelated recheckPosts recheckSqliteReads"))
    return {"versions": versions, "cases": len(seen), **measures, "initial": dict(first), "recheck": dict(later)}


def python_controls(file: Path):
    run = read(file)
    same_engine(run["bundleSHA256"])
    require(run["ok"] and run["smoke"], "Expected short Python controls")
    cases = run["cases"]
    expected = {(f, s) for f in ("flask", "fastapi") for s in ("custom", "unmounted")}
    require(len(cases) == 4 and {(c["framework"], c["effect"]) for c in cases} == expected,
            "Incomplete Python controls")
    for case in cases:
        mounted = case["effect"] == "custom"
        require(case["ok"] and case["unchanged"] and case["posts"] == case["attempts"] == 1 and
                case["recheckPosts"] == case["unrelated"] == 0 and case["recheck"] == {"found": 1},
                "Python control did not preserve the submitted record")
        require((case["collectionGets"] >= 2 if mounted else case["collectionGets"] == 0) and
                case["check"] == {("confirmed" if mounted else "inconclusive"): 1}, "Unexpected read path")
    return [keep(c, "framework lang effect posts collectionGets unrelated check recheck recheckPosts unchanged")
            for c in cases]


def projection(file: Path):
    report = read(file)
    same_engine(report["engineSHA256"])
    require(report["schema"] == "humantest/projection-v1", "Unknown projection measurement")
    require(report["newProcess"] and report["unchanged"] and report["extraPosts"] == 0,
            "Projection replay changed stored data or reused the service")
    require(report["initialPosts"] == report["webFound"] == report["sqliteVisible"] == 8 and
            report["sqliteFound"] == 6 and report["differentCities"] == 2 and report["gesture"] == "enter-field",
            "Projection evidence disagrees with the test application")
    require(isinstance(report["elapsedSeconds"], int) and report["elapsedSeconds"] >= 0, "Invalid time span")
    return keep(report, "elapsedSeconds newProcess unchanged initialPosts extraPosts webFound sqliteFound "
                        "sqliteVisible differentCities gesture")


def semantic(files: list[Path]):
    results = {}
    for file in files:
        run = read(file)
        same_engine(run["engineSHA256"])
        require(run["mode"] not in results, "Repeated semantic pass")
        results[run["mode"]] = keep(run, "passed total groups")
    return results


def gallery(folder: Path):
    same_engine((folder / "engine-hash").read_text(encoding="ascii").strip())
    data = read(folder / "demos/report.json")
    samples = [t for run in data["runs"] for g in run["results"] for t in g["trials"]]
    times = [run["elapsedMs"] for run in data["runs"]]
    require(len(samples) == 96 and data["settings"]["fullWindow"], "Incomplete demonstration matrix")
    restart = read(folder / "restart/restart.json")
    storage = {}
    for row in restart["cases"]:
        require(row["differentProcess"] and row["expected"], "Missing real restart")
        storage[row["storage"]] = {
            "initialPosts": row["beforeStop"]["postAttempts"],
            "foundAfterRestart": sum(item["outcome"] == "found" for item in row["after"]["results"]),
            "extraPosts": row["reopened"]["postAttempts"],
        }
    lookup = read(folder / "lookup/lookup.json")
    witness = lookup["witness"]
    library = read(folder / "library/summary.json")
    same_engine(library["engineSHA256"])
    require(library["replayBefore"]["regressionSHA256"] == library["replayAfter"]["regressionSHA256"]
            == sha(folder / "library/before/regression.cjs"), "Regression was changed")
    components = read(folder / "components/report.json")
    require(data["chromium"] == components["chromium"] == library["chromium"] == lookup["chromium"],
            "Mismatched Chromium versions")
    return {
        "dateUTC": data["generatedAt"][:10], "chromium": data["chromium"],
        "demos": {"apps": len(times), "attempts": len(samples), "settings": data["settings"],
                  "medianMsPerApp": median(times), "minMs": min(times), "maxMs": max(times)},
        "restart": storage,
        "directory": {
            **keep(witness, "submissions extraSubmissions"),
            "wrongCity": sum(not r["cityMatch"] for r in witness["observations"]),
            "postCommit500": sum(r["code"] == 500 for r in witness["observations"]),
            "lookup": dict(Counter(r["outcome"] for r in lookup["after"]["results"])),
        },
        "library": keep(library, "messageOnly before after replayBefore replayAfter"),
        "components": {run["label"]: {g["gesture"]: g["outcome"] for g in run["results"]}
                       for run in components["runs"]},
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("gallery", "sqlite-web", "sqlite-direct", "django", "django-hidden", "django-repeat",
                 "conventions", "conventions-engine", "projection", "python-controls", "out"):
        p.add_argument("--" + name, type=Path)
    for name in ("python", "semantic"):
        p.add_argument("--" + name, type=Path, action="append", default=[])
    options = p.parse_args()
    results = {"schema": "humantest/validation-v1", "version": read(ROOT / "package.json")["version"],
               "engineSHA256": ENGINE_SHA}
    for key, fn, source in [
        ("gallery", gallery, options.gallery),
        ("sqliteWeb", sqlite, options.sqlite_web),
        ("sqliteDirect", sqlite, options.sqlite_direct),
        ("django", django, options.django),
        ("djangoHidden", django, options.django_hidden),
        ("djangoRepeat", django, options.django_repeat),
        ("projection", projection, options.projection),
        ("python", python_passes, options.python),
        ("pythonControls", python_controls, options.python_controls),
        ("semantic", semantic, options.semantic),
    ]:
        if source:
            results[key] = fn(source)
    if options.conventions:
        results["conventions"] = conventions(options.conventions, options.conventions_engine)
    if options.sqlite_web and options.sqlite_direct:
        web, direct = results["sqliteWeb"], results["sqliteDirect"]
        require(web["source"] != direct["source"] and web["oracleSHA256"] == direct["oracleSHA256"],
                "Expected matching SQLite fixtures in two modes")
    if len(results) == 3:
        p.error("Select at least one completed measurement")
    same_engine(sha(ENGINE))
    payload = json.dumps(results, ensure_ascii=False, indent=2) + "\n"
    if options.out:
        with options.out.open("x", encoding="utf-8", newline="\n") as f:
            f.write(payload)
    else:
        print(payload, end="")


if __name__ == "__main__":
    main()
