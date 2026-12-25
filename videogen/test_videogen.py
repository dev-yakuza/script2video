"""Model-free tests (CI, no MLX): python -m unittest discover -s videogen. The image tests need Pillow
and are skipped without it; CI runs them again with videogen/uv.lock's Pillow:

  uv run --no-project --python 3.12 --with pillow==13.0.0 python -m unittest discover -s videogen
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import models
import run
import setup_models

try:
    import PIL  # noqa: F401

    HAVE_PIL = True
except ImportError:
    HAVE_PIL = False


def job(**over):
    j = {
        "out": "/abs/a.mp4",
        "prompt": "a lake",
        "seed": 7,
        "width": 832,
        "height": 448,
        "frames": 121,
    }
    j.update(over)
    return j


class CheckJob(unittest.TestCase):
    def test_ok(self):
        self.assertEqual(run.check_job(job())["seed"], 7)

    def test_rejects(self):
        for bad in [
            job(out="a.mp4"),
            job(out="/abs/a.mov"),
            job(prompt="  "),
            job(seed=-1),
            job(seed=2**31),
            job(seed=True),
            job(seed=1.5),
            job(width=1280, height=704),
            job(frames=120),
            job(frames=145),
            job(**{"from": {"image": "/a.png", "bg": "#FFFFFF", "prepared": "/b.png"}}),
            job(**{"from": {"image": "a.png", "bg": "#ffffff", "prepared": "/b.png"}}),
            job(**{"from": {"image": "/a.png"}}),
            [],
        ]:
            with self.assertRaises(run.JobError, msg=repr(bad)):
                run.check_job(bad)

    def test_bad_job_file_exits_3_without_loading_anything(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "j.json")
            p.write_text("{not json")
            self.assertEqual(run.run(p), 3)
            p.write_text(json.dumps(job(frames=7)))
            self.assertEqual(run.run(p), 3)

    def test_missing_model_exits_2(self):
        with tempfile.TemporaryDirectory() as d:
            os.environ["S2V_MODELS_DIR"] = d
            try:
                p = Path(d, "j.json")
                p.write_text(json.dumps(job(out=str(Path(d, "a.mp4")))))
                self.assertEqual(run.run(p), 2)
            finally:
                del os.environ["S2V_MODELS_DIR"]


LOCK = {"model": {"revision": "r" * 40, "files": {"a": {"sha256": "0" * 64, "bytes": 1}}}}


class Marker(unittest.TestCase):
    def test_only_a_verified_marker_for_this_revision_and_file_list_counts(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            self.assertFalse(models.is_complete(p, LOCK))
            (p / models.MARKER).write_text("")
            self.assertFalse(models.is_complete(p, LOCK))
            digest = models.files_digest(LOCK["model"]["files"])
            info = {"revision": "r" * 40, "sha256_verified": True, "files_digest": digest}
            models.mark_complete(p, info)
            self.assertTrue(models.is_complete(p, LOCK))
            other = {"model": {**LOCK["model"], "revision": "s" * 40}}
            self.assertFalse(models.is_complete(p, other))
            more = {"model": {**LOCK["model"], "files": {**LOCK["model"]["files"], "b": {}}}}
            self.assertFalse(models.is_complete(p, more))


def fake_hub(raise_with=None):
    """A stand-in huggingface_hub (CI has none): records auth_check calls."""
    hub = types.ModuleType("huggingface_hub")
    errors = types.ModuleType("huggingface_hub.errors")

    class RepositoryNotFoundError(Exception):
        pass

    class GatedRepoError(RepositoryNotFoundError):
        pass

    class RevisionNotFoundError(Exception):
        pass

    errors.RepositoryNotFoundError = RepositoryNotFoundError
    errors.GatedRepoError = GatedRepoError
    errors.RevisionNotFoundError = RevisionNotFoundError
    calls = []

    def auth_check(repo_id, *, repo_type=None, token=None, write=False):
        calls.append(repo_id)
        if raise_with:
            raise getattr(errors, raise_with, None)() if hasattr(errors, raise_with) else OSError()

    hub.auth_check = auth_check
    hub.errors = errors
    return hub, errors, calls


class Access(unittest.TestCase):
    def check(self, raise_with):
        hub, errors, calls = fake_hub(raise_with)
        saved = {k: sys.modules.get(k) for k in ("huggingface_hub", "huggingface_hub.errors")}
        sys.modules["huggingface_hub"] = hub
        sys.modules["huggingface_hub.errors"] = errors
        err = io.StringIO()
        try:
            with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
                code = setup_models.access(models.load_lock())
        finally:
            for k, v in saved.items():
                if v is None:
                    sys.modules.pop(k, None)
                else:
                    sys.modules[k] = v
        self.assertEqual(calls, ["dgrauet/ltx-2.5-mlx-q8"])
        return code, err.getvalue()

    def test_codes(self):
        self.assertEqual(self.check(None)[0], 0)
        code, msg = self.check("GatedRepoError")
        self.assertEqual(code, 3)
        self.assertIn("hf auth login", msg)
        self.assertEqual(self.check("RepositoryNotFoundError")[0], 3)
        self.assertEqual(self.check("network")[0], 4)


class Verify(unittest.TestCase):
    def test_marker_written_only_when_every_file_matches(self):
        sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        lock = {"model": {"name": "m", "repo": "x/m", "revision": "r" * 40,
                          "files": {"a": {"sha256": sha, "bytes": 3}}}}  # fmt: skip
        with tempfile.TemporaryDirectory() as d:
            os.environ["S2V_MODELS_DIR"] = d
            try:
                p = models.model_path(lock)
                p.mkdir()
                (p / "a").write_bytes(b"abd")
                with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(setup_models.verify(lock), 5)
                    self.assertFalse((p / models.MARKER).exists())
                    (p / "a").write_bytes(b"abc")
                    self.assertEqual(setup_models.verify(lock), 0)
                    self.assertTrue(models.is_complete(p, lock))
                    (p / "a").write_bytes(b"abx")
                    self.assertEqual(setup_models.verify(lock), 5)
                    self.assertFalse((p / models.MARKER).exists())  # a stale marker is removed
            finally:
                del os.environ["S2V_MODELS_DIR"]


class Round2(unittest.TestCase):
    def test_verify_removes_a_wrong_size_file_too(self):
        lock = {"model": {"name": "m", "repo": "x/m", "revision": "r" * 40,
                          "files": {"a": {"sha256": "0" * 64, "bytes": 3}}}}  # fmt: skip
        with tempfile.TemporaryDirectory() as d:
            os.environ["S2V_MODELS_DIR"] = d
            try:
                p = models.model_path(lock)
                p.mkdir()
                (p / "a").write_bytes(b"abcdef")
                (p / "extra").write_bytes(b"x")
                with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(setup_models.verify(lock), 5)
                self.assertFalse((p / "a").exists())
                self.assertTrue((p / "extra").exists())  # not in the lock: left alone
            finally:
                del os.environ["S2V_MODELS_DIR"]

    def test_lock_names_must_be_plain_relative_paths(self):
        for bad in ["/etc/x", "../x", "a/../../x", "*.safetensors", "a[1]"]:
            self.assertFalse(setup_models.SAFE_NAME.match(bad) and ".." not in bad.split("/"), bad)
        for name in models.load_lock()["model"]["files"]:
            self.assertTrue(setup_models.SAFE_NAME.match(name), name)

    def test_loops_must_be_called_by_the_pipeline(self):
        mod = types.ModuleType("d")

        class DistilledPipeline:
            def _run_denoise_loop(self):
                return denoise_loop() or euler_ancestral_denoising_loop()  # noqa: F821

        mod.DistilledPipeline = DistilledPipeline
        self.assertTrue(set(run.LOOPS) <= run.loops_called(mod))
        self.assertEqual(run.loops_called(types.ModuleType("e")), set())

    def test_a_stop_before_generating_exits_130(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "j.json")
            p.write_text(json.dumps(job(out=str(Path(d, "a.mp4")))))
            saved = run.check_env

            def stop(_lock):
                raise run.Stopped

            run.check_env = stop
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(run.run(p), 130)
            finally:
                run.check_env = saved


class Generate(unittest.TestCase):
    """generate() and the exit codes with a stand-in runner (no MLX)."""

    def setUp(self):
        run.Denoising.started = False
        run.Denoising.watchdog = False
        self.dist = types.ModuleType("ltx_pipelines_mlx.distilled")
        self.dist.denoise_loop = lambda *a, **k: "x"
        self.dist.euler_ancestral_denoising_loop = lambda *a, **k: "y"
        self.cli = types.ModuleType("ltx_pipelines_mlx.cli")
        pkg = types.ModuleType("ltx_pipelines_mlx")
        pkg.cli, pkg.distilled = self.cli, self.dist
        self.saved = {k: sys.modules.get(k) for k in ("ltx_pipelines_mlx", "ltx_pipelines_mlx.cli")}
        sys.modules["ltx_pipelines_mlx"] = pkg
        sys.modules["ltx_pipelines_mlx.cli"] = self.cli
        self.d = tempfile.TemporaryDirectory()
        self.job = job(out=str(Path(self.d.name, "c.mp4")), prompt="-dash first", low_ram=True)

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v
        self.d.cleanup()

    def leftovers(self):
        return [p.name for p in Path(self.d.name).iterdir() if p.name.startswith(".tmp-")]

    def test_writes_atomically_with_the_right_arguments(self):
        seen = {}

        def main():
            seen["argv"] = list(sys.argv)
            run.Denoising.watch(self.dist)
            self.dist.denoise_loop()
            Path(sys.argv[sys.argv.index("-o") + 1]).write_bytes(b"mp4")

        self.cli.main = main
        with contextlib.redirect_stdout(io.StringIO()):
            run.generate(self.job, Path("/m"))
        argv = seen["argv"]
        self.assertIn("--prompt=-dash first", argv)
        self.assertIn("--low-ram", argv)
        self.assertIn("--no-audio", argv)
        self.assertEqual(Path(self.job["out"]).read_bytes(), b"mp4")
        self.assertEqual(self.leftovers(), [])
        self.assertTrue(run.Denoising.started)

    def test_empty_output_fails_and_leaves_nothing(self):
        self.cli.main = lambda: None
        with self.assertRaises(RuntimeError):
            run.generate(self.job, Path("/m"))
        self.assertEqual(self.leftovers(), [])
        self.assertFalse(Path(self.job["out"]).exists())

    def test_failure_codes(self):
        self.assertEqual(run.failure_code(RuntimeError("weights broken")), 2)  # before denoising
        self.assertEqual(run.failure_code(SystemExit(2)), 2)
        self.assertEqual(run.failure_code(SystemExit("bad flag")), 2)
        self.assertEqual(run.failure_code(RuntimeError("[metal::malloc] out of memory")), 1)
        run.Denoising.watchdog = True  # the GPU watchdog before denoising: transient
        self.assertEqual(run.failure_code(SystemExit(1)), 1)
        run.Denoising.watchdog = False
        run.Denoising.started = True
        self.assertEqual(run.failure_code(RuntimeError("nan")), 1)
        self.assertEqual(run.failure_code(SystemExit(1)), 1)


@unittest.skipUnless(HAVE_PIL, "needs Pillow")
class PrepareFrame(unittest.TestCase):
    def test_pads_and_flattens_without_cropping(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as d:
            src = Path(d, "c.png")
            im = Image.new("RGBA", (100, 200), (0, 0, 0, 0))
            for y in range(200):
                im.putpixel((50, y), (255, 0, 0, 255))  # a full-height line: must survive
            im.save(src)
            out = Path(d, "p.png")
            run.prepare_frame(str(src), "#00ff00", 832, 448, str(out))
            with Image.open(out) as o:
                self.assertEqual(o.size, (832, 448))
                self.assertEqual(o.mode, "RGB")
                self.assertEqual(o.getpixel((5, 5)), (0, 255, 0))  # padding
                self.assertEqual(o.getpixel((300, 224)), (0, 255, 0))  # transparent part
                self.assertGreater(o.getpixel((416, 2))[0], 200)  # top of the line kept
                self.assertGreater(o.getpixel((416, 445))[0], 200)  # bottom kept

    def test_exif_orientation_is_applied(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as d:
            src = Path(d, "c.jpg")
            im = Image.new("RGB", (200, 100), (255, 255, 255))  # landscape as stored
            exif = Image.Exif()
            exif[0x0112] = 6  # shown rotated: portrait
            im.save(src, exif=exif)
            out = Path(d, "p.png")
            run.prepare_frame(str(src), "#000000", 832, 448, str(out))
            with Image.open(out) as o:
                # portrait 100x200 fitted into 832x448: 224 wide, so x=200 is padding, not picture
                self.assertEqual(o.getpixel((200, 224)), (0, 0, 0))
                self.assertGreater(o.getpixel((416, 224))[0], 200)

    def test_unreadable_image_is_a_job_error(self):
        with tempfile.TemporaryDirectory() as d:
            Path(d, "x.png").write_text("no")
            with self.assertRaises(run.JobError):
                run.prepare_frame(str(Path(d, "x.png")), "#ffffff", 640, 640, str(Path(d, "o.png")))


class Lock(unittest.TestCase):
    def test_lock_lists_the_distilled_files_only(self):
        lock = models.load_lock()
        files = lock["model"]["files"]
        self.assertIn("transformer-distilled.safetensors", files)
        self.assertIn("text_encoder.safetensors", files)
        self.assertFalse([f for f in files if "transformer-dev" in f or "lora" in f])
        for f in files.values():
            self.assertRegex(f["sha256"], r"^[0-9a-f]{64}$")
        self.assertEqual(len(lock["model"]["revision"]), 40)

    def test_verify(self):
        with tempfile.TemporaryDirectory() as d:
            Path(d, "a").write_bytes(b"abc")
            sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
            self.assertEqual(models.verify(Path(d), {"a": {"sha256": sha, "bytes": 3}}), [])
            self.assertTrue(models.verify(Path(d), {"a": {"sha256": "0" * 64, "bytes": 3}}))
            self.assertEqual(
                models.verify(Path(d), {"a": {"sha256": sha, "bytes": 4}}),
                ["a: 3 bytes, expected 4"],
            )
            self.assertTrue(models.verify(Path(d), {"b": {"sha256": sha, "bytes": 3}}))


if __name__ == "__main__":
    unittest.main()
