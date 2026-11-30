"""Cut every motif out of one of the owner's illustration sheets.

Usage: python3 cut.py SHEET.png TAG OUT_DIR   (Python 3, Pillow)
       python3 cut.py --whole SHEET.png OUT.png   (a sheet that is one drawing)

The originals are the owner's PNG sheets 6, 8, 10, 11, 12 and 20; they stay in
the owner's archive, never in Git. The published decor was made with Pillow
12.1.1 (ImageMath.lambda_eval needs Pillow 10.3 or newer):

    for n in 6 8 10 11 12; do python3 cut.py SHEETS/$n.png s$n MOTIFS; done
    python3 cut.py --whole SHEETS/20.png MOTIFS/logo.png
    python3 build.py MOTIFS apps/storefront/public/decor

Other Pillow or libwebp builds give the same pictures, not necessarily the
same bytes.

Motifs are found as connected regions on a downscaled mask and saved as
TAG-NN.png, numbered in reading order, so names stay stable between runs.

Only the sheet's own paper colour becomes transparent. The owner's light
pink-cream paint (#e4ccc0) sits only about 29 levels from the cream paper, so
transparency follows the largest single-channel difference from the paper
with a narrow ramp (TRANSPARENT..OPAQUE): paint stays solid and only the paper
and soft edges fade. Edge pixels are un-mixed from the paper colour so no
paper-coloured fringe is left on another background.
"""
import re
import sys
from collections import deque

from PIL import Image, ImageChops, ImageFilter, ImageMath

# The largest sheet is 4271x5470 (23.4 MP); keep Pillow's guard for anything bigger.
Image.MAX_IMAGE_PIXELS = 50_000_000

DOWNSCALE = 8          # motif detection runs on a 1/8 copy of the sheet
FIND_LEVEL = 30        # luminance difference that marks a motif's core
REACH_LEVEL = 6        # any difference this large belongs to the motif (paint)
MIN_CORE = 300         # smaller cores are specks, not motifs
PAD = 24
MAX_H = 420
TRANSPARENT, OPAQUE = 4, 14


def channel_distance(im, paper):
    """Largest per-channel difference from the paper colour, as an L image."""
    diff = ImageChops.difference(im, Image.new('RGB', im.size, paper))
    r, g, b = diff.split()
    return ImageChops.lighter(ImageChops.lighter(r, g), b)


