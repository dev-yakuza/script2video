"""Generate one candidate clip (one process per candidate, run by the CLI under its memory watchdog).

    python run.py <job.json>
    python run.py --smoke <dir> [--low-ram]   # a 2 s text-to-video clip: model files and runner

job.json: {"out": "/abs/clips/.work/<key>-r0-1.mp4", "prompt": "...", "seed": 7,
           "width": 832, "height": 448, "frames": 121, "low_ram": false,
           "from": {"image": "/abs/chars/a.png", "bg": "#ffffff",
                    "prepared": "/abs/clips/.work/<key>.from.png"} | null}

With "from", the image is turned upright (EXIF), converted to sRGB, flattened onto bg and padded
(never cropped) to width x height, written to "prepared" (a cache) and given to the runner as the
first frame: the runner drops alpha and centre-crops, which would cut a portrait character
(videogen plan 3). FRAME_PREP_VERSION in core changes with this preparation.

Generation runs offline (HF_HUB_OFFLINE=1) with the pack's own Gemma 4 text encoder: a pack missing
it would make the runner fetch Gemma 3 from the network, so that is refused. Sound is not generated
(--no-audio): narration is the soundtrack. The clip goes to a .tmp- file and is renamed; a killed
run's .tmp- files are swept by the CLI.

Progress: JSON lines {"event": "start" | "prepared" | "denoising" | "done" | "error", ...} on stdout,
tracebacks on stderr. Exit codes: 0 done; 1 failed while denoising or after (a retry, with
--low-ram after a Metal allocation failure, may work); 2 broken environment: anything that fails
before the first denoising step (model files, runner, ffmpeg), so the CLI stops the night; 3 this
job's input is bad (other candidates go on); 130 stopped by SIGTERM.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import sys
import tempfile
import time
import traceback
from pathlib import Path

import models

FPS = 24
SIZES = {(832, 448), (448, 832), (640, 640)}
MAX_SEED = 2**31 - 1
HEX = re.compile(r"^#[0-9a-f]{6}$")
MAX_PIXELS = 50_000_000
# the distilled pipeline's loops, wrapped to tell "before denoising" (exit 2) from "while" (exit 1)
LOOPS = ("denoise_loop", "euler_ancestral_denoising_loop")


class JobError(ValueError):
    pass


class EnvError(RuntimeError):
    pass


def emit(event: str, **fields: object) -> None:
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


def _int(v: object) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def check_job(job: object) -> dict:
    """The job, checked: anything off is this job's fault (exit 3)."""
    if not isinstance(job, dict):
        raise JobError("job must be an object")
    for k in ("out", "prompt", "seed", "width", "height", "frames"):
        if k not in job:
            raise JobError(f"job has no {k}")
    out = job["out"]
    if not isinstance(out, str) or not os.path.isabs(out) or not out.endswith(".mp4"):
        raise JobError(f"out must be an absolute .mp4 path: {out!r}")
    if not isinstance(job["prompt"], str) or not job["prompt"].strip():
        raise JobError("prompt is empty")
    seed = job["seed"]
    if not _int(seed) or not 0 <= seed <= MAX_SEED:
        raise JobError(f"seed must be an integer 0..{MAX_SEED}: {seed!r}")
    w, h = job["width"], job["height"]
    if not _int(w) or not _int(h) or (w, h) not in SIZES:
        raise JobError(f"size {w!r}x{h!r} is not one of {sorted(SIZES)}")
    frames = job["frames"]
    if not _int(frames) or frames not in (FPS * s + 1 for s in range(2, 6)):
        raise JobError(f"frames must be 24*s+1 for s in 2..5: {frames!r}")
    if not isinstance(job.get("low_ram", False), bool):
        raise JobError("low_ram must be true or false")
    src = job.get("from")
    if src is not None:
        if not isinstance(src, dict) or not {"image", "bg", "prepared"} <= set(src):
            raise JobError("from must have image, bg and prepared")
        for k in ("image", "prepared"):
            if not isinstance(src[k], str) or not os.path.isabs(src[k]):
                raise JobError(f"from.{k} must be an absolute path")
        if not isinstance(src["bg"], str) or not HEX.match(src["bg"]):
            raise JobError(f"from.bg must be #rrggbb (lower case): {src['bg']!r}")
    return job


def _temp(directory: Path, suffix: str) -> str:
    directory.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(suffix=suffix, dir=str(directory), prefix=".tmp-")
    os.close(fd)
    return tmp


