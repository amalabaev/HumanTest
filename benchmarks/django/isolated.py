"""Démarrage et arrêt contrôlés des seules instances locales de l’étude."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parent
OPENER = build_opener(ProxyHandler({}))


def environment():
    env = dict(os.environ)
    for key in tuple(env):
        if key.startswith("HUMANTEST_") and key != "HUMANTEST_HOME":
            del env[key]
    env.update({
        "PYTHONUTF8": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "npm_config_offline": "true",
        "npm_config_update_notifier": "false",
    })
    if env.get("HUMANTEST_HOME"):
        env["HUMANTEST_HOME"] = str(Path(env["HUMANTEST_HOME"]).expanduser().resolve())
    return env


@contextmanager
def server(profile, effect, folder, cold=False, hide_city=False):
    project = folder / "project"
    project.mkdir(exist_ok=True, parents=True)
    database = project / "test.sqlite3"
    trace = folder / ("restart.jsonl" if cold else "live.jsonl")
    args = [sys.executable, str(ROOT / "server.py"), profile, effect, str(database), str(trace)]
    if cold:
        args.append("--cold")
    if hide_city:
        args.append("--hide-city")
    child = subprocess.Popen(
        args, cwd=ROOT, env=environment(), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, encoding="utf-8",
    )
    try:
        first = child.stdout.readline()
        if not first:
            raise RuntimeError(child.stderr.read())
        config = json.loads(first)
        # A Windows venv can launch the interpreter via a separate shim.
        assert isinstance(config["pid"], int) and config["pid"] > 0
        assert config["entry"].startswith("http://127.0.0.1:")
        assert config["list"].startswith("http://127.0.0.1:")
        yield config, database
    finally:
        try:
            output, errors = child.communicate("stop\n", timeout=15)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
            raise
        if child.returncode:
            raise RuntimeError(errors or output or f"Serveur interrompu ({child.returncode})")


def cli(bundle, *args, timeout=150):
    result = subprocess.run(
        ["node", str(bundle), *args],
        cwd=bundle.parent, env=environment(), capture_output=True,
        text=True, encoding="utf-8", timeout=timeout,
    )
    try:
        return result.returncode, json.loads(result.stdout or result.stderr)
    except json.JSONDecodeError as error:
        raise RuntimeError((result.stderr or result.stdout)[:500]) from error


def journal(file):
    return [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines()] if file.exists() else []
