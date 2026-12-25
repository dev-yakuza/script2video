"""Model setup steps for `s2v clip setup` (the CLI checks the licence flag, RAM and disk first).

    python setup_models.py access     # is the gated repo open to this login? (exit 3 if not)
    python setup_models.py download   # the listed files of videogen.lock.json (resumes)
    python setup_models.py verify     # every file's sha256, then the marker

The token is huggingface_hub's own (hf auth login or HF_TOKEN): this script never reads or prints it.
Exit codes: 0 ok, 2 broken lock or environment, 3 no access (licence not accepted or not logged in),
4 network or repository error, 5 files missing or not matching (corrupt ones are removed, so
running setup again downloads them).
"""

from __future__ import annotations

import argparse
import re
import sys

import models

SAFE_NAME = re.compile(r"^[A-Za-z0-9._-][A-Za-z0-9._/-]*$")

ACCESS_HELP = (
    "The model is gated on Hugging Face. 1) Open https://huggingface.co/{repo} , read the LTX-2 "
    "Community License and accept it. 2) Log in with the same account: "
    "uvx --from huggingface_hub hf auth login (or set HF_TOKEN). "
    "Then run s2v clip setup --accept-ltx-license again."
)


def access(lock: dict) -> int:
    repo = lock["model"]["repo"]
    from huggingface_hub import auth_check
    from huggingface_hub.errors import (
        GatedRepoError,
        RepositoryNotFoundError,
        RevisionNotFoundError,
    )

    try:
        auth_check(repo)
    except GatedRepoError:
        print(ACCESS_HELP.format(repo=repo), file=sys.stderr)
        return 3
    except RepositoryNotFoundError:
        # also what a gated repo looks like without any login
        print(
            f"{repo} was not found or needs a login. " + ACCESS_HELP.format(repo=repo),
            file=sys.stderr,
        )
        return 3
    except RevisionNotFoundError as e:
        print(f"{repo}: {e}", file=sys.stderr)
        return 4
    except Exception as e:  # network, proxy, server
        print(f"could not reach Hugging Face for {repo}: {type(e).__name__}: {e}", file=sys.stderr)
        return 4
    print(f"[setup] access to {repo}: ok", flush=True)
    return 0


def download(lock: dict) -> int:
    m = lock["model"]
    target = models.model_path(lock)
    print(f"[setup] download {m['repo']}@{m['revision'][:12]} -> {target}", flush=True)
    from huggingface_hub import snapshot_download

    try:
        snapshot_download(
            repo_id=m["repo"],
            revision=m["revision"],
            local_dir=target,
            allow_patterns=sorted(m["files"]),
        )
    except Exception as e:
        print(f"download failed: {type(e).__name__}: {e}", file=sys.stderr)
        return 4
    return 0


def verify(lock: dict) -> int:
    m = lock["model"]
    target = models.model_path(lock)
    print(f"[setup] verify {len(m['files'])} files in {target}", flush=True)
    problems = models.verify(target, m["files"], progress=lambda n: print(f"[setup]   sha256 {n}", flush=True))
    if problems:
        (target / models.MARKER).unlink(missing_ok=True)
        for p in problems:
            print(p, file=sys.stderr)
        # a full-size file with the wrong content is corrupt: remove it so the next setup run
        # downloads it again (a download skips files that are already there)
        # (also one of the wrong size: a download returns a file already in place unchecked)
        bad = {p.split(": ", 1)[0] for p in problems if not p.startswith("missing ")}
        for name in sorted(bad):
            f = target / name
            if name in m["files"] and f.is_file():
                f.unlink()
                print(f"removed {name}", file=sys.stderr)
        return 5
    models.mark_complete(
        target,
        {
            "repo": m["repo"],
            "revision": m["revision"],
            "files": len(m["files"]),
            "files_digest": models.files_digest(m["files"]),
            "sha256_verified": True,
        },
    )
    print("[setup] verified", flush=True)
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["access", "download", "verify"])
    args = ap.parse_args(argv)
    try:
        lock = models.load_lock()
        for name in lock["model"]["files"]:
            # names are paths under the model folder and download patterns: plain relative ones
            if not SAFE_NAME.match(name) or ".." in name.split("/"):
                raise ValueError(f"bad file name {name!r}")
    except (OSError, KeyError, ValueError) as e:
        print(f"videogen.lock.json: {e}", file=sys.stderr)
        return 2
    return {"access": access, "download": download, "verify": verify}[args.step](lock)


if __name__ == "__main__":
    sys.exit(main())