def regions(mask):
    """Connected regions of non-zero pixels: list of (bbox, pixel set)."""
    w, h = mask.size
    px = mask.load()
    seen, found = set(), []
    for y in range(h):
        for x in range(w):
            if not px[x, y] or (x, y) in seen:
                continue
            queue, pixels = deque([(x, y)]), set()
            seen.add((x, y))
            while queue:
                cx, cy = queue.popleft()
                pixels.add((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < w and 0 <= ny < h and px[nx, ny] and (nx, ny) not in seen:
                        seen.add((nx, ny))
                        queue.append((nx, ny))
            xs = [p[0] for p in pixels]
            ys = [p[1] for p in pixels]
            found.append(((min(xs), min(ys), max(xs) + 1, max(ys) + 1), pixels))
    return found


def motif_masks(sheet, paper):
    """Each motif's own region at 1/DOWNSCALE: its core, grown over attached paint."""
    small = sheet.resize((sheet.width // DOWNSCALE, sheet.height // DOWNSCALE))
    lum = ImageChops.difference(small, Image.new('RGB', small.size, paper)).convert('L')
    core = lum.point(lambda v: 255 if v > FIND_LEVEL else 0).filter(ImageFilter.MaxFilter(5))
    reach = channel_distance(small, paper).point(lambda v: 255 if v > REACH_LEVEL else 0)
    # No growing across gaps: separate pieces must stay separate motifs.
    reach = ImageChops.lighter(reach, core)
    reach_regions = regions(reach)
    owner = {}
    for index, (_, pixels) in enumerate(reach_regions):
        for p in pixels:
            owner[p] = index
    motifs, taken = [], set()
    for box, pixels in regions(core):
        if len(pixels) <= MIN_CORE:
            continue
        indices = frozenset(owner[p] for p in pixels if p in owner)
        own = set()
        for index in indices:
            own |= reach_regions[index][1]
        # A motif whose region another core already claimed is the same drawing.
        duplicate = bool(indices & taken)
        taken |= indices
        xs = [p[0] for p in own]
        ys = [p[1] for p in own]
        motifs.append((box, (min(xs), min(ys), max(xs) + 1, max(ys) + 1), own, small.size, duplicate))
    # Reading order of the cores, exactly as the first cut numbered them.
    motifs.sort(key=lambda m: (m[0][1] * DOWNSCALE // 400, m[0][0]))
    return motifs


def unmix(crop, alpha, paper):
    """Remove the paper's share from edge pixels: C = P + (pixel - P) / a."""
    a = alpha.point(lambda v: max(v, 1))
    bands = []
    for band, p in zip(crop.split(), paper):
        bands.append(ImageMath.lambda_eval(
            lambda e: e['convert'](e['min'](e['max'](p + (e['c'] - p) * 255 / e['a'], 0), 255), 'L'),
            c=band, a=a))
    return Image.merge('RGB', bands)


def key_alpha(sheet, paper):
    """Transparency of every pixel: paper fades, paint stays solid."""
    return channel_distance(sheet, paper).point(
        lambda v: 0 if v <= TRANSPARENT else 255 if v >= OPAQUE
        else (v - TRANSPARENT) * 255 // (OPAQUE - TRANSPARENT))


def cut_whole(sheet_path, out_path):
    """A sheet that is one drawing (the logo): key the paper, trim, keep size."""
    sheet = Image.open(sheet_path).convert('RGB')
    paper = sheet.getpixel((2, 2))
    alpha = key_alpha(sheet, paper)
    rgba = unmix(sheet, alpha, paper)
    rgba.putalpha(alpha)
    rgba.crop(alpha.getbbox()).save(out_path)
    print(out_path.rsplit('/', 1)[-1], 'paper', '#%02x%02x%02x' % paper)


def cut(sheet_path, tag, out_dir):
    sheet = Image.open(sheet_path).convert('RGB')
    paper = sheet.getpixel((2, 2))
    alpha_full = key_alpha(sheet, paper)
    motifs = motif_masks(sheet, paper)
    for i, (_, (x0, y0, x1, y1), own, size, duplicate) in enumerate(motifs):
        if duplicate:
            continue
        box = (max(0, x0 * DOWNSCALE - PAD), max(0, y0 * DOWNSCALE - PAD),
               min(sheet.width, x1 * DOWNSCALE + PAD), min(sheet.height, y1 * DOWNSCALE + PAD))
        own_img = Image.new('L', size, 0)
        op = own_img.load()
        for p in own:
            op[p] = 255
        own_img = own_img.filter(ImageFilter.MaxFilter(3)).resize(sheet.size).crop(box)
        alpha = ImageChops.multiply(alpha_full.crop(box), own_img)
        rgba = unmix(sheet.crop(box), alpha, paper)
        rgba.putalpha(alpha)
        rgba = rgba.crop(alpha.getbbox())
        if rgba.height > MAX_H:
            rgba = rgba.resize((round(rgba.width * MAX_H / rgba.height), MAX_H), Image.LANCZOS)
        rgba.save(f'{out_dir}/{tag}-{i:02d}.png')
    kept = sum(1 for m in motifs if not m[-1])
    print(tag, kept, 'motifs,', len(motifs) - kept, 'duplicates skipped, paper', '#%02x%02x%02x' % paper)


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == '--whole':
        cut_whole(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 4 and re.fullmatch(r'[A-Za-z0-9_-]+', sys.argv[2]):
        cut(*sys.argv[1:4])
    else:
        sys.exit('usage: python3 cut.py SHEET.png TAG OUT_DIR  (TAG: letters, digits, _ or -)\n'
                 '       python3 cut.py --whole SHEET.png OUT.png')
