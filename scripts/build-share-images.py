#!/usr/bin/env python3
"""
Link-preview (share) images for Facebook, WhatsApp, LinkedIn and X.

Facebook crops every link-preview image to 1.91:1 (1200 x 630). A picture of
any other shape loses its sides or its top and bottom - e.g. the wide
"Mool Mantra" banner on the Nitnem page lost "Mantra" off the right.

For each page's og:image this script makes a 1200 x 630 copy with the WHOLE
picture fitted inside (nothing cropped), on a matching plain background (for
pictures with a plain edge, like logos and text banners) or a soft blurred
copy of the picture itself (for photos and paintings). It then points the
page's og:image / twitter:image at that copy and adds og:image:width/height,
so Facebook knows the shape before it downloads the picture.

  python scripts/build-share-images.py          apply
  python scripts/build-share-images.py --dry    report only, write nothing
  python scripts/build-share-images.py --force  remake every share image

Safe to re-run. Run it AFTER scripts/seo-optimize.js (which picks each page's
og:image) and after adding pages.

Share images live in pictures/share/, mirroring the source picture's path
(lowercase, hyphens). data/share-images.json maps each share image back to
its original picture (used by build-sikh-history-pages.js for entity cards).
Pictures that are already 1.91:1 and at least 600 px wide are used as they are.
Hidden (noindex) pages are skipped.
"""
import json
import os
import re
import sys
from urllib.parse import quote, unquote

from PIL import Image, ImageFilter, ImageOps, ImageStat

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SITE = "https://sikhsinindia.com"
DEFAULT_SRC = "sikhsinindia.jpg"
SHARE_DIR = "pictures/share"
W, H = 1200, 630
MARGIN = 24
SKIP_DIRS = {".git", ".claude", ".cursor", ".vscode", ".github", "node_modules",
             "cloudflare-worker", "scripts", "data", "js"}
DRY = "--dry" in sys.argv
FORCE = "--force" in sys.argv

OG_RE = re.compile(r'(<meta\s+property=["\']og:image["\']\s+content=["\'])([^"\']*)(["\'][^>]*>)', re.I)
TW_RE = re.compile(r'(<meta\s+name=["\']twitter:image["\']\s+content=["\'])([^"\']*)(["\'][^>]*>)', re.I)
NOINDEX_RE = re.compile(r'<meta[^>]+name=["\']robots["\'][^>]*noindex', re.I)


def share_name(src_rel):
    """pictures/01-x/Foo Bar_01.JPG -> pictures/share/01-x/foo-bar-01.jpg"""
    rel = src_rel[len("pictures/"):] if src_rel.startswith("pictures/") else src_rel
    rel = os.path.splitext(rel)[0].lower()
    rel = re.sub(r"[\s_]+", "-", rel)
    rel = re.sub(r"-{2,}", "-", rel)
    return f"{SHARE_DIR}/{rel}.jpg"


def url_of(rel):
    return SITE + "/" + "/".join(quote(p) for p in rel.split("/"))


def resolve(src, page_rel):
    """og:image value -> repo-relative file path, or None if not ours/missing."""
    src = src.replace("&amp;", "&").strip()
    if not src:
        return None
    if src.startswith(SITE + "/"):
        rel = src[len(SITE) + 1:]
    elif src.startswith("/"):
        rel = src[1:]
    elif re.match(r"^[a-z]+:", src, re.I):
        return None
    else:
        rel = os.path.normpath(os.path.join(os.path.dirname(page_rel), src)).replace(os.sep, "/")
    rel = unquote(rel.split("?")[0].split("#")[0])
    path = os.path.join(ROOT, rel)
    if os.path.isfile(path) and re.search(r"\.(jpe?g|png|webp|gif)$", rel, re.I):
        return rel
    return None


def load_rgb(path):
    im = ImageOps.exif_transpose(Image.open(path))
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGB", im.size, (255, 255, 255))
        bg.paste(im, mask=im.split()[3])
        return bg
    return im.convert("RGB")


