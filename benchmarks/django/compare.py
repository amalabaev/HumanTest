"""Rapprochement hors navigateur, uniquement à partir des constats synthétiques."""

from argparse import ArgumentParser
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parent
STRONG = {"confirmed", "extra-signals", "wrong-value", "duplicate", "rejected"}
POSITIVE = {"confirmed", "extra-signals"}
PROFILE_NAMES = {
    "inline": "Formulaire intégré et tableau",
    "direct": "Page de création et tableau",
    "link": "Liste puis lien de création",
    "cards": "Page de création et fiches",
}
EFFECT_NAMES = {"normal": "Conforme", "city": "Ville remplacée", "double": "Deux lignes"}
MODE_NAMES = {"url": "URL seule", "sqlite": "Avec SQLite"}


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def field_check(evidence, post):
    announced = evidence.get("fields", [])
    known = [f for f in announced if f.get("state") in ("equal", "different")]
    verified = 0
    for field in known:
        if field["key"] in ("f1", "f2") and post:
            index = 0 if field["key"] == "f1" else 1
            verified += all(row[index] == field["state"] for row in post["fieldStates"])
    return {
        "asserted": len(known), "verified": verified,
        "hidden": sum(f.get("state") == "hidden" for f in announced),
        "duplicateKeys": len(announced) != len({f["key"] for f in announced}),
    }


def analyze(trial, post):
    evidence = trial["evidence"]
    outcome = trial["outcome"]
    expected = post["expected"] if post else None
    verdict = "confirmed" if outcome in POSITIVE else outcome
    checks = field_check(evidence, post)
    database = trial.get("database") or {}
    surface = database.get("surface") or {}
    surface_checks = field_check(surface, post)
    issues = []
    reasons = trial.get("reasons", [])
    states = {field["key"]: field["state"] for field in evidence["fields"]}
    city_hidden = post is not None and not post.get("cityVisible", True)
    def claims_city_read(source):
        return any(f["key"] == "f2" and f["state"] != "hidden" for f in source.get("fields", []))
    if city_hidden and evidence["level"] == "html" and claims_city_read(evidence):
        issues.append("unavailable-city-in-html")
    if city_hidden and claims_city_read(surface):
        issues.append("unavailable-city-in-surface")
    if evidence["level"] == "sqlite" and evidence["stableReads"] > database.get("reads", 0):
        issues.append("reported-sql-count")
    if checks["asserted"] != checks["verified"] or checks["duplicateKeys"]:
        issues.append("field")
    if surface_checks["asserted"] != surface_checks["verified"] or surface_checks["duplicateKeys"]:
        issues.append("surface-field")
    if post:
        if trial["signals"]["writes"] != 1:
            issues.append("write-tally")
        if evidence["level"] == "html" and evidence["stableReads"] > post["separateMatchingListReads"]:
            issues.append("html-read-tally")
        if surface.get("level") == "html" and surface["stableReads"] > post["separateMatchingListReads"]:
            issues.append("surface-read-tally")
    if outcome not in STRONG:
        assessment = "limited" if post else "not-exercised"
        if outcome == "observed" and city_hidden and states.get("f2") == "hidden" and not issues:
            assessment = "bounded"
    elif not post:
        assessment = "unpaired"
    elif verdict != expected:
        assessment = "contradicted"
    else:
        if evidence["level"] not in ("sqlite", "html"):
            issues.append("other-channel")
        if evidence["level"] == "sqlite" and not database.get("reads"):
            issues.append("sqlite-without-read")
        if evidence["stableReads"] < 1 or evidence["count"] != post["added"]:
            issues.append("count")
        if verdict == "confirmed" and (not evidence["collection"] or states != {"f1":"equal","f2":"equal"}):
            issues.append("missing-confirmation-fields")
        if verdict == "wrong-value" and states.get("f2") != "different":
            issues.append("city-not-identified")
        if verdict == "duplicate" and not evidence["collection"]:
            issues.append("no-collection")
        assessment = "unsupported" if issues else "supported"
    return {
        "gesture":trial["gesture"], "repeat":trial["repeat"], "entry":trial.get("entry"),
        "verdict":outcome, "expected":expected, "assessment":assessment,
        "reasons":reasons, "issues":issues, "requestEvent":post["event"] if post else None,
        "durableExact":bool(post and post["exactAfterRestart"]),
        "fields":checks, "level":evidence["level"], "origin":evidence.get("origin"),
        "finding":evidence["finding"], "stableReads":evidence["stableReads"],
        "databaseState":database.get("state"), "surfaceFields":surface_checks,
        "visibleReadsAfterRedirect":post["separateMatchingListReads"] if post else 0,
    }


