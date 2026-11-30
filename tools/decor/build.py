"""Build the storefront's decor images from the motifs cut.py made.

Usage: python3 build.py MOTIF_DIR OUT_DIR   (Python 3, Pillow)

Writes houses-left.webp, houses-right.webp, village-row.webp,
houses-pattern.webp and logo.webp (from MOTIF_DIR/logo.png, see cut.py --whole).
The village row and pattern keep the first layout and sprig rotations (fixed
seed); the row's houses are cut level at their base so none floats. The side
strips are the owner's 2026-11-30 eight-house layout.
"""
import random
import sys

from PIL import Image

# Side houses (owner and client, 2026-11-30): eight different houses, each side
# alternating fanciful and ordinary, none of them in the village row except the
# church. They repeat down the page and stand behind the village row.
STRIPS = {
    'houses-left': ['s10-01', 's12-04', 's10-14', 's8-06'],
    'houses-right': ['s12-00', 's10-04', 's8-03', 's11-11'],
}
ROW = ['s6-00', 's8-02', 's10-02', 's6-03', 's12-01', 's8-00', 's11-04', 's6-01',
       's12-13', 's8-01', 's6-04', 's12-08', 's10-12', 's6-06', 's8-04', 's12-02',
       's11-22', 's6-02', 's8-06', 's12-12']
PATTERN = ['s10-00', 's11-00', 's10-10', 's11-03', 's10-11', 's11-08', 's10-13',
           's11-09', 's10-14', 's11-11', 's10-16', 's11-20', 's12-05', 's8-05',
           's12-14', 's8-03', 's12-09', 's6-05', 's8-07']
# Stand-alone sprigs. The first cut also counted three leaves of the pink
# house s11-12 as sprigs; with its paint kept they belong to that drawing, so
# s11-05, s11-06 and s11-10 now appear twice (there are no other free sprigs).
LEAVES = ['s11-01', 's11-02', 's11-05', 's11-06', 's11-07', 's11-10', 's11-13',
          's11-14', 's11-05', 's11-17', 's11-06', 's11-10', 's11-21', 's11-23']

# Side strips: 2x of the widest they show (14rem).
STRIP_W, MOTIF_W, STRIP_GAP = 448, 348, 174
# Village row: 2x of its 6rem height.
ROW_H, ROW_GAP, ROW_LEAF_H = 192, 45, 91
# A house's base: the lowest row at least this share of its widest low row.
GROUND_SHARE = 0.6
# Faint pattern: shown at 14% opacity and 37.5rem wide, so 1x and lossy alpha.
COLS, ROWS, CELL, HOUSE_H, LEAF_H = 5, 4, 160, 108, 50
# Logo: same width as the first export (shown at 4rem; next/image resizes it).
LOGO_W = 320


def load(lib, name):
    return Image.open(f'{lib}/{name}.png').convert('RGBA')


def fit(motif, height, max_width=None):
    width = motif.width * height / motif.height
    if max_width and width > max_width:
        height, width = height * max_width / width, max_width
    return motif.resize((max(1, round(width)), max(1, round(height))), Image.LANCZOS)


def save(image, path, quality, alpha_quality):
    clean = Image.new('RGBA', image.size)  # a fresh image carries no metadata
    clean.paste(image)
    clean.save(path, 'WEBP', quality=quality, alpha_quality=alpha_quality, method=6)
    print(path.rsplit('/', 1)[-1], clean.size)


def strip_motif(lib, name):
    m = load(lib, name)
    scale = MOTIF_W / max(m.width, m.height * 0.85)
    return m.resize((round(m.width * scale), round(m.height * scale)), Image.LANCZOS)


