const { test, expect } = require('./app-fixture.cjs');

const dragRegions = ['.logo-bar', '.logo', '.tabs-bar', '#tabList'];

test.describe('macOS title bar', () => {
  test.use({ macOS: true });

  test('the first row aligns with the tabs and leaves controls clickable', async ({ page }) => {
    for (const selector of dragRegions) {
      await expect(page.locator(selector)).toHaveAttribute('data-tauri-drag-region');
    }
    const left = await page.locator('.logo-bar').boundingBox();
    const right = await page.locator('.tabs-bar').boundingBox();
    expect(left.y).toBeCloseTo(right.y, 0);
    expect(left.height).toBeCloseTo(right.height, 0);
    const logo = page.locator('.logo');
    await expect(logo).toBeVisible();
    await expect(logo).toHaveText('Haystack');
    expect((await logo.boundingBox()).x).toBeGreaterThanOrEqual(72);

    await page.locator('#btnNewTab').click();
    await expect(page.getByRole('tab')).toHaveCount(2);
    await expect(page.locator(':is(button, .folder-tab, [role="tab"])[data-tauri-drag-region]')).toHaveCount(0);
    await page.getByRole('tab').first().click();
    await expect(page.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  });

  test('a full tab strip keeps a window drag target beside the new-tab button', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    for (let i = 0; i < 5; i++) await page.locator('#btnNewTab').click();
    await expect(page.getByRole('tab')).toHaveCount(6);
    await expect.poll(() => page.locator('#tabList').evaluate(list => list.scrollWidth - list.clientWidth)).toBe(0);
    const draggable = await page.locator('#btnNewTab').evaluate(button => {
      const { right, top, height } = button.getBoundingClientRect();
      return document.elementFromPoint(right + 20, top + height / 2)?.hasAttribute('data-tauri-drag-region');
    });
    expect(draggable).toBe(true);
  });

  test('the narrowest sidebar fits all three buttons beside the native window controls', async ({ page }) => {
    await page.locator('#resizeHandle').hover();
    await page.mouse.down();
    await page.mouse.move(180, 300, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator('.sidebar')).toHaveCSS('width', '180px');
    await expect(page.locator('.logo')).toBeHidden();
    const buttons = page.locator('.logo-actions button:visible');
    await expect(buttons).toHaveCount(3);
    let edge = 72;
    for (const button of await buttons.all()) {
      const box = await button.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(edge);
      edge = box.x + box.width;
    }
    expect(edge).toBeLessThanOrEqual(180);
    await page.locator('#btnSettings').click();
    await expect(page.locator('#settings-modal')).toBeVisible();
  });
});

test('other platforms keep the standard sidebar without macOS drag regions', async ({ page }) => {
  // The test runner itself may be on macOS.
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32' }));
  await page.reload();
  await expect(page.getByRole('tab')).toHaveCount(1);
  await expect(page.locator('.logo')).toBeVisible();
  expect((await page.locator('.logo').boundingBox()).x).toBeLessThan(72);
  for (const selector of dragRegions) {
    await expect(page.locator(selector)).not.toHaveAttribute('data-tauri-drag-region');
  }
});
