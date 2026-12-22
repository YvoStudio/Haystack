const { test, expect, row } = require('./app-fixture.cjs');
const { documents } = require('./office-fixture.cjs');
const { createSheet } = require('./fixtures/sheets.cjs');

const modal = page => page.locator('#preview-modal');
const preview = page => modal(page).frameLocator('iframe.sheet-preview-frame');
const cell = (frame, address) => frame.locator(`td[data-address="${address}"]`);
const selectedTab = frame => frame.locator('button[role=tab][aria-selected=true]');

async function closePreview(page) {
  await modal(page).getByRole('button', { name: '×' }).click();
  await expect(modal(page)).toHaveCount(0);
}

test('XLSX shows merged cells, formatted values, cached formulas and safe sheet tabs', async ({ page }) => {
  const name = '采购明细 #2 ? %20.XLSX';
  const { reads, external } = await documents(page, [{ name, body: createSheet() }]);
  await row(page, name).locator('.file-name').click();
  const frame = preview(page);
  await expect(frame.locator('.sheet-preview')).toBeVisible();
  await expect(frame.locator('.sheet-scroll')).toBeVisible();
  await expect(selectedTab(frame)).toHaveText('采购明细');
  await expect(frame.locator('thead th').filter({ hasText: /^F$/ })).toBeVisible();
  await expect(frame.locator('tbody th').filter({ hasText: /^6$/ })).toBeVisible();
  await expect(cell(frame, 'A1')).toHaveText('十二月采购明细');
  await expect(frame.locator('td[colspan="6"]')).toHaveText('十二月采购明细');
  await expect(frame.locator('td[rowspan="2"]')).toHaveText('设备');
  await expect(cell(frame, 'B3')).toHaveText('2025-12-09');
  await expect(cell(frame, 'E3')).toHaveText('1,234.50');
  await expect(cell(frame, 'F6')).toHaveText('3,164.00');
  await cell(frame, 'F6').click();
  await expect(frame.locator('.sheet-address')).toHaveText('F6');
  await expect(frame.locator('.sheet-value')).toHaveText('=SUM(F3:F5)');
  await expect(frame.locator('.sheet-status')).toHaveText('6 行 × 6 列');

  await frame.getByRole('tab', { name: '附注' }).click();
  await expect(selectedTab(frame)).toHaveText('附注');
  await expect(cell(frame, 'A1')).toHaveText('资料');
  await expect(cell(frame, 'B2')).toHaveText('<img src="https://example.invalid/cell.png">');
  await expect(frame.locator('td img, td a[href]')).toHaveCount(0);
  await cell(frame, 'A2').click();
  await expect(frame.locator('.sheet-value')).toHaveText('供应商网站');
  await frame.getByRole('tab', { name: '采购明细' }).click();
  await expect(cell(frame, 'F6')).toHaveText('3,164.00');
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  expect(reads).toEqual(['/work/' + name]);
  expect(external).toEqual([]);
  expect(await page.evaluate(() => fixture.calls.some(c => c.command.startsWith('plugin:opener|')))).toBe(false);
});

test('XLS, ODS, XLSB, XLSM, XLTX and Numbers render both sheets offline', async ({ page }) => {
  const files = ['xls', 'ods', 'xlsb', 'xlsm', 'xltx', 'numbers'].map(type => ({
    name: '明细.' + type, body: createSheet(type),
  }));
  const { reads, external } = await documents(page, files);
  for (const { name } of files) {
    await row(page, name).locator('.file-name').click();
    const frame = preview(page);
    await expect(cell(frame, 'A1'), name).toHaveText('十二月采购明细');
    await expect(cell(frame, 'C3'), name).toHaveText('电子阅读器');
    await frame.getByRole('tab', { name: '附注' }).click();
    await expect(cell(frame, 'A2'), name).toHaveText('供应商网站');
    await closePreview(page);
  }
  expect(reads).toEqual(files.map(file => '/work/' + file.name));
  expect(external).toEqual([]);
});

