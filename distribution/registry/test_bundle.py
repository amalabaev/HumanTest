"""Check the built archive. Add --live to exercise the synthetic browser fixture."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

if __package__:
    from . import pack
else:
    import pack


LIVE = "--live" in sys.argv


class BundleTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="bundle é ", dir=pack.OUTPUT)
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.folder = self.base / "extracted"
        self.artifact = pack.OUTPUT / pack.FILENAME
        expected = pack.build()
        for name, data in expected.items():
            self.assertEqual(hashlib.sha256(data).hexdigest(), pack.release.digest(pack.OUTPUT / name))
        with ZipFile(self.artifact) as bundle:
            self.assertEqual(bundle.namelist(), sorted([
                "LICENSE", "README.md", "icon.png", "manifest.json", "launch.cjs",
                "MCP-NOTICES.txt", "THIRD-PARTY.txt", "mcp-local.cjs", "service.cjs", "humantest.cjs",
            ]))
            for info in bundle.infolist():
                self.assertTrue(stat.S_ISREG(info.external_attr >> 16))
            self.assertIsNone(bundle.testzip())
            bundle.extractall(self.folder)
        self.manifest = json.loads((self.folder / "manifest.json").read_bytes())
        self.node = shutil.which("node")
        self.assertIsNotNone(self.node)

    def test_registry_and_defaults(self):
        record = json.loads((pack.OUTPUT / "server.json").read_bytes())
        self.assertEqual(record["name"], "io.github.amalabaev/humantest")
        self.assertNotIn("remotes", record)
        self.assertEqual(len(record["packages"]), 1)
        package = record["packages"][0]
        self.assertEqual(package["registryType"], "mcpb")
        self.assertEqual(package["transport"], {"type": "stdio"})
        self.assertEqual(package["fileSha256"], pack.release.digest(self.artifact))
        self.assertTrue(package["identifier"].endswith("/" + self.artifact.name))
        self.assertEqual(record["version"], self.manifest["version"])
        self.assertLessEqual(len(record["description"]), 100)
        settings = self.manifest["user_config"]
        self.assertEqual(settings["project"]["type"], "directory")
        self.assertIs(settings["project"]["required"], True)
        self.assertEqual(settings["url"]["default"], "auto")
        for key in ("allow_test_data", "allow_test_sqlite"):
            self.assertIs(settings[key]["default"], False)
        config = self.manifest["server"]["mcp_config"]
        self.assertEqual(config["command"], "node")
        self.assertEqual(config["args"], [
            "${__dirname}/launch.cjs", "${user_config.project}", "${user_config.url}",
            "${user_config.allow_test_data}", "${user_config.allow_test_sqlite}",
        ])

    def session(self, values):
        messages = [
            {"id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-11-25", "capabilities": {},
                "clientInfo": {"name": "bundle-test", "version": "1.0"},
            }},
            {"method": "notifications/initialized"},
            {"id": 2, "method": "tools/list", "params": {}},
            {"id": 3, "method": "tools/call", "params": {
                "name": "start_form_check", "arguments": {"planId": "plan_" + "0" * 32},
            }},
            {"id": 4, "method": "tools/call", "params": {
                "name": "recheck_records", "arguments": {"runId": "run_" + "0" * 32, "sqlite": True},
            }},
        ]
        return subprocess.run(
            [self.node, self.folder / "launch.cjs", *values], cwd=self.base,
            env={**os.environ, "HUMANTEST_MCP_HOME": str(self.base / "state")},
            input=b"".join(json.dumps({"jsonrpc": "2.0", **m}).encode() + b"\n" for m in messages),
            capture_output=True, timeout=20,
        )

    def test_default_permissions_and_stdio(self):
        project = self.base / "demo $& à"
        project.mkdir()
        result = self.session([project, "auto", "false", "false"])
        self.assertEqual(result.returncode, 0, result.stderr)
        replies = {m["id"]: m["result"] for m in map(json.loads, result.stdout.splitlines())}
        self.assertEqual(replies[1]["serverInfo"]["version"], pack.VERSION)
        self.assertEqual({tool["name"] for tool in replies[2]["tools"]}, set(pack.TOOLS))
        self.assertEqual(replies[3]["structuredContent"]["code"], "writes-disabled")
        self.assertEqual(replies[4]["structuredContent"]["code"], "sqlite-disabled")
        self.assertEqual(list(project.iterdir()), [])

    def test_invalid_config_rejected_before_connecting(self):
        project = self.base / "disposable"
        project.mkdir()
        for args in (
            [],
            [".", "auto", "false", "false"],
            [project, "auto", "1", "false"],
            [project, "auto", "true", "${user_config.allow_test_sqlite}"],
            [project, "auto", "false", "false", "--allow-test-data"],
            [project, "--allow-test-data", "false", "false"],
            [project, "https://example.com/form", "false", "false"],
        ):
            with self.subTest(args=args):
                result = self.session(args)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, b"")
                self.assertNotIn(str(project).encode(), result.stderr)
        self.assertFalse((self.base / "state").exists())

    @unittest.skipUnless(LIVE, "Use --live with the MCPB CLI and Chromium installed.")
    def test_local_browser(self):
        subprocess.run(
            [self.node, "--import", "tsx", pack.HERE / "smoke.cjs", self.base],
            cwd=pack.ROOT, check=True, timeout=210,
        )


if __name__ == "__main__":
    if LIVE:
        sys.argv.remove("--live")
    unittest.main()
