#!/usr/bin/env python3
"""Shrink the site's photos so the published site stays under GitHub Pages'
1 GB limit. Run by .github/workflows/shrink-photos.yml.

Every tracked .jpg/.jpeg/.png outside the tool folders is re-saved:
  - the long side is limited to MAX_SIDE pixels,
  - JPEGs are saved at quality JPEG_QUALITY (progressive, optimised),
  - PNGs are saved with a 256-colour palette (dithered), keeping transparency.
File names and formats stay the same, so no page needs changing. A file is
only replaced when the new one is at least MIN_SAVING smaller. Small files,
the root-level icons and animated images are left alone.

Set APPLY=true to write the files; otherwise it only reports.
"""
import io
import os
import subprocess
import sys

from PIL import Image, ImageOps

MAX_SIDE = 1400
JPEG_QUALITY = 78
MIN_BYTES = 80 * 1024
MIN_SAVING = 0.15
SKIP_PREFIXES = ("node_modules/", ".git/", ".github/", ".claude/", ".vscode/",
                 "cloudflare-worker/", "fonts/")
APPLY = os.environ.get("APPLY", "").lower() == "true"


def shrink_jpeg(im):
    icc = im.info.get("icc_profile")
    im = ImageOps.exif_transpose(im)
    if im.mode != "RGB":
        im = im.convert("RGB")
    if max(im.size) > MAX_SIDE:
        im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    out = io.BytesIO()
    kw = {"quality": JPEG_QUALITY, "optimize": True, "progressive": True}
    if icc:
        kw["icc_profile"] = icc
    im.save(out, "JPEG", **kw)
    return out.getvalue()


def shrink_png(im):
    im = ImageOps.exif_transpose(im)
    if max(im.size) > MAX_SIDE:
        im = im.copy()
        im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    if im.mode != "P":
        im = im.convert("RGBA").quantize(256, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
    out = io.BytesIO()
    im.save(out, "PNG", optimize=True)
    return out.getvalue()


def main():
    files = subprocess.check_output(["git", "ls-files", "-z"]).decode("utf-8").split("\0")
    before = after = changed = skipped = errors = checked = 0
    biggest = []
    for path in files:
        low = path.lower()
        ext = os.path.splitext(low)[1]
        if ext not in (".jpg", ".jpeg", ".png"):
            continue
        if "/" not in path or path.startswith(SKIP_PREFIXES):
            continue  # root-level favicons / app icons and tool folders
        try:
            size = os.path.getsize(path)
        except OSError:
            continue
        if size < MIN_BYTES:
            continue
        try:
            with open(path, "rb") as f:
                data = f.read()
            im = Image.open(io.BytesIO(data))
            if getattr(im, "is_animated", False) and getattr(im, "n_frames", 1) > 1:
                skipped += 1
                continue
            im.load()
            new = shrink_png(im) if ext == ".png" else shrink_jpeg(im)
        except Exception as e:  # unreadable or unusual file: leave it as it is
            errors += 1
            print(f"skip (error) {path}: {e}")
            continue
        before += size
        checked += 1
        if len(new) <= size * (1 - MIN_SAVING):
            after += len(new)
            changed += 1
            biggest.append((size - len(new), path, size, len(new)))
            if APPLY:
                with open(path, "wb") as f:
                    f.write(new)
        else:
            after += size

    mb = lambda n: n / 1048576
    lines = [
        f"{'Applied' if APPLY else 'Trial run (nothing written)'}",
        f"Images checked: {checked}",
        f"Images made smaller: {changed}  (skipped animated: {skipped}, unreadable: {errors})",
        f"Size of checked images: {mb(before):.1f} MB -> {mb(after):.1f} MB  (saves {mb(before - after):.1f} MB)",
        "",
        "Largest savings:",
    ]
    for saved, path, a, b in sorted(biggest, reverse=True)[:25]:
        lines.append(f"  {a // 1024:>6} KB -> {b // 1024:>5} KB  {path}")
    text = "\n".join(lines)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a") as f:
            f.write("```\n" + text + "\n```\n")


if __name__ == "__main__":
    sys.exit(main())
