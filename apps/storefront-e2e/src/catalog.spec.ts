import { test, expect } from '@playwright/test';

test.describe('catalog /toys', () => {
  test('is reached from the main navigation and has its own title', async ({
    page,
  }) => {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Główna nawigacja' })
      .getByRole('link', { name: 'Przytulanki' })
      .click();

    await expect(page).toHaveURL(/\/toys$/);
    await expect(page).toHaveTitle('Przytulanki | Adorable Menagerie');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Przytulanki' }),
    ).toBeVisible();
    await expect(
      page
        .getByRole('navigation', { name: 'Główna nawigacja' })
        .getByRole('link', { name: 'Przytulanki' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  test('lists only available items, newest first, with price and availability', async ({
    page,
  }) => {
    await page.goto('/toys');

    const cards = page.getByRole('main').getByRole('listitem');
    await expect(cards).toHaveCount(3);
    await expect(cards.getByRole('heading', { level: 2 })).toHaveText([
      'Smok Szafir',
      'Konik Karmel',
      'Lama Roberto',
    ]);
    await expect(cards.filter({ hasText: 'Lama Roberto' })).toContainText(
      'Ostatnia sztuka',
    );
    await expect(page.getByRole('main')).not.toContainText('Lama Rosa');
  });

  test('has no buy control or form anywhere (R5)', async ({ page }) => {
    await page.goto('/toys');
    await expect(page.getByRole('main').locator('button, form')).toHaveCount(0);

    await page.goto('/toys/konik-karmel');
    const main = page.getByRole('main');
    await expect(main.locator('form')).toHaveCount(0);
    // The only buttons are the photo thumbnails.
    await expect(
      main.locator('button:not([aria-label^="Zdjęcie "])'),
    ).toHaveCount(0);
  });

  test('a card is reached by tabbing from the top and opened with Enter', async ({
    page,
  }) => {
    await page.goto('/toys');

    // Tab from the top (skip link, brand, navigation) until the first card has
    // focus. Each retry presses Tab once more; it fails if the card is unreachable.
    const card = page.getByRole('link', { name: 'Smok Szafir' });
    await expect(async () => {
      await page.keyboard.press('Tab');
      await expect(card).toBeFocused({ timeout: 100 });
    }).toPass({ timeout: 5000 });

    // The ring is drawn on the stretched ::after; the card clips its overflow,
    // so the ring must be inset to stay visible (WCAG 2.4.7).
    const ring = await card.evaluate((el) => {
      const style = getComputedStyle(el, '::after');
      return { style: style.outlineStyle, offset: style.outlineOffset };
    });
    expect(ring.style).toBe('solid');
    expect(parseFloat(ring.offset)).toBeLessThanOrEqual(0);

    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/toys\/smok-szafir$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Smok Szafir' }),
    ).toBeVisible();
  });
});

test.describe('item detail /toys/[slug]', () => {
  test('shows an available item with photos, price, details and its title', async ({
    page,
  }) => {
    await page.goto('/toys/smok-szafir');

    await expect(page).toHaveTitle('Smok Szafir | Adorable Menagerie');
    const main = page.getByRole('main');
    // One large photo; the thumbnails are named buttons with decorative images.
    await expect(main.getByRole('img')).toHaveCount(1);
    await expect(main.getByRole('button', { name: /^Zdjęcie/ })).toHaveCount(4);
    await expect(main).toContainText('Dostępny');
    await expect(main.locator('dt').first()).toHaveText('Wymiary');
    await expect(
      main.getByRole('navigation', { name: 'Okruszki' }).getByRole('link', {
        name: 'Przytulanki',
      }),
    ).toHaveAttribute('href', '/toys');
  });

  test('every photo actually loads', async ({ page }) => {
    await page.goto('/toys/smok-szafir');

    const images = page.getByRole('main').locator('img');
    await expect(images).toHaveCount(5);
    for (const image of await images.all()) {
      await image.scrollIntoViewIfNeeded();
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
    }
  });

  test('shows a sold item as "W nowym domu" with its last price only in the details', async ({
    page,
  }) => {
    await page.goto('/toys/lama-rosa');

    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { level: 1, name: 'Lama Rosa' }),
    ).toBeVisible();
    await expect(main).toContainText('W nowym domu');
    await expect(main.locator('dt', { hasText: 'Ostatnia cena' })).toHaveCount(
      1,
    );
  });

  test('clicking a thumbnail shows that photo large, and the cover comes back', async ({
    page,
  }) => {
    await page.goto('/toys/smok-szafir');
    const main = page.getByRole('main');
    const large = main.getByRole('img');
    const coverAlt = await large.getAttribute('alt');
    const second = main.getByRole('button', { name: /^Zdjęcie 2 z 4/ });

    await second.click();
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await expect(large).not.toHaveAttribute('alt', coverAlt ?? '');
    await expect
      .poll(() => large.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);

    await main.getByRole('button', { name: /^Zdjęcie 1 z 4/ }).click();
    await expect(large).toHaveAttribute('alt', coverAlt ?? '');
  });

  test('keeps the frame and the current photo while a slow photo loads', async ({
    page,
  }) => {
    await page.goto('/toys/smok-szafir');
    const main = page.getByRole('main');
    const stage = main.locator('[aria-busy]');
    const before = await stage.boundingBox();
    const coverAlt = await main.getByRole('img').getAttribute('alt');

    // Hold the large version of photo 4 until the test lets it through.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => decodeURIComponent(url.href).includes('smok-szafir-4.jpg'),
      async (route) => {
        await gate;
        await route.continue();
      },
    );

    await main.getByRole('button', { name: /^Zdjęcie 4 z 4/ }).click();
    await expect(stage).toHaveAttribute('aria-busy', 'true');
    await expect(main.getByRole('img')).toHaveAttribute('alt', coverAlt ?? '');
    const spinner = stage.locator('span[aria-hidden="true"]');
    await expect
      .poll(() => spinner.evaluate((el) => getComputedStyle(el).opacity))
      .toBe('1');
    expect(await stage.boundingBox()).toEqual(before);

    release();
    await expect(stage).toHaveAttribute('aria-busy', 'false');
    await expect(main.getByRole('img')).toHaveAttribute(
      'alt',
      /czarodziejskiej czapce/,
    );
    await expect(spinner).toHaveCount(0);
    expect(await stage.boundingBox()).toEqual(before);
  });

  test('lays out the 3:4 frame and equal thumbnails before any photo loads', async ({
    page,
  }) => {
    // Photos are still on their way (held open): the layout must not wait for them.
    await page.route(
      /\/(_next\/image|photos\/)/,
      () => new Promise<void>(() => undefined),
    );
    await page.goto('/toys/smok-szafir', { waitUntil: 'domcontentloaded' });
    const main = page.getByRole('main');
    // Interactive means scripts ran, and scripts run only after the stylesheets.
    await expect(main.getByRole('button', { name: /^Zdjęcie/ })).toHaveCount(4);

    const frame = await main.locator('[aria-busy]').boundingBox();
    expect(frame?.width ?? 0).toBeGreaterThan(200);
    expect((frame?.width ?? 0) / (frame?.height ?? 1)).toBeCloseTo(0.75, 1);

    const widths = await main
      .locator('ul img')
      .evaluateAll((imgs) => imgs.map((i) => i.getBoundingClientRect().width));
    expect(widths).toHaveLength(4);
    expect(Math.min(...widths)).toBeGreaterThan(40);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);

    // The row never sticks out past the frame's edges.
    const row = await main.locator('ul').first().boundingBox();
    expect((row?.x ?? 0) + (row?.width ?? 0)).toBeLessThanOrEqual(
      (frame?.x ?? 0) + (frame?.width ?? 0) + 0.5,
    );
  });

  test('crops every photo to fill the frame', async ({ page }) => {
    await page.goto('/toys/smok-szafir');
    const main = page.getByRole('main');
    const frame = await main.locator('[aria-busy]').boundingBox();
    await main.getByRole('button', { name: /^Zdjęcie 4 z 4/ }).click();
    const square = main.getByRole('img', { name: /czarodziejskiej czapce/ });
    await expect(square).toHaveCSS('object-fit', 'cover');
    expect(await square.boundingBox()).toEqual(frame);
  });

  test('thumbnails work from the keyboard', async ({ page }) => {
    await page.goto('/toys/smok-szafir');
    const third = page
      .getByRole('main')
      .getByRole('button', { name: /^Zdjęcie 3 z 4/ });
    await third.focus();
    await page.keyboard.press('Enter');
    await expect(third).toHaveAttribute('aria-pressed', 'true');
  });

  for (const slug of ['prototyp-sowa', 'nie-ma-takiej-przytulanki']) {
    test(`returns the Polish 404 for ${slug}`, async ({ page }) => {
      const response = await page.goto(`/toys/${slug}`);

      expect(response?.status()).toBe(404);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Nie znaleziono strony' }),
      ).toBeVisible();
    });
  }
});

