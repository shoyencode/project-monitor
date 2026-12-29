import { checkAccessibility, expect, test } from './support';

const NAME = 'Project Monitor';

/** Width and height written in the header of a PNG file. */
const pngSize = (file: Buffer) => `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`;

test('The browser is given everything it needs to install the application', async ({ page, request }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(NAME);
  const link = page.locator('link[rel="manifest"]');
  await expect(link).toHaveCount(1);
  const manifest = await (await request.get((await link.getAttribute('href')) ?? '')).json();
  expect(manifest).toMatchObject({ name: NAME, short_name: NAME, display: 'standalone', start_url: '/' });

  const icons: { src: string; sizes: string; type: string; purpose?: string }[] = manifest.icons;
  expect(icons.map((icon) => `${icon.sizes} ${icon.purpose ?? 'any'}`)).toEqual(
    expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable']),
  );
  for (const icon of icons) {
    expect(icon.type).toBe('image/png');
    const response = await request.get(icon.src);
    expect(response.headers()['content-type']).toBe('image/png');
    expect(pngSize(await response.body())).toBe(icon.sizes);
  }
});

test('An iPhone gets its own icon, and the browser bars follow light and dark', async ({ page, request }) => {
  await page.goto('/');
  const touchIcon = page.locator('link[rel="apple-touch-icon"]');
  await expect(touchIcon).toHaveCount(1);
  const icon = await request.get((await touchIcon.getAttribute('href')) ?? '');
  expect(icon.headers()['content-type']).toBe('image/png');
  expect(pngSize(await icon.body())).toBe('180x180');

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const colors = await page.evaluate(() => {
      const bar = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].find(
        (meta) => matchMedia(meta.media).matches,
      );
      const probe = document.body.appendChild(document.createElement('div'));
      probe.style.color = bar?.content ?? 'transparent';
      probe.style.backgroundColor = 'var(--background)';
      const { color, backgroundColor } = getComputedStyle(probe);
      probe.remove();
      return { bar: color, page: backgroundColor };
    });
    expect(colors.bar).toBe(colors.page);
  }
  await checkAccessibility(page);
});

test('The installed application keeps no server answer and gets new versions', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.headers()['cache-control']).toMatch(/no-cache|no-store|max-age=0, must-revalidate/);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  const kept = await page.evaluate(async () => ({
    workers: (await navigator.serviceWorker.getRegistrations()).length,
    caches: (await caches.keys()).length,
  }));
  expect(kept).toEqual({ workers: 0, caches: 0 });
});