def _read_upright_srgb(image: str):
    """The picture as the eye sees it: EXIF orientation applied, ICC profile converted to sRGB."""
    import io

    from PIL import Image, ImageCms, ImageOps

    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        with Image.open(image) as im:
            im.load()
            up = ImageOps.exif_transpose(im)
            icc = up.info.get("icc_profile") or im.info.get("icc_profile")
            if icc and up.mode == "CMYK":
                # convert with the CMYK profile itself, not after Pillow's naive CMYK -> RGB
                try:
                    cmyk = ImageCms.ImageCmsProfile(io.BytesIO(icc))
                    srgb = ImageCms.createProfile("sRGB")
                    up = ImageCms.profileToProfile(up, cmyk, srgb, outputMode="RGB")
                    icc = None
                except (OSError, ImageCms.PyCMSError):
                    pass
            rgba = up.convert("RGBA")
    except (OSError, ValueError, Image.DecompressionBombError) as e:
        raise JobError(f"cannot read {image}: {e}") from e
    if icc:
        try:
            src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            alpha = rgba.getchannel("A")
            srgb = ImageCms.createProfile("sRGB")
            rgb = ImageCms.profileToProfile(rgba.convert("RGB"), src, srgb, outputMode="RGB")
            rgba = rgb.convert("RGBA")
            rgba.putalpha(alpha)
        except (OSError, ImageCms.PyCMSError):
            pass  # a broken profile: use the pixels as they are
    return rgba