test.describe('item detail without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('links each thumbnail to the full photo instead', async ({ page }) => {
    await page.goto('/toys/smok-szafir');
    const main = page.getByRole('main');
    await expect(main.getByRole('button')).toHaveCount(0);
    const links = main.getByRole('link', { name: /^Zdjęcie \d+ z 4/ });
    await expect(links).toHaveCount(4);
    await expect(links.nth(1)).toHaveAttribute('href', /^\/photos\/.+\.jpg$/);
  });
});

test.describe('catalog on a phone', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('shows the catalog in two columns', async ({ page }) => {
    await page.goto('/toys');

    const cards = page.getByRole('main').getByRole('listitem');
    const first = await cards.nth(0).boundingBox();
    const second = await cards.nth(1).boundingBox();
    expect(first?.y).toBe(second?.y);
    expect((second?.x ?? 0) > (first?.x ?? 0)).toBe(true);
  });
});

// Owner feedback 2026-11-26: on large screens the page must not sprawl, and the
// cover photo plus the thumbnail row must be visible without scrolling.
for (const viewport of [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
]) {
  test.describe(`item detail at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('shows the cover and every thumbnail without scrolling', async ({
      page,
    }) => {
      await page.goto('/toys/smok-szafir');

      const images = page.getByRole('main').locator('img');
      await expect(images).toHaveCount(5);
      for (const image of await images.all()) {
        const box = await image.boundingBox();
        expect(box).not.toBeNull();
        expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
          viewport.height,
        );
      }
    });

    test('keeps the content within the site width, centred', async ({
      page,
    }) => {
      await page.goto('/toys/smok-szafir');

      const contentMax = 72 * 16;
      const breadcrumb = await page
        .getByRole('navigation', { name: 'Okruszki' })
        .boundingBox();
      const expectedLeft = Math.max(48, (viewport.width - contentMax) / 2);
      expect(Math.abs((breadcrumb?.x ?? 0) - expectedLeft)).toBeLessThan(2);
    });
  });
}
