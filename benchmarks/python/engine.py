"""Invoke the public CLI with a directory as the only application target."""

import json
import os
from pathlib import Path
import subprocess


def invoke(bundle, *args):
    env = {key:value for key,value in os.environ.items()
           if not key.startswith("HUMANTEST_") or key == "HUMANTEST_HOME"}
    if env.get("HUMANTEST_HOME"):
        env["HUMANTEST_HOME"] = str(Path(env["HUMANTEST_HOME"]).expanduser().resolve())
    result = subprocess.run(
        ["node", str(bundle), *[str(argument) for argument in args], "--json"],
        cwd=bundle.parent, env=env, text=True, encoding="utf-8", capture_output=True, timeout=180,
    )
    try:
        data = json.loads(result.stdout or result.stderr)
    except json.JSONDecodeError:
        raise RuntimeError(f"Réponse non JSON de la CLI, code {result.returncode}") from None
    if data.get("ok") is False:
        raise RuntimeError(f"Erreur CLI {data.get('error', 'unknown')}")
    return result.returncode, data


def check(bundle, project, output, smoke):
    short = ["--gestures", "click", "--repeats", "1"] if smoke else []
    return invoke(bundle, "check", project, "--test-data", "--checkpoint", "--out", output, *short)


def reread(bundle, project, output):
    return invoke(bundle, "recheck", project, "--from", output, "--sqlite", "--no-save")
