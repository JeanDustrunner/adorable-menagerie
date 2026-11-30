import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

test.describe('site shell', () => {
  test('is Polish and kept out of search engines until go-live', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      /noindex/,
    );
  });

  test('shows the demonstration notice', async ({ page }) => {
    await page.goto('/');

    await expect(
      page.getByText(
        'Strona demonstracyjna. Wszystkie produkty i dane są fikcyjne',
      ),
    ).toBeVisible();
  });

  test('has one banner, one main and one content-info landmark', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(page.getByRole('banner')).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('contentinfo')).toHaveCount(1);
  });

  test('offers a skip link as the first tab stop that moves focus to the main content', async ({
    page,
  }) => {
    await page.goto('/');

    const skipLink = page.getByRole('link', { name: 'Przejdź do treści' });
    // Before focus it is parked above the viewport. toBeVisible() would pass even
    // there, so check the position.
    const parked = await skipLink.boundingBox();
    expect((parked?.y ?? 0) + (parked?.height ?? 0)).toBeLessThanOrEqual(0);

    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();
    const shown = await skipLink.boundingBox();
    expect(shown?.y).toBeGreaterThanOrEqual(0);

    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
  });

  test('links the brand name back to the home page', async ({ page }) => {
    await page.goto('/');

    await expect(
      page.getByRole('link', { name: 'Urocza Menażeria' }),
    ).toHaveAttribute('href', '/');
  });

  test('shows a Polish 404 page for an unknown address', async ({ page }) => {
    const response = await page.goto('/this-page-does-not-exist');

    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Nie znaleziono strony' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Strona główna' }),
    ).toBeVisible();
  });
});

test.describe('mobile menu', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('opens, reaches the catalog, and closes after navigating', async ({
    page,
  }) => {
    await page.goto('/');

    const nav = page.getByRole('navigation', { name: 'Główna nawigacja' });
    const button = nav.getByRole('button', { name: 'Menu' });
    const link = nav.getByRole('link', { name: 'Przytulanki' });

    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(link).toBeHidden();

    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(link).toBeVisible();

    await link.click();
    await expect(page).toHaveURL(/\/toys$/);
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(link).toBeHidden();
  });

  test('closes on Escape and returns focus to the button', async ({ page }) => {
    await page.goto('/');

    const nav = page.getByRole('navigation', { name: 'Główna nawigacja' });
    const button = nav.getByRole('button', { name: 'Menu' });
    await button.click();
    await nav.getByRole('link', { name: 'Przytulanki' }).focus();

    await page.keyboard.press('Escape');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();
  });
});