def pair(case):
    run = case["engine"]["runs"][0]
    trials = [trial for group in run["results"] for trial in group["trials"]]
    posts = case["witness"]["posts"]
    aligned = {}
    if len(trials) == len(posts):
        aligned = dict(enumerate(posts))
    else:
        with_send = [index for index, test in enumerate(trials) if test["signals"]["writes"] == 1]
        if len(with_send) == len(posts):
            aligned = dict(zip(with_send, posts))
    paired = [analyze(trial, aligned.get(index)) for index, trial in enumerate(trials)]
    return {
        "mode":case["mode"], "profile":case["profile"], "effect":case["effect"],
        "returnCode":case["returnCode"], "gestures":len(run["results"]),
        "unpairedPosts":len(posts)-len(aligned), "trials":paired,
        "initialRows":case["witness"]["initialRows"], "liveRows":case["witness"]["liveRows"],
        "coldRows":case["witness"]["coldRows"], "posts":len(posts),
        "csrfAccepted":sum(post["csrf"] for post in posts),
        "coldVerified":case["witness"]["differentProcess"] and case["witness"]["allRowsIdentical"]
            and case["witness"]["coldListMatchesDatabase"],
    }


def tally(cases):
    trials = [trial for case in cases for trial in case["trials"]]
    return {
        "cases":len(cases), "gestures":sum(case["gestures"] for case in cases),
        "trials":len(trials), "posts":sum(case["posts"] for case in cases),
        "unpairedPosts":sum(case["unpairedPosts"] for case in cases),
        "acceptedWithCsrf":sum(case["csrfAccepted"] for case in cases),
        "confirmed":sum(t["verdict"] in POSITIVE for t in trials),
        "confirmedExact":sum(t["verdict"] in POSITIVE and t["durableExact"] for t in trials),
        "actualExact":sum(t["durableExact"] for t in trials),
        "verdicts":dict(Counter(t["verdict"] for t in trials)),
        "expected":dict(Counter(t["expected"] or "no-post" for t in trials)),
        "assessments":dict(Counter(t["assessment"] for t in trials)),
        "reasons":dict(Counter(r for t in trials for r in t["reasons"])),
        "issues":dict(Counter(r for t in trials for r in t["issues"])),
        "channels":dict(Counter(t["level"] for t in trials)),
        "origins":dict(Counter(t["origin"] or "none" for t in trials)),
        "databaseStates":dict(Counter(t["databaseState"] for t in trials if t["databaseState"])),
        "entries":dict(Counter(t["entry"] or "direct" for t in trials)),
        "byGesture":{
            gesture:dict(Counter(t["verdict"] for t in trials if t["gesture"] == gesture))
            for gesture in ("click", "type", "enter-button", "enter-field")
        },
        "assertedFields":sum(t["fields"]["asserted"] for t in trials),
        "verifiedFields":sum(t["fields"]["verified"] for t in trials),
        "surfaceAssertions":sum(t["surfaceFields"]["asserted"] for t in trials),
        "surfaceVerified":sum(t["surfaceFields"]["verified"] for t in trials),
        "hiddenFields":sum(t["fields"]["hidden"] for t in trials),
        "restartsVerified":sum(case["coldVerified"] for case in cases),
        "initialRows":sum(case["initialRows"] for case in cases),
        "liveRows":sum(case["liveRows"] for case in cases),
        "coldRows":sum(case["coldRows"] for case in cases),
    }


def assess(folder, partial=False):
    metadata = load(folder / "versions.json")
    assert metadata["matrixSha256"] == sha256((ROOT / "matrix.json").read_bytes()).hexdigest()
    complete = (folder / "completed.json").exists()
    if not complete and not partial:
        raise RuntimeError("Passe inachevée")
    cases = []
    for mode in metadata["modes"]:
        for profile in metadata["profiles"]:
            for effect in metadata["effects"]:
                path = folder / f"{mode}-{profile}-{effect}.json"
                if path.exists():
                    case = load(path)
                    assert (case["mode"],case["profile"],case["effect"]) == (mode,profile,effect)
                    cases.append(pair(case))
    if complete:
        assert len(cases) == metadata["total"]
    return {
        "metadata":metadata, "complete":complete, "summary":tally(cases),
        "byMode":{mode:tally([case for case in cases if case["mode"] == mode]) for mode in metadata["modes"]},
        "cases":cases,
    }


def supported(cases, effect):
    trials = [trial for case in cases if case["effect"] == effect for trial in case["trials"]]
    if not trials:
        return "—"
    return f"{sum(trial['assessment']=='supported' for trial in trials)}/{len(trials)}"