def border_stats(im):
    w, h = im.size
    s = max(2, int(min(w, h) * 0.03))
    strips = [im.crop((0, 0, w, s)), im.crop((0, h - s, w, h)),
              im.crop((0, 0, s, h)), im.crop((w - s, 0, w, h))]
    px = []
    for st in strips:
        sm = st.resize((max(1, st.width // 4), max(1, st.height // 4)))
        px.extend(sm.get_flattened_data() if hasattr(sm, "get_flattened_data") else sm.getdata())
    n = len(px)
    mean = tuple(sum(p[i] for p in px) / n for i in range(3))
    std = (sum(sum((p[i] - mean[i]) ** 2 for i in range(3)) for p in px) / (3 * n)) ** 0.5
    return tuple(int(round(c)) for c in mean), std


def make_share(src_path, out_path):
    im = load_rgb(src_path)
    w, h = im.size
    mean, std = border_stats(im)
    if std < 20:
        canvas = Image.new("RGB", (W, H), mean)
    else:
        # Blurred "cover" copy of the picture, a little darker, behind it.
        sc = max(W / w, H / h)
        small = im.resize((max(1, int(w * sc / 4)), max(1, int(h * sc / 4))), Image.BILINEAR)
        l = (small.width - W // 4) // 2
        t = (small.height - H // 4) // 2
        small = small.crop((l, t, l + W // 4, t + H // 4)).filter(ImageFilter.GaussianBlur(10))
        canvas = small.resize((W, H), Image.BILINEAR).point(lambda v: int(v * 0.7))
    sc = min((W - 2 * MARGIN) / w, (H - 2 * MARGIN) / h)
    fw, fh = max(1, round(w * sc)), max(1, round(h * sc))
    fg = im.resize((fw, fh), Image.LANCZOS)
    canvas.paste(fg, ((W - fw) // 2, (H - fh) // 2))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.save(out_path, "JPEG", quality=84, progressive=True)


def set_dims(html, og_match_end, width, height, eol):
    """Add/refresh og:image:width/height right after the og:image tag."""
    for key, val in (("height", height), ("width", width)):
        rx = re.compile(r'(<meta\s+property=["\']og:image:%s["\']\s+content=["\'])([^"\']*)(["\'][^>]*>)' % key, re.I)
        m = rx.search(html)
        if m:
            if m.group(2) != str(val):
                html = html[:m.start(2)] + str(val) + html[m.end(2):]
        else:
            # indent like the og:image line
            line_start = html.rfind("\n", 0, og_match_end) + 1
            indent = re.match(r"[ \t]*", html[line_start:]).group(0)
            tag = f'{eol}{indent}<meta property="og:image:{key}" content="{val}">'
            html = html[:og_match_end] + tag + html[og_match_end:]
    return html


def main():
    made, kept, pages_changed, fallback = 0, 0, 0, []
    mapping = {}
    done = {}  # src_rel -> (url, w, h)
    mp = os.path.join(ROOT, "data/share-images.json")
    prev = json.load(open(mp)) if os.path.exists(mp) else {}

    def share_for(src_rel):
        nonlocal made, kept
        if src_rel in done:
            return done[src_rel]
        with Image.open(os.path.join(ROOT, src_rel)) as im:
            im = ImageOps.exif_transpose(im)
            w, h = im.size
        if 1.85 <= w / h <= 1.97 and w >= 600:
            kept += 1
            done[src_rel] = (url_of(src_rel), w, h)
            return done[src_rel]
        out_rel = share_name(src_rel)
        out = os.path.join(ROOT, out_rel)
        if FORCE or not os.path.exists(out) or os.path.getmtime(out) < os.path.getmtime(os.path.join(ROOT, src_rel)):
            if not DRY:
                make_share(os.path.join(ROOT, src_rel), out)
            made += 1
        mapping["/" + out_rel] = "/" + src_rel
        done[src_rel] = (url_of(out_rel), W, H)
        return done[src_rel]

    for dp, dns, fns in os.walk(ROOT):
        dns[:] = [d for d in dns if d not in SKIP_DIRS and not (dp == ROOT and d == "pictures")]
        for fn in fns:
            if not fn.lower().endswith(".html"):
                continue
            path = os.path.join(dp, fn)
            rel = os.path.relpath(path, ROOT).replace(os.sep, "/")
            with open(path, "rb") as f:
                raw = f.read()
            html = raw.decode("utf-8", errors="surrogateescape")
            if NOINDEX_RE.search(html):
                continue
            m = OG_RE.search(html)
            if not m:
                continue
            eol = "\r\n" if "\r\n" in html else "\n"
            old = m.group(2)
            src_rel = resolve(old, rel)
            if src_rel and src_rel.startswith(SHARE_DIR + "/"):
                # Already a share image: rebuild from its original if known.
                orig = prev.get("/" + src_rel)
                src_rel = orig[1:] if orig and os.path.exists(os.path.join(ROOT, orig[1:])) else src_rel
            if not src_rel:
                fallback.append((rel, old))
                src_rel = DEFAULT_SRC
            if src_rel.startswith(SHARE_DIR + "/"):
                url, w, h = url_of(src_rel), W, H
            else:
                url, w, h = share_for(src_rel)
            new = html[:m.start(2)] + url + html[m.end(2):]
            m2 = OG_RE.search(new)
            new = set_dims(new, m2.end(), w, h, eol)
            t = TW_RE.search(new)
            if t:
                new = new[:t.start(2)] + url + new[t.end(2):]
            if new != html:
                pages_changed += 1
                if not DRY:
                    with open(path, "wb") as f:
                        f.write(new.encode("utf-8", errors="surrogateescape"))

    if not DRY:
        mp = os.path.join(ROOT, "data/share-images.json")
        old_map = json.load(open(mp)) if os.path.exists(mp) else {}
        old_map.update(mapping)
        with open(mp, "w") as f:
            json.dump(dict(sorted(old_map.items())), f, indent=1)
            f.write("\n")
    print(f"share images made: {made}, already the right shape: {kept}, pages updated: {pages_changed}")
    for rel, old in fallback:
        print(f"  missing picture -> default share image: {rel} (was {old!r})")


if __name__ == "__main__":
    main()
