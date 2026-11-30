// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const PAINT = [0xe4, 0xcc, 0xc0] as const;
// Share of visible pixels that must be solid pale paint (see the paint test).
const MIN_SOLID_PAINT: Readonly<Record<string, number>> = {
  'houses-left.webp': 0.05,
  'houses-right.webp': 0.05,
  'houses-pattern.webp': 0.05,
  'village-row.webp': 0.1,
};

// Decor art (the owner's illustrations, rights confirmed 2026-11-27) ships only as
// small web exports with no metadata, like the photos (spec 5.1).
const decorDir = resolve(import.meta.dirname, '../../public/decor');
const files = readdirSync(decorDir);
const MAX_BYTES = 250_000;
// The faint pattern loads on every page below 96rem and shows at 14% opacity,
// so it gets a much tighter budget.
const MAX_PATTERN_BYTES = 60_000;
// The village row loads on every page at every width. The owner chose a sharp
// 2x export (192 px tall for a 6rem row) over a lighter 1x one (2026-11-30).
const MAX_VILLAGE_ROW_BYTES = 230_000;

function maxBytes(file: string): number {
  if (file === 'houses-pattern.webp') return MAX_PATTERN_BYTES;
  if (file === 'village-row.webp') return MAX_VILLAGE_ROW_BYTES;
  return MAX_BYTES;
}

function pixels(file: string) {
  return sharp(resolve(decorDir, file))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
}

function webpChunks(data: Buffer): string[] {
  expect(data.toString('latin1', 0, 4)).toBe('RIFF');
  expect(data.toString('latin1', 8, 12)).toBe('WEBP');
  const chunks: string[] = [];
  let offset = 12;
  while (offset + 8 <= data.length) {
    chunks.push(data.toString('latin1', offset, offset + 4));
    const size = data.readUInt32LE(offset + 4);
    offset += 8 + size + (size % 2);
  }
  return chunks;
}

describe('decor images', () => {
  it('has the logo, both side strips, the faint pattern and the village row', () => {
    expect(files.sort()).toEqual([
      'houses-left.webp',
      'houses-pattern.webp',
      'houses-right.webp',
      'logo.webp',
      'village-row.webp',
    ]);
  });

  // The owner paints doors, panes, panels and pale leaves in a light pink-cream
  // (#e4ccc0). An earlier cut keyed it out with the cream paper, so those parts
  // were see-through and showed the page.
  it.each(files)('%s keeps the light paint opaque', async (file) => {
    const { data, info } = await pixels(file);
    let visible = 0;
    let paint = 0;
    let seeThrough = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      if (data[i + 3] === 0) continue;
      visible += 1;
      const nearPaint =
        Math.abs(data[i] - PAINT[0]) <= 10 &&
        Math.abs(data[i + 1] - PAINT[1]) <= 10 &&
        Math.abs(data[i + 2] - PAINT[2]) <= 10;
      if (!nearPaint) continue;
      paint += 1;
      if (data[i + 3] < 128) seeThrough += 1;
    }
    // Paint cut down to alpha 0 loses its colour and cannot be found, so the
    // houses must also show enough solid paint. The first cut had 0-7.7%; the
    // re-cut 7.1-12.2%. The logo has no pale paint.
    expect((paint - seeThrough) / visible).toBeGreaterThanOrEqual(
      MIN_SOLID_PAINT[file] ?? 0,
    );
    // Soft edges are partly transparent; painted areas are not.
    expect(seeThrough).toBeLessThanOrEqual(paint * 0.1);
  });

  // Keying paint by its distance from the paper left whole drawings faint; on
  // a page that is not the paper colour they look washed out. Not the logo: a
  // thin one-ink line drawing, whose scaled-down strokes are mostly soft edge
  // (its full-size cut is 4% faint, the 320 px export about 45%).
  const paintings = files.filter((file) => file !== 'logo.webp');
  it.each(paintings)(
    '%s is solid paint with soft edges, not faint',
    async (file) => {
      const { data, info } = await pixels(file);
      let visible = 0;
      let faint = 0;
      for (let i = 3; i < data.length; i += info.channels) {
        if (data[i] === 0) continue;
        visible += 1;
        if (data[i] < 128) faint += 1;
      }
      // The first cut: strips 12.4% and 15.5%, pattern 15.2%. The re-cut: 4.5-10.6%.
      expect(faint).toBeLessThanOrEqual(visible * 0.12);
    },
  );

  // The row stands on the footer: hand-drawn bases are uneven, so the houses
  // are cut level at their base. A floating or tilted house is narrower at
  // the bottom row than a little above it.
  it('stands every house of the village row on the ground', async () => {
    const { data, info } = await pixels('village-row.webp');
    const { width, height, channels } = info;
    const solid = (x: number, y: number) =>
      data[(y * width + x) * channels + 3] >= 128;
    // Houses are runs of columns with any paint (gaps under 6 px joined, so
    // the windmill's sails stay with the mill) that reach at least 150 px up;
    // shorter runs are sprigs.
    const runs: Array<[number, number]> = [];
    for (let x = 0; x < width; x += 1) {
      let painted = false;
      for (let y = 0; y < height && !painted; y += 1) painted = solid(x, y);
      if (!painted) continue;
      const last = runs.at(-1);
      if (last && x - last[1] < 6) last[1] = x;
      else runs.push([x, x]);
    }
    const tallest = (from: number, to: number) => {
      for (let y = 0; y < height; y += 1) {
        for (let x = from; x <= to; x += 1) if (solid(x, y)) return height - y;
      }
      return 0;
    };
    const solidInRow = (from: number, to: number, y: number) => {
      let count = 0;
      for (let x = from; x <= to; x += 1) if (solid(x, y)) count += 1;
      return count;
    };
    const houses = runs.filter(([from, to]) => tallest(from, to) >= 150);
    expect(houses.length).toBeGreaterThanOrEqual(15);
    for (const [from, to] of houses) {
      let widest = 0;
      for (let y = height - 30; y < height; y += 1) {
        widest = Math.max(widest, solidInRow(from, to, y));
      }
      // A house floating well above the ground has no paint down here at all.
      expect(widest).toBeGreaterThan(0);
      // The bottom row is as wide as the house's base, not a corner or tip.
      expect(solidInRow(from, to, height - 1)).toBeGreaterThanOrEqual(
        widest * 0.6,
      );
    }
  });

  it.each(files)(
    '%s is a small WebP with no EXIF, XMP or ICC chunk',
    (file) => {
      const data = readFileSync(resolve(decorDir, file));
      expect(data.length).toBeLessThanOrEqual(maxBytes(file));
      const chunks = webpChunks(data);
      expect(chunks).not.toContain('EXIF');
      expect(chunks).not.toContain('XMP ');
      expect(chunks).not.toContain('ICCP');
    },
  );
});
