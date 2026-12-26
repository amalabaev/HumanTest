"""Assemble and verify local HumanTest distributions with the standard library.

The two portable ZIPs are reproducible from a given source tree. The optional
demonstration kit contains timestamps and measurements from an actual run.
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
PROJECT_FILES = {
    ".gitattributes", ".gitignore", ".prettierrc.json", ".prettierignore",
    "README.md", "README.en.md", "CHANGELOG.md", "package.json", "package-lock.json",
    "tsconfig.json", "LICENSE", "PRIVACY.md", "README.fr.md", "plugin.json",
    ".claude-plugin/plugin.json", ".claude-plugin/marketplace.json",
    ".github/ISSUE_TEMPLATE/bug_report.md",
    "docs/media/humantest.gif", "docs/media/social.png",
}
PROJECT_DIRS = ["benchmarks", "demo", "docs", "src", "tests", "tools"]
IGNORE = {
    "node_modules", "node-compile-cache", "__pycache__", ".git", ".cache", "artifacts",
    "test-results", "playwright-report", ".humantest", "dist", "coverage", ".venv", "venv",
    ".ht-convention-runtime",
}
SUFFIXES = {".md", ".ts", ".js", ".cjs", ".mjs", ".css", ".svg", ".py", ".html", ".json"}
BANNED = re.compile(
    r"(?:^|/)(?:\.env(?:\..*)?|checkpoint(?:\.private)?\.json|storageState\.json|"
    r"report\.json|comparison\.json|instance\.json|credentials(?:\..*)?|.*\.(?:sqlite3?|db|log|pem|key|zip|har|jsonl))$",
    re.IGNORECASE,
)
PRIVATE_PATH = re.compile(rb"(?:[a-zA-Z]:[\\/]+(?:Skills|Users)[\\/]|/Users/[^/]+/\.codex/)")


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
    for name, file in project.items():
        if PRIVATE_PATH.search(file.read_bytes()):
            fail(f"Local absolute path in {name}")
    return skill, project


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def pack(output: Path, prefix: str, entries: dict[str, Path]) -> None:
    expected = {}
    portable_names = set()
    with ZipFile(output, mode="x", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for name, path in sorted(entries.items()):
            key = f"{prefix}/{name}"
            if (not name or any(part in ("", ".", "..") for part in key.split("/"))
                    or re.search(r"[\\:\x00-\x1f]", key) or key.casefold() in portable_names):
                fail(f"Invalid archive name: {key}")
            portable_names.add(key.casefold())
            entry = ZipInfo(key, date_time=(2020, 1, 1, 0, 0, 0))
            entry.create_system = 3
            mode = 0o755 if path.name in ("install.cjs", "humantest.cjs") else 0o644
            entry.external_attr = (stat.S_IFREG | mode) << 16
            data = path.read_bytes()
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


def release(destination: Path, lab: Path | None) -> None:
    if not re.fullmatch(r"\d+\.\d+\.\d+", VERSION):
        fail("Unexpected package version")
    target = destination / NAME
    kit = destination / f"{NAME}-kit.zip"
    if destination == ROOT or ROOT in destination.parents:
        fail("Choose a destination outside the source tree.")
    if any(p.exists() or p.is_symlink() for p in (target,kit,kit.with_suffix(".sha256"))):
        fail("Release already present. Existing files are preserved.")
    skill, project = select()
    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination, prefix=".humantest-") as temporary:
        stage = Path(temporary) / NAME
        stage.mkdir()
        binary = stage / f"{NAME}-skill.zip"
        sources = stage / f"{NAME}-source.zip"
        pack(binary, "humantest", skill)
        pack(sources, "HumanTest", project)
        checksums(stage / "SHA256SUMS.txt", [binary, sources])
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
    args = parser.parse_args()
    release(args.out.resolve(), args.lab.resolve() if args.lab else None)
