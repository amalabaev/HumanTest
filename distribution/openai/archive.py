"""Create a deterministic four-file archive in memory, then check each entry."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
from zipfile import ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[2]


def asset(name, expected):
    # Public assets only. Refuse a symlink or an unreviewed change, including
    # accidentally embedded editor metadata, external references or local paths.
    path = ROOT / name
    if path.resolve() != path or not path.is_file() or path.stat().st_size > 16_384:
        raise ValueError("Unexpected asset")
    content = path.read_bytes().replace(b"\r\n", b"\n")
    if sha256(content).hexdigest() != expected:
        raise ValueError("Review public asset before updating its checksum")
    return content


def archive(manifests):
    if set(manifests) != {"plugin.json", "mcp.json"}:
        raise ValueError("Unexpected manifest")
    files = {
        name: (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        for name, data in manifests.items()
    }
    files["assets/humantest.svg"] = asset(
        "skills/humantest/assets/humantest.svg",
        "94da12c603d21777072d2f1763047d2135cbc51cc558222dbe8427182c28d3fa",
    )
    files["LICENSE"] = asset(
        "LICENSE",
        "4532c38d7b264458f43f709798af895fc52c821010f615516679b4d6f99dc123",
    )
    output = BytesIO()
    with ZipFile(output, "w", ZIP_STORED) as target:
        for name in sorted(files):
            item = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            target.writestr(item, files[name])
    with ZipFile(output) as check:
        if check.namelist() != sorted(files) or check.testzip() is not None:
            raise ValueError("Invalid archive")
        for name, data in files.items():
            if check.read(name) != data:
                raise ValueError("Archive mismatch")
    return output.getvalue()


if __name__ == "__main__":
    sys.stdout.buffer.write(archive(json.loads(sys.stdin.buffer.read(65_536))))