def prepare_frame(image: str, bg: str, width: int, height: int, out: str) -> None:
    """Flatten onto bg and pad to width x height, keeping the whole picture (plan 3).
    Read/decode problems are JobError (exit 3); write problems are OSError (exit 1)."""
    from PIL import Image

    src = _read_upright_srgb(image)
    rgb = tuple(int(bg[i : i + 2], 16) for i in (1, 3, 5))
    flat = Image.new("RGBA", src.size, rgb + (255,))
    flat.alpha_composite(src)
    scale = min(width / src.width, height / src.height)
    w, h = max(1, round(src.width * scale)), max(1, round(src.height * scale))
    fitted = flat.convert("RGB").resize((w, h), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (width, height), rgb)
    canvas.paste(fitted, ((width - w) // 2, (height - h) // 2))
    tmp = _temp(Path(out).parent, ".png")
    try:
        canvas.save(tmp, format="PNG")
        os.replace(tmp, out)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def loops_called(distilled) -> set[str]:
    """Names DistilledPipeline._run_denoise_loop looks up: the loops must be module globals it
    calls, or the wrapper in Denoising would never fire."""
    fn = getattr(getattr(distilled, "DistilledPipeline", None), "_run_denoise_loop", None)
    code = getattr(fn, "__code__", None)
    return set(code.co_names) if code else set()


def check_env(lock: dict) -> Path:
    """The model folder, ready for offline generation with Gemma 4 (else EnvError, exit 2)."""
    path = models.model_path(lock)
    if not models.is_complete(path, lock):
        raise EnvError(f"{path} is not set up: run s2v clip setup --accept-ltx-license")
    problems = models.check_sizes(path, lock["model"]["files"])
    if problems:
        raise EnvError(f"{path}: {problems[0]}: run s2v clip setup --accept-ltx-license")
    if shutil.which("ffmpeg") is None:
        raise EnvError("ffmpeg is not installed: the runner writes the clip with it")
    try:
        from PIL import ImageCms, ImageOps  # noqa: F401
        from ltx_core_mlx.text_encoders.gemma.encoders.encoder_configurator import (
            select_text_encoder,
        )
        from ltx_pipelines_mlx import cli, distilled  # noqa: F401
    except Exception as e:
        raise EnvError(f"the runner does not load: {type(e).__name__}: {e}") from e
    called = loops_called(distilled)
    if not all(hasattr(distilled, n) for n in LOOPS) or not set(LOOPS) <= called:
        # the wrapper that tells "before denoising" from "while" would never fire
        raise EnvError("the runner changed: its distilled denoising loops were not found")
    if select_text_encoder(path) != lock["model"].get("text_encoder", "gemma4"):
        raise EnvError(f"{path} has no Gemma 4 text encoder: the runner would download another")
    return path


class Denoising:
    """Set once the pipeline enters a denoising loop: failures before it are environment faults.
    `watchdog` is set when the runner turns a macOS GPU watchdog error into sys.exit(1): that one
    is transient wherever it happens (text or image encoding too)."""

    started = False
    watchdog = False

    @classmethod
    def watch_watchdog(cls) -> None:
        try:
            from ltx_pipelines_mlx.utils import watchdog as wd
        except ImportError:
            return
        hint = wd.watchdog_hint

        def wrapped(e, _hint=hint):
            h = _hint(e)
            if h is not None:
                cls.watchdog = True
            return h

        wd.watchdog_hint = wrapped  # cli.main imports it from the module when it needs it

    @classmethod
    def watch(cls, module=None) -> None:
        if module is None:
            from ltx_pipelines_mlx import distilled as module
        for name in LOOPS:
            loop = getattr(module, name)

            def wrapped(*a, _loop=loop, **k):
                if not cls.started:
                    cls.started = True
                    emit("denoising")
                return _loop(*a, **k)

            setattr(module, name, wrapped)


def runner_argv(job: dict, model: Path, out: str) -> list[str]:
    argv = [
        "ltx-2-mlx", "generate", "--distilled", "--no-audio", "--quiet",
        "--model", str(model),
        "-W", str(job["width"]), "-H", str(job["height"]),
        "-f", str(job["frames"]), "--frame-rate", str(FPS),
        f"--prompt={job['prompt']}", "--seed", str(job["seed"]), "-o", out,
    ]  # fmt: skip
    if job.get("low_ram"):
        argv.append("--low-ram")
    if job.get("from"):
        argv += ["--image", job["from"]["prepared"], "0", "1.0"]
    return argv


def generate(job: dict, model: Path) -> float:
    """Run the runner in this process; the clip is renamed into place only when complete."""
    from ltx_pipelines_mlx import cli

    out = Path(job["out"])
    tmp = _temp(out.parent, ".mp4")
    started = time.monotonic()
    old = sys.argv
    sys.argv = runner_argv(job, model, tmp)
    try:
        cli.main()
        if not os.path.getsize(tmp):
            raise RuntimeError("the runner wrote an empty file")
        os.replace(tmp, out)
    finally:
        sys.argv = old
        if os.path.exists(tmp):
            os.unlink(tmp)
    return time.monotonic() - started


def failure_code(e: BaseException) -> int:
    """Exit code of a failure inside the runner (plan 5)."""
    if isinstance(e, SystemExit):
        # argparse (2) and the runner's own checks (a message) fail the same way every time;
        # its sys.exit(1) after denoising began is the GPU watchdog: a retry may work
        return 1 if (e.code == 1 and (Denoising.started or Denoising.watchdog)) else 2
    if "metal::malloc" in str(e).lower() or "[metal]" in str(e).lower():
        return 1  # out of GPU memory: the CLI retries with --low-ram
    return 1 if Denoising.started else 2


class Stopped(BaseException):
    pass


def _on_term(_signum, _frame):
    signal.signal(signal.SIGTERM, signal.SIG_IGN)  # a second one must not cut the unwinding short
    raise Stopped  # unwinds through the finally blocks that delete .tmp- files


def run(job_path: Path) -> int:
    try:
        return _run(job_path)
    except (Stopped, KeyboardInterrupt):
        emit("error", kind="stopped", message="stopped")
        return 130


def _run(job_path: Path) -> int:
    try:
        job = check_job(json.loads(job_path.read_text()))
    except (OSError, ValueError) as e:  # JobError and JSON errors are ValueErrors
        emit("error", kind="job", message=str(e))
        return 3
    emit("start", out=job["out"])
    try:
        model = check_env(models.load_lock())
    except Exception as e:  # anything before denoising is the environment (plan 5)
        emit("error", kind="env", message=f"{type(e).__name__}: {e}" if not isinstance(e, EnvError) else str(e))
        return 2
    try:
        if job.get("from"):
            f = job["from"]
            prepare_frame(f["image"], f["bg"], job["width"], job["height"], f["prepared"])
            emit("prepared", path=f["prepared"])
    except JobError as e:
        emit("error", kind="job", message=str(e))
        return 3
    except OSError as e:
        emit("error", kind="write", message=f"{type(e).__name__}: {e}")
        return 1
    Denoising.watch()
    Denoising.watch_watchdog()
    try:
        seconds = generate(job, model)
    except (Stopped, KeyboardInterrupt):
        raise
    except BaseException as e:  # SystemExit from the runner included
        traceback.print_exc()
        code = failure_code(e)
        kind = "watchdog" if Denoising.watchdog else "generate" if code == 1 else "env"
        message = "macOS GPU watchdog (display active)" if Denoising.watchdog else f"{type(e).__name__}: {e}"
        emit("error", kind=kind, message=message)
        return code
    emit("done", out=job["out"], seconds=round(seconds, 1))
    return 0


def smoke(out_dir: Path, low_ram: bool) -> int:
    job = {
        "out": str((out_dir / "smoke.mp4").resolve()),
        "prompt": "A calm lake at dawn, light mist, slow camera push-in, photorealistic.",
        "seed": 1,
        "width": 832,
        "height": 448,
        "frames": 49,
        "low_ram": low_ram,
        "from": None,
    }
    path = out_dir / "smoke-job.json"
    path.write_text(json.dumps(job))
    return run(path)


def main(argv: list[str] | None = None) -> int:
    os.environ["HF_HUB_OFFLINE"] = "1"  # before any huggingface_hub import (plan 5)
    models.exit_with_parent()
    signal.signal(signal.SIGTERM, _on_term)
    ap = argparse.ArgumentParser()
    ap.add_argument("job", nargs="?")
    ap.add_argument("--smoke", metavar="DIR")
    ap.add_argument("--low-ram", action="store_true")
    args = ap.parse_args(argv)
    if args.smoke:
        Path(args.smoke).mkdir(parents=True, exist_ok=True)
        return smoke(Path(args.smoke), args.low_ram)
    if not args.job:
        ap.error("give a job.json or --smoke DIR")
    return run(Path(args.job))


if __name__ == "__main__":
    sys.exit(main())
