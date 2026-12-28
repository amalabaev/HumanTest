"""Assemble and verify local HumanTest distributions with the standard library.

The portable ZIPs are reproducible from the same inputs. Run npm run build:mcp
before using --mcp. The optional demonstration kit contains timestamps and
measurements from an actual run.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
from typing import Mapping
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
NAME = f"HumanTest-{VERSION}"
SKILL = ROOT / "skills" / "humantest"
MANIFEST = {
    "SKILL.md", "agents/openai.yaml", "assets/humantest.svg",
    "references/discovery.md", "references/persistence.md", "references/playwright.md",
    "scripts/humantest.cjs", "scripts/install.cjs", "scripts/service.cjs", "scripts/example.cjs", "scripts/THIRD-PARTY.txt",
}
MCP_BUILD = ("mcp-local.cjs", "humantest.cjs", "service.cjs", "THIRD-PARTY.txt", "MCP-NOTICES.txt")
MCP_DOCS = ("LICENSE", "docs/mcp-local.md", "docs/mcp-local.en.md")
MCP_CONFIG = {
    "mcpServers": {
        "humantest-local": {
            "command": "node",
            "args": ["/absolute/path/to/mcp-local.cjs", "--project", "/absolute/path/to/test-project"],
        }
    }
}
MCP_README = f"""# HumanTest {VERSION} · MCP local / Local MCP

[Guide en français](docs/mcp-local.md) · [English guide](docs/mcp-local.en.md)

## Français

Décompresse l’archive et garde ses fichiers ensemble. Depuis ce dossier, utilise
Node.js 22.13 ou plus récent avec npm. La préparation peut télécharger Playwright
Core et Chromium.

```sh
node humantest.cjs setup
node humantest.cjs doctor
node mcp-local.cjs --help
```

Démarre ton application de test. Si ton client accepte le format `mcpServers`,
copie l’entrée de [mcp.example.json](mcp.example.json) en remplaçant les deux
chemins absolus. Demande à l’assistant d’appeler `plan_form_check`.
Cette configuration prépare un plan privé sans soumettre le formulaire.
Réserve les écritures à une application jetable. Les fiches créées y restent.

## English

Extract the archive and keep its files together. Run the three commands above
from this folder using Node.js 22.13 or later and npm. Setup may download
Playwright Core and Chromium.