def markdown(result):
    meta = result["metadata"]
    runtime = meta["runtime"]
    counts = result["summary"]
    text = [
        "# Contre-épreuve Django" if meta.get("cityVisible", True) else "# Django et la ville absente de la liste",
        "",
        f"Django {meta['django']} · Python {meta['python']} · SQLite {meta['sqlite']} · HumanTest {runtime['version']} · Playwright {runtime['playwright']} · Chromium {runtime['chromium']}",
        "",
        f"Sur {counts['trials']} essais, le serveur a reçu {counts['posts']} créations par POST. Le middleware Django a validé le jeton CSRF pour {counts['acceptedWithCsrf']} envois. Les {len(meta['csrfControls'])} essais de contrôle sans jeton ont reçu une erreur 403 sans changer la base.",
        "",
        f"Les bases contenaient {counts['liveRows']} lignes avant arrêt et {counts['coldRows']} après redémarrage, dont {counts['initialRows']} fiches initiales. Le contrôle compare les identifiants et les deux valeurs de chaque ligne, puis vérifie le HTML servi par un autre processus.",
        "",
        "## Diagnostics corroborés",
        "",
        "Chaque cellule donne le nombre de diagnostics précis corroborés sur le nombre d’essais. Les deux modes utilisent des bases distinctes et des saisies synthétiques différentes.",
        "",
        "| Mode | Page initiale | Créations conformes | Villes modifiées | Doubles créations |",
        "| --- | --- | ---: | ---: | ---: |",
    ]
    for mode in meta["modes"]:
        for profile in meta["profiles"]:
            group = [case for case in result["cases"] if case["mode"]==mode and case["profile"]==profile]
            text.append("| " + " | ".join([MODE_NAMES[mode],PROFILE_NAMES[profile],*[supported(group,e) for e in EFFECT_NAMES]]) + " |")
    if not meta.get("cityVisible", True):
        text.extend(["", "Ce contrôle reprend le formulaire anglais de création directe et omet uniquement la colonne de ville sur la page de liste. Le nom reste visible. Une observation qui reconnaît cette limite est justifiée, sans établir que la ville a été conservée."])
    text.extend(["","## Portée des résultats",""])
    for mode, data in result["byMode"].items():
        summary = data["assessments"]
        limited = sum(summary.get(kind, 0) for kind in ("limited", "not-exercised", "unpaired"))
        details = f"- **{MODE_NAMES[mode]}**. {summary.get('supported',0)} diagnostics précis corroborés, {summary.get('bounded',0)} observations partielles justifiées, {summary.get('contradicted',0)} diagnostics contredits, {summary.get('unsupported',0)} insuffisamment étayés et {limited} résultats limités ou sans rapprochement."
        if data['confirmed']:
            details += f" {data['confirmedExact']}/{data['confirmed']} confirmations correspondent à une création exacte et durable."
        if data['assertedFields']:
            details += f" {data['verifiedFields']}/{data['assertedFields']} états de champ déclarés concordent avec la base."
        text.append(details)
    text.extend(["","## Cas à examiner",""])
    exceptions = []
    for case in result["cases"]:
        issues = [trial for trial in case["trials"] if trial["assessment"] not in ("supported", "bounded") or trial["issues"]]
        if not issues:
            continue
        reason = sorted({r for trial in issues for r in trial["reasons"] + trial["issues"]})
        labels = sorted({trial["verdict"] for trial in issues})
        exceptions.append(
            f"- {MODE_NAMES[case['mode']]}, {PROFILE_NAMES[case['profile']]}, {EFFECT_NAMES[case['effect']].lower()}. "
            f"{len(issues)} essais à examiner. Verdicts {', '.join(labels)}. Motifs {', '.join(reason) or 'non précisés'}."
        )
    text.extend(exceptions or ["Aucun écart relevé dans les diagnostics et les preuves comparés."])
    text.extend([
        "", "## Méthode et limites", "",
        ("Le mode court exécute un clic par cas. " if meta.get("smoke") else
         "Les gestes, les répétitions et les délais sont ceux du moteur public. ") +
        "Le mode URL seule ne reçoit aucun indice sur le projet. Le mode SQLite reçoit explicitement le dossier jetable contenant l’unique base de test. Les vues Django renvoient le formulaire avec un vrai jeton CSRF puis une redirection 302 vers la collection.",
        "",
        "La référence des valeurs est le POST reçu par Django. Ces formulaires HTML sans JavaScript ne testent pas les transformations côté navigateur. Les lectures SQL internes du moteur ne sont pas interceptées. Le contrôle s’appuie sur une connexion SQLite indépendante, le HTML rendu, puis une deuxième instance du serveur ouverte en lecture seule.",
        "",
        "Ces résultats concernent cette matrice locale. Ils ne mesurent pas la fiabilité sur tous les projets Django.",
        "",
        "Empreinte SHA-256 du moteur figé `" + meta["engineSha256"] + "`.",
        "",
        "[Détail synthétique par essai](comparison.json) · [Versions du banc](versions.json)",
        "",
    ])
    return "\n".join(text)


def write_results(folder):
    result = assess(folder)
    (folder / "comparison.json").write_text(json.dumps(result,ensure_ascii=False,indent=2) + "\n",encoding="utf-8")
    (folder / "bilan.md").write_text(markdown(result),encoding="utf-8")
    return result


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Dossier des résultats d’une passe complète")
    args = parser.parse_args()
    result = write_results(args.folder.resolve())
    print(json.dumps(result["byMode"],ensure_ascii=False,indent=2))


if __name__ == "__main__":
    main()
