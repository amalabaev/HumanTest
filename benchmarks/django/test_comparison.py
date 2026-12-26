import unittest

from compare import analyze
from witness import rendered


def sample(outcome="confirmed", states=("equal", "equal"), count=1):
    return {
        "gesture": "click", "repeat": 1, "outcome": outcome,
        "signals": {"writes": 1},
        "evidence": {
            "level": "html", "origin": "navigation", "finding": "match", "stableReads": 2,
            "collection": True, "count": count,
            "fields": [{"key": f"f{i}", "state": s} for i, s in enumerate(states, start=1)],
        },
    }


def actual(label="confirmed"):
    fields = ["equal", "different" if label == "wrong-value" else "equal"]
    count = 2 if label == "duplicate" else 1
    return {
        "expected": label, "event": 3, "added": count, "fieldStates": [fields] * count,
        "separateMatchingListReads": 3, "exactAfterRestart": label == "confirmed",
    }


class Checks(unittest.TestCase):
    def test_html_escaping(self):
        table = b"<table><tr><th>Nom</th><th>Ville</th></tr><tr><td>A &amp; B</td><td>Lyon</td></tr></table>"
        card = b"<article><h2>A &amp; B</h2><dl><dt>Ville</dt><dd>Lyon</dd></dl></article>"
        expected = [{"name": "A & B", "city": "Lyon"}]
        self.assertEqual(rendered(table), expected)
        self.assertEqual(rendered(card), expected)
        compact = b"<table><tr><td>A &amp; B</td></tr></table>"
        self.assertEqual(rendered(compact, hide_city=True), [{"name": "A & B"}])
        with self.assertRaises(ValueError):
            rendered(compact)

    def test_positive(self):
        self.assertEqual(analyze(sample(), actual())["assessment"], "supported")
        for label in ("wrong-value", "duplicate"):
            self.assertEqual(analyze(sample(), actual(label))["assessment"], "contradicted")

    def test_field(self):
        verdict = sample("wrong-value", ("equal", "different"))
        self.assertEqual(analyze(verdict, actual("wrong-value"))["assessment"], "supported")
        incorrect = sample("wrong-value", ("different", "equal"))
        self.assertEqual(analyze(incorrect, actual("wrong-value"))["assessment"], "unsupported")

    def test_duplicate(self):
        self.assertEqual(analyze(sample("duplicate", count=2), actual("duplicate"))["assessment"], "supported")
        self.assertEqual(analyze(sample("duplicate"), actual("duplicate"))["assessment"], "unsupported")

    def test_channel(self):
        evidence = sample()
        evidence["evidence"]["stableReads"] = 8
        self.assertEqual(analyze(evidence, actual())["assessment"], "unsupported")
        evidence["evidence"]["level"] = "sqlite"
        self.assertEqual(analyze(evidence, actual())["assessment"], "unsupported")
        evidence["database"] = {"reads": 10}
        self.assertEqual(analyze(evidence, actual())["assessment"], "supported")

    def test_abstention(self):
        self.assertEqual(analyze(sample("observed"), actual())["assessment"], "limited")
        self.assertEqual(analyze(sample("inconclusive"), None)["assessment"], "not-exercised")

    def test_unobservable_city(self):
        truth = {**actual(), "cityVisible": False}
        cautious = sample("observed", ("equal", "hidden"))
        self.assertEqual(analyze(cautious, truth)["assessment"], "bounded")
        self.assertEqual(analyze(sample(), truth)["assessment"], "unsupported")
        database = sample()
        database["evidence"]["level"] = "sqlite"
        database["database"] = {"reads": 3, "surface": cautious["evidence"]}
        self.assertEqual(analyze(database, truth)["assessment"], "supported")


if __name__ == "__main__":
    unittest.main()