Start your test app. If your client accepts the `mcpServers` format, copy the
entry from [mcp.example.json](mcp.example.json) and replace both absolute paths.
Ask your assistant to call `plan_form_check`. This configuration saves a private
plan without submitting the form. Only enable writes on a disposable app.
Test records remain in the app.
"""
PROJECT_FILES = {
    ".gitattributes", ".gitignore", ".prettierrc.json", ".prettierignore",
    "README.md", "README.en.md", "CHANGELOG.md", "package.json", "package-lock.json",
    "tsconfig.json", "LICENSE", "PRIVACY.md", "README.fr.md", "plugin.json",
    ".claude-plugin/plugin.json", ".claude-plugin/marketplace.json", ".claude-plugin/icon.png",
    ".dockerignore", "Dockerfile", "glama.json",
    ".github/ISSUE_TEMPLATE/bug_report.md",
    "docs/media/humantest.gif", "docs/media/social.png", "docs/media/humantest-mcp.mp4",
    "docs/media/humantest-mcp.fr.vtt", "docs/media/humantest-mcp.en.vtt",
}
PROJECT_DIRS = ["benchmarks", "demo", "distribution", "docs", "src", "tests", "tools"]
PUBLIC_EXAMPLES = {
    "distribution/examples/library-before.json",
    "distribution/examples/library-after.json",
    "distribution/examples/library-reduced.json",
    "distribution/examples/directory-500.json",
}
PUBLIC_TEMPLATES = {
    "distribution/openai/settings.draft.json": {"stage": "draft", "mcpURL": ""},
    "distribution/openai/settings.review.json": {
        "stage": "review", "mcpURL": "", "privacyPolicyURL": "", "termsOfServiceURL": "",
        "demoRecordingURL": "", "examplesBaseURL": "",
    },
}
IGNORE = {
    "node_modules", "node-compile-cache", "__pycache__", ".git", ".cache", "artifacts",
    "test-results", "playwright-report", ".humantest", "dist", "coverage", ".venv", "venv",
    ".ht-convention-runtime",
}
SUFFIXES = {".md", ".ts", ".js", ".cjs", ".mjs", ".css", ".svg", ".py", ".html", ".json"}
BANNED = re.compile(
    r"(?:^|/)(?:\.env(?:\..*)?|checkpoint\.json|.*\.private\.json|storageState\.json|"
    r"report\.json|recheck\.json|comparison\.json|instance\.json|credentials(?:\..*)?|"
    r".*\.(?:sqlite3?|db|log|pem|key|zip|har|jsonl))$",
    re.IGNORECASE,
)
PRIVATE_PATH = re.compile(
    rb"(?:[a-z]:[\\/]+(?:Skills|Users)[\\/]|/(?:Users|home)/[^/]+/\.codex/)", re.IGNORECASE,
)


def fail(message: str) -> None:
    raise SystemExit(message)


def members(root: Path) -> list[Path]:
    out = []
    for base, dirs, files in os.walk(root, followlinks=False):
        folder = Path(base)
        dirs[:] = sorted(d for d in dirs if d not in IGNORE)
        for d in dirs:
            child = folder / d
            if child.is_symlink() or child.resolve() != child:
                fail(f"Unreviewed directory link: {child}")
        for file in sorted(files):
            path = folder / file
            if not path.is_file() or path.is_symlink() or path.resolve() != path:
                fail(f"Non-regular file: {path}")
            if path.stat().st_size > 4 * 1024 * 1024:
                fail(f"Oversize entry: {path}")
            out.append(path)
    return out


def validate_distribution(project: Mapping[str, Path]) -> None:
    """Keep local settings and arbitrary exports out of the source ZIP."""
    def unique(items: list[tuple[str, object]]) -> dict[str, object]:
        result = dict(items)
        if len(result) != len(items):
            raise ValueError("Duplicate key in template")
        return result

    found = {name for name in project if name.startswith("distribution/") and name.lower().endswith(".json")}
    if found != (PUBLIC_EXAMPLES | PUBLIC_TEMPLATES.keys()):
        fail("Unexpected distribution JSON files. Keep local settings and exports outside the project.")
    for name, expected in PUBLIC_TEMPLATES.items():
        try:
            actual = json.loads(project[name].read_bytes(), object_pairs_hook=unique)
        except (ValueError, RecursionError):
            actual = None
        if actual != expected:
            fail(f"Use the empty public template for {name}.")


def select() -> tuple[dict[str, Path], dict[str, Path]]:
    skill = {p.relative_to(SKILL).as_posix(): p for p in members(SKILL)}
    if set(skill) != MANIFEST:
        fail(f"Unexpected change in the portable manifest: {set(skill) ^ MANIFEST}")
    compiled = (SKILL / "scripts/humantest.cjs").read_bytes()
    if f"HumanTest {VERSION} |".encode() not in compiled[:180]:
        fail("Bundle and package version disagree. Run npm run build.")
    if (SKILL / "scripts/service.cjs").read_bytes() != (ROOT / "demo/restart/service.cjs").read_bytes():
        fail("Restart demo and source disagree. Run npm run build.")
    project = {name: ROOT / name for name in PROJECT_FILES}
    for name, path in project.items():
        if not path.is_file() or path.is_symlink():
            fail(f"Missing source file: {name}")
    for name in PROJECT_DIRS:
        for p in members(ROOT / name):
            key = p.relative_to(ROOT).as_posix()
            if BANNED.search(key) or (key not in PROJECT_FILES and p.suffix.lower() not in SUFFIXES and p.name not in (".gitattributes", "requirements.txt")):
                fail(f"Unreviewed source file: {key}")
            project[key] = p
    project.update({f"skills/humantest/{key}": value for key, value in skill.items()})
    validate_distribution(project)
    for name, file in project.items():
        if PRIVATE_PATH.search(file.read_bytes()):
            fail(f"Local absolute path in {name}")
    return skill, project


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def select_mcp(project: Mapping[str, Path]) -> dict[str, bytes]:
    """Freeze only the reviewed, local files. Never traverse the build directory."""
    files = {
        "README.md": MCP_README.encode(),
        "mcp.example.json": (json.dumps(MCP_CONFIG, indent=2) + "\n").encode(),
    }
    for name in (*MCP_BUILD, *MCP_DOCS):
        if name in MCP_BUILD:
            path = ROOT / "artifacts" / "mcp" / name
        else:
            if name not in project:
                fail(f"Missing local MCP documentation: {name}")
            path = project[name]
        if not path.is_file() or path.is_symlink() or path.resolve() != path:
            fail(f"Missing or linked local MCP file: {name}. Run npm run build:mcp.")
        if not 0 < path.stat().st_size <= 4 * 1024 * 1024:
            fail(f"Invalid local MCP file size: {name}")
        files[name] = path.read_bytes()
        if PRIVATE_PATH.search(files[name]):
            fail(f"Local absolute path in {name}")

    lock = json.loads(project["package-lock.json"].read_bytes())
    if lock.get("version") != VERSION or lock["packages"][""].get("version") != VERSION:
        fail("Package and lockfile versions disagree.")
    for name in ("plugin.json", ".claude-plugin/plugin.json"):
        if json.loads(project[name].read_bytes()).get("version") != VERSION:
            fail(f"Package and {name} versions disagree.")
    if f"export const VERSION = '{VERSION}';".encode() not in project["src/core/types.ts"].read_bytes():
        fail("Package and runner versions disagree.")

    # build-mcp.cjs normalizes the CLI, demo and notices to LF.
    for name in ("humantest.cjs", "service.cjs", "THIRD-PARTY.txt"):
        original = project[f"skills/humantest/scripts/{name}"].read_bytes()
        if files[name] != original.replace(b"\r\n", b"\n"):
            fail(f"Mismatched {name}. Run npm run build:mcp.")
    server = files["mcp-local.cjs"]
    banner = f"#!/usr/bin/env node\n// HumanTest {VERSION} · See MCP-NOTICES.txt\n"
    tools = (b"plan_form_check", b"start_form_check", b"get_check_result", b"recheck_records")
    if not server.startswith(banner.encode()) or not all(tool in server for tool in tools):
        fail("Wrong local MCP server or version. Run npm run build:mcp.")
    notices = files["MCP-NOTICES.txt"]
    if not notices.startswith(f"HumanTest {VERSION}\n\n".encode() + files["LICENSE"].replace(b"\r\n", b"\n")):
        fail("Missing or mismatched local MCP license. Run npm run build:mcp.")
    for package in ("@modelcontextprotocol/core", "@modelcontextprotocol/server", "@opentelemetry/api", "zod"):
        dependency = lock["packages"][f"node_modules/{package}"]
        notice = f"\n{package} {dependency['version']} · {dependency['license']}\n"
        if notice.encode() not in notices:
            fail(f"Missing or mismatched notice for {package}. Run npm run build:mcp.")
    return files


def pack(output: Path, prefix: str, entries: Mapping[str, Path | bytes]) -> None:
    expected = {}
    portable_names = set()
    with ZipFile(output, mode="x", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for name, source in sorted(entries.items()):
            key = f"{prefix}/{name}"
            if (not name or any(part in ("", ".", "..") for part in key.split("/"))
                    or re.search(r"[\\:\x00-\x1f]", key) or key.casefold() in portable_names):
                fail(f"Invalid archive name: {key}")
            portable_names.add(key.casefold())
            entry = ZipInfo(key, date_time=(2020, 1, 1, 0, 0, 0))
            entry.create_system = 3
            mode = 0o755 if Path(name).name in ("install.cjs", "humantest.cjs", "mcp-local.cjs") else 0o644
            entry.external_attr = (stat.S_IFREG | mode) << 16
            data = source if isinstance(source, bytes) else source.read_bytes()
            expected[key] = hashlib.sha256(data).digest()
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(output) as check:
        if check.testzip() is not None or check.namelist() != list(expected):
            fail(f"Invalid archive: {output.name}")
        for key, wanted in expected.items():
            if hashlib.sha256(check.read(key)).digest() != wanted:
                fail(f"Verification failed: {key}")
    print(f"{output.name}  {len(expected)} files  {output.stat().st_size:,} bytes  {digest(output)}")


def checksums(path: Path, files: list[Path]) -> None:
    content = "".join(f"{digest(f)}  {f.name}\n" for f in files)
    with path.open("x", encoding="ascii", newline="\n") as out:
        out.write(content)


def release(destination: Path, lab: Path | None, mcp: bool = False) -> None:
    if not re.fullmatch(r"\d+\.\d+\.\d+", VERSION):
        fail("Unexpected package version")
    target = destination / NAME
    kit = destination / f"{NAME}-kit.zip"
    if destination == ROOT or ROOT in destination.parents:
        fail("Choose a destination outside the source tree.")
    if any(p.exists() or p.is_symlink() for p in (target,kit,kit.with_suffix(".sha256"))):
        fail("Release already present. Existing files are preserved.")
    skill, project = select()
    local = select_mcp(project) if mcp else None
    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination, prefix=".humantest-") as temporary:
        stage = Path(temporary) / NAME
        stage.mkdir()
        binary = stage / f"{NAME}-skill.zip"
        sources = stage / f"{NAME}-source.zip"
        pack(binary, "humantest", skill)
        # HumanTest/ and humantest/ merge on case-insensitive filesystems.
        # Every download must extract to its own top-level directory.
        pack(sources, sources.stem, project)
        archives = [binary, sources]
        if local:
            server = stage / f"{NAME}-mcp-local.zip"
            pack(server, server.stem, local)
            archives.append(server)
        checksums(stage / "SHA256SUMS.txt", archives)
        if lab:
            command = shutil.which("node")
            if not command:
                fail("Node.js missing")
            subprocess.run(
                [command, str(ROOT / "tools" / "showcase.cjs"), str(lab), str(stage)],
                check=True, cwd=ROOT,
            )
            if not (stage / "index.html").is_file():
                fail("Missing gallery")
            staged_zip = stage.parent / kit.name
            pack(staged_zip, NAME, {p.relative_to(stage).as_posix(): p for p in members(stage)})
            checksums(staged_zip.with_suffix(".sha256"), [staged_zip])
        stage.rename(target)
        if lab:
            staged_zip.rename(kit)
            staged_zip.with_suffix(".sha256").rename(kit.with_suffix(".sha256"))
    print(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path, help="parent for a new versioned release folder")
    parser.add_argument("--lab", type=Path, help="optional directory containing matching gallery measurements")
    parser.add_argument("--mcp", action="store_true", help="include the local stdio server from npm run build:mcp")
    args = parser.parse_args()
    release(args.out.resolve(), args.lab.resolve() if args.lab else None, args.mcp)
