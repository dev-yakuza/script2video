"""The CI's image-step test runs pin numpy / Pillow / scipy (S9b plan 3.1a; videogen plan 8): they
must be the versions imagegen/uv.lock and videogen/uv.lock resolve (uv cannot sync those projects
on linux: MLX).

    python scripts/check_imagegen_pins.py   # exit 1 when a pin differs from imagegen/uv.lock
"""

from __future__ import annotations

import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# project → the packages its pinned test run names, and where that command is written (only the
# lines that name the project count: the CI file holds both projects' runs)
PROJECTS = {
    "imagegen": (("numpy", "pillow", "scipy"), (".github/workflows/ci.yml", "imagegen/test_character.py")),
    "videogen": (("pillow",), (".github/workflows/ci.yml", "videogen/test_videogen.py")),
}


def main() -> int:
    bad = []
    for project, (packages, files) in PROJECTS.items():
        lock = tomllib.loads((ROOT / project / "uv.lock").read_text())
        locked = {p["name"]: p["version"] for p in lock["package"] if p["name"] in packages}
        for rel in files:
            lines = [ln for ln in (ROOT / rel).read_text().splitlines() if project in ln or rel.startswith(project)]
            text = "\n".join(lines)
            for name in packages:
                pinned = re.findall(rf"--with {name}==([\w.]+)", text)
                if not pinned:
                    bad.append(f"{rel}: {name} is not pinned for {project}")
                for v in pinned:
                    if v != locked.get(name):
                        bad.append(f"{rel}: {name}=={v}, {project}/uv.lock has {locked.get(name)}")
    for line in bad:
        print(line, file=sys.stderr)
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
