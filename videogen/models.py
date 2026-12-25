"""The model folder of videogen.lock.json (the CLI's doctor and setup use the same rule).

Folder: $S2V_MODELS_DIR/<name>__<revision[:12]> (default ~/.cache/models), complete only with its
marker file, written after every listed file's sha256 matched (videogen plan 5).
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
LOCK_PATH = REPO_ROOT / "videogen.lock.json"
MARKER = ".s2v-complete"
CHUNK = 8 * 1024 * 1024


def exit_with_parent() -> None:
    """With S2V_LIFELINE=1 (set by the CLI), stdin is a pipe from the CLI: exit when it closes."""
    if os.environ.get("S2V_LIFELINE") != "1":
        return

    def watch() -> None:
        while os.read(0, 4096):
            pass
        os._exit(1)

    threading.Thread(target=watch, daemon=True).start()


def models_dir() -> Path:
    return Path(os.environ.get("S2V_MODELS_DIR", Path.home() / ".cache" / "models"))


def load_lock() -> dict:
    return json.loads(LOCK_PATH.read_text())


def model_path(lock: dict) -> Path:
    m = lock["model"]
    return models_dir() / f"{m['name']}__{m['revision'][:12]}"


def files_digest(files: dict[str, dict]) -> str:
    """sha256 of the lock's file list: a marker counts only for the list it was verified against."""
    canon = json.dumps(files, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canon.encode()).hexdigest()


def is_complete(path: Path, lock: dict) -> bool:
    """The marker setup's verify step writes, for this revision and file list (a bare marker made
    by hand does not count)."""
    try:
        info = json.loads((path / MARKER).read_text())
    except (OSError, ValueError):
        return False
    m = lock["model"]
    return (
        isinstance(info, dict)
        and info.get("sha256_verified") is True
        and info.get("revision") == m["revision"]
        and info.get("files_digest") == files_digest(m["files"])
    )


def check_sizes(path: Path, files: dict[str, dict]) -> list[str]:
    """Cheap check: every listed file there with its size ("missing X" / "X: n bytes ...")."""
    problems = []
    for name, want in sorted(files.items()):
        f = path / name
        if not f.is_file():
            problems.append(f"missing {name}")
        elif f.stat().st_size != want["bytes"]:
            problems.append(f"{name}: {f.stat().st_size} bytes, expected {want['bytes']}")
    return problems


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(CHUNK):
            h.update(chunk)
    return h.hexdigest()


def verify(path: Path, files: dict[str, dict], progress=None) -> list[str]:
    """Problems with the folder against the lock's files (empty = every file there and matching).
    Sizes first (cheap), then hashes ("X: sha256 ... differs")."""
    problems = check_sizes(path, files)
    if problems:
        return problems
    for name, want in sorted(files.items()):
        if progress:
            progress(name)
        got = sha256_of(path / name)
        if got != want["sha256"]:
            problems.append(f"{name}: sha256 {got[:12]}… differs from {want['sha256'][:12]}…")
    return problems


def mark_complete(path: Path, info: dict) -> None:
    (path / MARKER).write_text(json.dumps(info, indent=2) + "\n")