test.describe('side decoration', () => {
  // The side houses are painted on the element that wraps <main> and the
  // village row, so they can run on behind the village.
  function mainStyle(
    page: Page,
    property: 'backgroundImage' | 'backgroundSize',
  ) {
    return page.evaluate(
      (prop) =>
        getComputedStyle(
          (document.querySelector('main') as Element).parentElement as Element,
        )[prop],
      property,
    );
  }

  for (const width of [1536, 1920]) {
    test(`frames the content with illustrations at ${width} px, never under it`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('/toys');
      const image = await mainStyle(page, 'backgroundImage');
      expect(image).toContain('houses-left.webp');
      expect(image).toContain('houses-right.webp');

      const strip = parseFloat(await mainStyle(page, 'backgroundSize'));
      expect(strip).toBeGreaterThan(0);
      // Both strips sit 1.5rem (24 px) in from the window edges.
      const box = await page.getByRole('heading', { level: 1 }).boundingBox();
      const list = await page.getByRole('main').getByRole('list').boundingBox();
      expect(box?.x ?? 0).toBeGreaterThanOrEqual(24 + strip);
      expect((list?.x ?? 0) + (list?.width ?? 0)).toBeLessThanOrEqual(
        width - 24 - strip,
      );
    });
  }

  for (const width of [375, 1366]) {
    test(`uses a faint house pattern instead of side strips at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/toys');
      expect(await mainStyle(page, 'backgroundImage')).toBe('none');
      const layer = await page.evaluate(() => {
        const main = document.querySelector('main') as Element;
        const style = getComputedStyle(main, '::before');
        return {
          content: style.content,
          height: parseFloat(style.height),
          mainHeight: main.getBoundingClientRect().height,
          image: style.backgroundImage,
          zIndex: style.zIndex,
          pointerEvents: style.pointerEvents,
        };
      });
      expect(layer.image).toContain('houses-pattern.webp');
      // Declared styles survive even when no box is generated; these do not.
      expect(layer.content).not.toBe('none');
      expect(Math.abs(layer.height - layer.mainHeight)).toBeLessThan(1);
      // Painted behind the content, and never in the way of a click.
      expect(layer.zIndex).toBe('-1');
      expect(layer.pointerEvents).toBe('none');
      expect((await page.request.get('/decor/houses-pattern.webp')).ok()).toBe(
        true,
      );
    });
  }

  test('drops the faint pattern in forced-colours mode', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/toys');
    const pattern = await page.evaluate(
      () =>
        getComputedStyle(document.querySelector('main') as Element, '::before')
          .backgroundImage,
    );
    expect(pattern).toBe('none');
  });

  test('runs the side houses down behind the shadowed village row', async ({
    page,
  }) => {
    // Owner's choice (2026-11-30): houses repeat down the whole page and the
    // last ones stand behind the village, which has a soft shadow.
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.goto('/');
    const layout = await page.evaluate(() => {
      const main = document.querySelector('main') as Element;
      const wrapper = main.parentElement as Element;
      const village = main.nextElementSibling as Element;
      const style = getComputedStyle(wrapper);
      return {
        villageInWrapper: wrapper.contains(village),
        villageHidden: village.getAttribute('aria-hidden'),
        repeat: style.backgroundRepeat,
        wrapperBottom: wrapper.getBoundingClientRect().bottom,
        villageBottom: village.getBoundingClientRect().bottom,
        villageFilter: getComputedStyle(village).filter,
      };
    });
    expect(layout.villageInWrapper).toBe(true);
    expect(layout.villageHidden).toBe('true');
    // `no-repeat repeat`; some engines report it as the shorthand repeat-y.
    expect(['repeat-y', 'no-repeat repeat']).toContain(layout.repeat);
    // The houses reach the footer, so the village row stands in front of them.
    expect(layout.wrapperBottom).toBeCloseTo(layout.villageBottom, 0);
    expect(layout.villageFilter).toContain('drop-shadow');
  });

  test('drops the faint pattern for people who ask for more contrast', async ({
    page,
  }) => {
    await page.emulateMedia({ contrast: 'more' });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/toys');
    const pattern = await page.evaluate(
      () =>
        getComputedStyle(document.querySelector('main') as Element, '::before')
          .backgroundImage,
    );
    expect(pattern).toBe('none');
  });

  test('drops the faint pattern where the side strips show', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.goto('/toys');
    const pattern = await page.evaluate(
      () =>
        getComputedStyle(document.querySelector('main') as Element, '::before')
          .backgroundImage,
    );
    expect(pattern).toBe('none');
  });

  for (const width of [375, 1920]) {
    test(`puts a row of houses on top of the footer at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/toys');
      const row = page.locator('main + [aria-hidden="true"]');
      const image = await row.evaluate(
        (el) => getComputedStyle(el).backgroundImage,
      );
      expect(image).toContain('village-row.webp');
      expect((await page.request.get('/decor/village-row.webp')).ok()).toBe(
        true,
      );
      const rowBox = await row.boundingBox();
      const footerBox = await page.getByRole('contentinfo').boundingBox();
      expect(rowBox?.height ?? 0).toBeGreaterThan(40);
      // Full width, like the footer it stands on.
      expect(rowBox?.width).toBeCloseTo(footerBox?.width ?? 0, 0);
      expect(
        Math.abs(
          (rowBox?.y ?? 0) + (rowBox?.height ?? 0) - (footerBox?.y ?? 0),
        ),
      ).toBeLessThan(1);
    });
  }
});