test('UTF-8 CSV and TSV preserve leading zeros and quoted delimiters, quotes and line breaks', async ({ page }) => {
  const files = ['csv', 'tsv'].map(type => ({
    name: '编号.' + type, body: createSheet(type), sep: type === 'csv' ? ',' : '\t',
  }));
  await documents(page, files);
  for (const { name, sep } of files) {
    await row(page, name).locator('.file-name').click();
    const frame = preview(page);
    await expect(cell(frame, 'A1'), name).toHaveText('编号');
    await expect(cell(frame, 'A2'), name).toHaveText('00123');
    await expect(cell(frame, 'B2'), name).toHaveJSProperty('textContent', '中文' + sep + '"引号"\n下一行');
    await expect(cell(frame, 'B3'), name).toHaveText('已确认');
    await closePreview(page);
  }
});

test('a long CSV shows its preview limit and pages without changing row numbers', async ({ page }) => {
  const name = '记录.csv';
  const body = Buffer.from(Array.from({ length: 1001 }, (_, i) => '记录' + (i + 1)).join('\n'));
  await documents(page, [{ name, body }]);
  await row(page, name).locator('.file-name').click();
  const frame = preview(page);
  await expect(frame.locator('.sheet-status')).toContainText('仅显示 1000 行');
  await expect(cell(frame, 'A1')).toHaveText('记录1');
  const next = frame.getByRole('button', { name: '下一页' });
  await next.click();
  await expect(cell(frame, 'A501')).toHaveText('记录501');
  await expect(cell(frame, 'A1000')).toHaveText('记录1000');
  await expect(cell(frame, 'A1001')).toHaveCount(0);
  await expect(next).toBeDisabled();
  await frame.getByRole('button', { name: '上一页' }).click();
  await expect(cell(frame, 'A1')).toHaveText('记录1');
});

test('spreadsheet exports support GBK, a declared separator and BOM-marked UTF-16', async ({ page }) => {
  const files = [
    { name: '中文.csv', body: Buffer.from('7365703d3b0d0ad6d0cec43b30303132', 'hex') },
    { name: '制表.tsv', body: Buffer.from('\uFEFF中文\t0012', 'utf16le') },
  ];
  await documents(page, files);
  for (const { name } of files) {
    await row(page, name).locator('.file-name').click();
    await expect(cell(preview(page), 'A1')).toHaveText('中文');
    await expect(cell(preview(page), 'B1')).toHaveText('0012');
    await closePreview(page);
  }
});

test('the built-in blank Excel template opens as an empty grid', async ({ page }) => {
  const name = '新建.xlsx';
  const body = Buffer.from(await page.evaluate(() => FILE_TEMPLATE_B64.xlsx), 'base64');
  await documents(page, [{ name, body }]);
  await row(page, name).locator('.file-name').click();
  await expect(cell(preview(page), 'A1')).toBeVisible();
  await expect(preview(page).locator('.sheet-status')).toHaveText('空白工作表');
});

test('corrupt and oversized spreadsheets explain the failure and retain the system opener', async ({ page }) => {
  const files = [
    { name: '损坏.xlsx', body: Buffer.from([0x50, 0x4b, 3, 4]), error: /无法|损坏|失败|错误|无效|不支持/ },
    { name: '超限.xls', size: 32 * 1024 * 1024 + 1, error: /32\s*Mi?B|过大|超过/ },
  ];
  const { reads } = await documents(page, files);
  for (const { name, error } of files) {
    await row(page, name).locator('.file-name').click();
    await expect(modal(page).locator('.office-status')).toContainText(error);
    await expect(modal(page).getByRole('button', { name: '打开', exact: true })).toBeEnabled();
    await closePreview(page);
  }
  expect(reads).toEqual(['/work/损坏.xlsx']);
});
