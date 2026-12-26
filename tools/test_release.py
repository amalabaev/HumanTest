"""Run python tools/test_release.py after npm run build:mcp. No browser or network needed."""
from __future__ import annotations

from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

if __package__:
    from . import release
else:
    import release


class PortableRelease(unittest.TestCase):
    def test_archives_and_stdio(self):
        with tempfile.TemporaryDirectory(prefix="ht local é-") as temporary:
            root = Path(temporary).resolve()
            first = root / "first" / release.NAME
            second = root / "second" / release.NAME
            with redirect_stdout(StringIO()):
                release.release(first.parent, None, mcp=True)
                release.release(second.parent, None, mcp=True)
                with self.assertRaisesRegex(SystemExit, "already present"):
                    release.release(first.parent, None, mcp=True)
            names = [f"{release.NAME}-{kind}.zip" for kind in ("skill", "source", "mcp-local")]
            expected = "".join(f"{release.digest(first / file)}  {file}\n" for file in names)
            self.assertEqual((first / "SHA256SUMS.txt").read_bytes(), expected.encode())
            for file in [*names, "SHA256SUMS.txt"]:
                self.assertEqual(release.digest(first / file), release.digest(second / file))

            # Common unzip tools combine HumanTest and humantest on Windows.
            # Extracting all three ZIPs together must leave the skill untouched.
            roots: set[str] = set()
            for file in names:
                with ZipFile(first / file) as download:
                    prefixes = {entry.split("/", 1)[0] for entry in download.namelist()}
                    self.assertEqual(len(prefixes), 1)
                    folder_name = prefixes.pop()
                    self.assertNotIn(folder_name.casefold(), roots)
                    roots.add(folder_name.casefold())
                    download.extractall(root)
            self.assertEqual(
                {p.relative_to(root / "humantest").as_posix() for p in release.members(root / "humantest")},
                release.MANIFEST,
            )
            self.assertTrue((root / Path(names[1]).stem / "package.json").is_file())

            folder = Path(names[-1]).stem
            with ZipFile(first / names[-1]) as archive:
                allowed = {
                    "README.md", "docs/mcp-local.md", "docs/mcp-local.en.md", "mcp.example.json",
                    "humantest.cjs", "mcp-local.cjs", "service.cjs",
                    "LICENSE", "THIRD-PARTY.txt", "MCP-NOTICES.txt",
                }
                self.assertEqual(archive.namelist(), sorted(f"{folder}/{name}" for name in allowed))
                for file in archive.infolist():
                    self.assertTrue(stat.S_ISREG(file.external_attr >> 16))
                    self.assertFalse(release.PRIVATE_PATH.search(archive.read(file)))
            config = json.loads((root / folder / "mcp.example.json").read_bytes())
            server = config["mcpServers"]["humantest-local"]
            self.assertEqual(server["args"], [
                "/absolute/path/to/mcp-local.cjs", "--project", "/absolute/path/to/test-project",
            ])
            self.assertEqual(server["command"], "node")
            project = root / "test-project"
            project.mkdir()
            payloads = [
                {"id": 1, "method": "initialize", "params": {
                    "protocolVersion": "2025-11-25", "capabilities": {},
                    "clientInfo": {"name": "release-test", "version": "1.0.0"},
                }},
                {"method": "notifications/initialized"},
                {"id": 2, "method": "tools/list", "params": {}},
            ]
            node = shutil.which(server["command"])
            self.assertIsNotNone(node)
            cli = subprocess.run(
                [node, str(root / folder / "humantest.cjs"), "version", "--json"],
                cwd=root, check=True, capture_output=True, timeout=20,
            )
            self.assertEqual(json.loads(cli.stdout), {"version": release.VERSION})
            proc = subprocess.run(
                [node, str(root / folder / "mcp-local.cjs"), server["args"][1], str(project)],
                cwd=root, check=True, capture_output=True, timeout=20,
                input=b"".join(json.dumps({"jsonrpc": "2.0", **msg}).encode() + b"\n" for msg in payloads),
                env={**os.environ, "HUMANTEST_MCP_HOME": str(root / "state")},
            )
            items = [json.loads(line) for line in proc.stdout.splitlines()]
            self.assertEqual(len(items), 2)
            results = {msg["id"]: msg["result"] for msg in items}
            self.assertEqual(results[1]["serverInfo"]["version"], release.VERSION)
            self.assertEqual({tool["name"] for tool in results[2]["tools"]}, {
                "plan_form_check", "start_form_check", "get_check_result", "recheck_records",
            })
            self.assertEqual(list(project.iterdir()), [])

    def test_source_rejects_private_settings_and_unreviewed_exports(self):
        _, project = release.select()
        with tempfile.TemporaryDirectory(prefix="ht settings-") as temporary:
            custom = Path(temporary) / "settings.json"
            for name in ("distribution/openai/settings.json", "distribution/examples/extra.JSON"):
                with self.subTest(name=name), self.assertRaisesRegex(SystemExit, "distribution JSON"):
                    release.validate_distribution({**project, name: custom})
            key = "distribution/openai/settings.draft.json"
            custom.write_text('{"mcpURL":"","stage":"draft"}')
            release.validate_distribution({**project, key: custom})
            custom.write_text('{"stage":"draft","mcpURL":"local","mcpURL":""}')
            with self.assertRaisesRegex(SystemExit, "empty public template"):
                release.validate_distribution({**project, key: custom})
            for name in ("report.json", "recheck.json", "checkpoint.private.json", "backup.private.JSON"):
                self.assertTrue(release.BANNED.search("distribution/examples/" + name))

    def test_mixed_or_private_build_is_rejected(self):
        _, project = release.select()
        baseline = release.select_mcp(project)
        with tempfile.TemporaryDirectory(prefix="ht stage-") as temporary:
            root = Path(temporary).resolve()
            builds = root / "artifacts" / "mcp"
            builds.mkdir(parents=True)
            for name in release.MCP_BUILD:
                (builds / name).write_bytes(baseline[name])
            (builds / "checkpoint.private.json").write_text("unrelated")
            (builds / "http.cjs").write_text("remote")
            with patch.object(release, "ROOT", root):
                self.assertEqual(release.select_mcp(project), baseline)
                changes = {
                    "mcp-local.cjs": b"old version",
                    "MCP-NOTICES.txt": baseline["MCP-NOTICES.txt"].split(b"\n@modelcontextprotocol")[0],
                    "humantest.cjs": baseline["humantest.cjs"] + b"\n",
                    "service.cjs": b"",
                    "THIRD-PARTY.txt": b"private path " + b"C:/" + b"Users/example",
                }
                for name, bad in changes.items():
                    with self.subTest(file=name):
                        (builds / name).write_bytes(bad)
                        with self.assertRaises(SystemExit):
                            release.select_mcp(project)
                        (builds / name).write_bytes(baseline[name])


if __name__ == "__main__":
    unittest.main()