def strips(lib):
    """One repeating tile per side: every house centred in an equal cell, the
    same cell height on both sides, so the rhythm is even as the tiles repeat."""
    motifs = {side: [strip_motif(lib, n) for n in names] for side, names in STRIPS.items()}
    cell = max(m.height for ms in motifs.values() for m in ms) + STRIP_GAP
    for side, ms in motifs.items():
        image = Image.new('RGBA', (STRIP_W, cell * len(ms)), (0, 0, 0, 0))
        for i, m in enumerate(ms):
            slack = STRIP_W - m.width
            x = slack // 4 if i % 2 == 0 else slack - slack // 4
            image.alpha_composite(m, (x, i * cell + (cell - m.height) // 2))
        yield side, image


def grounded(motif):
    """Cut a house level at its base. Hand-drawn bases are uneven and some
    have a sprig below the walls, so the lowest pixels are a corner or a tip
    and the house would seem to float. The base is the lowest row at least
    GROUND_SHARE as wide as the widest row in the bottom third."""
    alpha = motif.getchannel('A').load()
    width, height = motif.size
    def solid(y):
        return sum(1 for x in range(width) if alpha[x, y] >= 128)
    widest = max(solid(y) for y in range(height * 2 // 3, height))
    if widest == 0:
        sys.exit('a village motif has no solid paint in its bottom third; check the cut')
    base = max(y for y in range(height * 2 // 3, height) if solid(y) >= GROUND_SHARE * widest)
    return motif.crop((0, 0, width, base + 1))


def standing(sprig):
    """Drop the transparent margin a rotation adds, so the stem touches the ground."""
    return sprig.crop(sprig.getchannel('A').point(lambda v: 255 if v >= 128 else 0).getbbox())


def row(lib, rng):
    parts = []
    for i, name in enumerate(ROW):
        parts.append(fit(grounded(load(lib, name)), ROW_H))
        if i % 2 == 1:
            leaf = fit(load(lib, LEAVES[i // 2 % len(LEAVES)]), ROW_LEAF_H)
            parts.append(standing(leaf.rotate(rng.uniform(-12, 12), expand=True, resample=Image.BICUBIC)))
    image = Image.new('RGBA', (sum(p.width for p in parts) + ROW_GAP * len(parts), ROW_H), (0, 0, 0, 0))
    x = ROW_GAP // 2
    for p in parts:
        image.alpha_composite(p, (x, ROW_H - p.height))
        x += p.width + ROW_GAP
    return image


def pattern(lib, rng):
    """Brick grid of houses with sprigs in the gaps; every sprite is also drawn
    shifted by the tile size, so the repeat has no seam."""
    tile_w, tile_h = COLS * CELL, ROWS * CELL
    image = Image.new('RGBA', (tile_w, tile_h), (0, 0, 0, 0))

    def place(sprite, cx, cy):
        for dx in (-tile_w, 0, tile_w):
            for dy in (-tile_h, 0, tile_h):
                x, y = cx + dx - sprite.width // 2, cy + dy - sprite.height // 2
                if -sprite.width < x < tile_w and -sprite.height < y < tile_h:
                    image.alpha_composite(sprite, (x, y))

    houses = PATTERN + PATTERN[:1]
    for r in range(ROWS):
        for c in range(COLS):
            cx = c * CELL + (CELL // 2 if r % 2 == 0 else 0)
            cy = r * CELL + CELL // 2
            place(fit(load(lib, houses[r * COLS + c]), HOUSE_H, 140), cx, cy)
            leaf = fit(load(lib, LEAVES[(r * COLS + c) % len(LEAVES)]), LEAF_H)
            place(leaf.rotate(rng.uniform(-35, 35), expand=True, resample=Image.BICUBIC), cx, cy + CELL // 2)
    return image.resize((600, 480), Image.LANCZOS)


def build(lib, out):
    for name, image in strips(lib):
        save(image, f'{out}/{name}.webp', 85, 90)
    rng = random.Random(20261128)  # row first, then pattern, as in the first build
    save(row(lib, rng), f'{out}/village-row.webp', 85, 80)
    save(pattern(lib, rng), f'{out}/houses-pattern.webp', 50, 40)
    logo = Image.open(f'{lib}/logo.png').convert('RGBA')
    save(logo.resize((LOGO_W, round(logo.height * LOGO_W / logo.width)), Image.LANCZOS),
         f'{out}/logo.webp', 85, 90)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: python3 build.py MOTIF_DIR OUT_DIR')
    build(*sys.argv[1:3])
