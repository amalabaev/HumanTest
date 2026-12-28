"""Build the local MCPB and its public Registry record, without publishing."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import stat
import struct
import sys
from zipfile import ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import release


VERSION = "0.3.0"
TAG = "v0.3.0-beta.1"
FILENAME = f"HumanTest-{VERSION}-mcp-local.mcpb"
OUTPUT = ROOT / "artifacts" / "registry"
REPO = "https://github.com/amalabaev/HumanTest"
GUIDE = REPO + "/blob/main/distribution/registry/README.md"
TITLE = "HumanTest Local"
DESCRIPTION = "Check saved form values, missing fields and duplicates across click and Enter on local test apps."
TOOLS = {
    "plan_form_check": "Inspect a form and save a private ten-minute plan without submitting.",
    "start_form_check": "Create synthetic records once per plan when the operator has enabled submissions.",
    "get_check_result": "Read progress and results for a local run.",
    "recheck_records": "Read the same records again without submitting the form.",
}


def json_bytes(value: dict) -> bytes:
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode()


def manifest() -> dict:
    return {
        "manifest_version": "0.3",
        "name": "humantest-local",
        "display_name": TITLE,
        "version": VERSION,
        "description": DESCRIPTION,
        "long_description": (
            "Choose a trusted, disposable project and start the app yourself. Prepare Playwright and "
            "Chromium separately using the setup instructions. HumanTest compares intended values "
            "with independently retrieved records. Submissions and SQLite access are off by default. "
            "Plans and reports stay on this computer. Your assistant receives summaries and local IDs."
        ),
        "author": {"name": "amalabaev", "url": "https://github.com/amalabaev"},
        "homepage": REPO,
        "repository": {"type": "git", "url": REPO},
        "documentation": GUIDE,
        "support": REPO + "/issues",
        "privacy_policies": [REPO + "/blob/main/PRIVACY.md"],
        "icon": "icon.png",
        "license": "MIT",
        "keywords": ["playwright", "form-testing", "regression-testing", "sqlite"],
        "compatibility": {
            "platforms": ["darwin", "linux", "win32"],
            "runtimes": {"node": ">=22.13.0"},
        },
        "server": {
            "type": "node",
            "entry_point": "launch.cjs",
            "mcp_config": {
                "command": "node",
                "args": [
                    "${__dirname}/launch.cjs",
                    "${user_config.project}",
                    "${user_config.url}",
                    "${user_config.allow_test_data}",
                    "${user_config.allow_test_sqlite}",
                ],
            },
        },
        "user_config": {
            "project": {
                "type": "directory", "required": True,
                "title": "Disposable test project",
                "description": "Select one trusted project directory for local source discovery.",
            },
            "url": {
                "type": "string", "default": "auto",
                "title": "Form URL",
                "description": "Use auto for discovery or set a loopback URL such as http://127.0.0.1:3000/new.",
            },
            "allow_test_data": {
                "type": "boolean", "default": False,
                "title": "Allow synthetic submissions",
                "description": "Enable writes for every plan on this server. Records remain in the test app.",
            },
            "allow_test_sqlite": {
                "type": "boolean", "default": False,
                "title": "Allow test SQLite reads",
                "description": "Allow explicit readback from one identified test database inside this project.",
            },
        },
        "tools": [{"name": name, "description": note} for name, note in TOOLS.items()],
    }


def server_record(digest: str) -> dict:
    return {
        "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
        "name": "io.github.amalabaev/humantest",
        "title": TITLE,
        "description": DESCRIPTION,
        "version": VERSION,
        "repository": {"url": REPO, "source": "github"},
        "websiteUrl": GUIDE,
        "icons": [{
            "src": "https://raw.githubusercontent.com/amalabaev/HumanTest/main/.claude-plugin/icon.png",
            "mimeType": "image/png",
            "sizes": ["1024x1024"],
        }],
        "packages": [{
            "registryType": "mcpb",
            "identifier": f"{REPO}/releases/download/{TAG}/{FILENAME}",
            "fileSha256": digest,
            "transport": {"type": "stdio"},
        }],
    }


def read(path: Path) -> bytes:
    if not path.is_file() or path.resolve() != path or path.is_symlink():
        raise SystemExit(f"Missing or linked bundle input: {path.name}")
    return path.read_bytes()


def files() -> dict[str, bytes]:
    if release.VERSION != VERSION:
        raise SystemExit("Check the registry version, release tag and asset name before packaging.")
    # Reuse the ZIP's compiled runner and third-party notice checks. Never walk
    # the artifact folder, which may also contain a worker and local settings.
    inputs = (*release.MCP_DOCS, "package-lock.json", "plugin.json", ".claude-plugin/plugin.json",
              "src/core/types.ts", *(f"skills/humantest/scripts/{name}" for name in
                                     ("humantest.cjs", "service.cjs", "THIRD-PARTY.txt")))
    local = release.select_mcp({name: ROOT / name for name in inputs})
    icon = read(ROOT / ".claude-plugin" / "icon.png")
    if (not icon.startswith(b"\x89PNG\r\n\x1a\n") or icon[12:16] != b"IHDR"
            or icon[16:24] != struct.pack(">II", 1024, 1024)):
        raise SystemExit("Expected a 1024 x 1024 PNG.")
    return {
        "manifest.json": json_bytes(manifest()),
        "launch.cjs": read(HERE / "launch.cjs").replace(b"\r\n", b"\n"),
        "icon.png": icon,
        "LICENSE": local["LICENSE"].replace(b"\r\n", b"\n"),
        "README.md": read(HERE / "INSTALL.md").replace(b"\r\n", b"\n"),
        **{name: local[name] for name in release.MCP_BUILD},
    }


def build() -> dict[str, bytes]:
    # STORE keeps this small archive byte-stable across zlib versions.
    stream = io.BytesIO()
    with ZipFile(stream, "w") as archive:
        for name, data in sorted(files().items()):
            if not data or len(data) > 4 * 1024 * 1024 or release.PRIVATE_PATH.search(data):
                raise SystemExit(f"Invalid bundle input: {name}")
            entry = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(entry, data)
    data = stream.getvalue()
    digest = hashlib.sha256(data).hexdigest()
    return {
        FILENAME: data,
        FILENAME + ".sha256": f"{digest}  {FILENAME}\n".encode(),
        "server.json": json_bytes(server_record(digest)),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Check existing files without writing.")
    args = parser.parse_args()
    if OUTPUT.resolve() != OUTPUT or OUTPUT.is_symlink():
        raise SystemExit("Refusing a linked output directory.")
    items = build()
    if not args.verify:
        OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, data in items.items():
        path = OUTPUT / name
        if args.verify or path.exists() or path.is_symlink():
            if read(path) != data:
                raise SystemExit(f"Different output already exists: {name}. Review before replacing it.")
    for name, data in items.items():
        path = OUTPUT / name
        if not args.verify and not path.exists():
            with path.open("xb") as stream:
                stream.write(data)
        if read(path) != data:
            raise SystemExit(f"Verification failed: {name}")
        print(f"{name}  {len(data)} bytes")
    print(items[FILENAME + ".sha256"].decode().strip())


if __name__ == "__main__":
    main()
