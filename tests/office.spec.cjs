const { test, expect, row } = require('./app-fixture.cjs');
const { documents } = require('./office-fixture.cjs');
const { createPptx } = require('./fixtures/slides.cjs');
const { createDocx } = require('./fixtures/docx.cjs');
const { createSheet } = require('./fixtures/sheets.cjs');
const JSZip = require('jszip');

const frame = page => page.frameLocator('#preview-modal iframe.office-preview-frame');

test('oversized repeated ODS cells are rejected before spreadsheet expansion', async ({ page }) => {
  const zip = new JSZip();
  zip.file('content.xml', `<office:document-content
    xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
    xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0">
    <office:body><office:spreadsheet><table:table>
      <table:table-row table:number-rows-repeated="1000">
        <table:table-cell table:number-columns-repeated="600" office:value-type="float" office:value="1"/>
      </table:table-row>
    </table:table></office:spreadsheet></office:body>
  </office:document-content>`);
  const name = '超大内容.ods';
  await documents(page, [{ name, body: await zip.generateAsync({ type: 'nodebuffer' }) }]);
  await row(page, name).locator('.file-name').click();
  await expect(page.locator('#preview-modal .office-status')).toContainText('解压后过大');
});

test('Word templates, slide shows, templates and macro-enabled files open as static content', async ({ page }) => {
  const variants = {
    dotx: 'openxmlformats-officedocument.wordprocessingml.template.main',
    docm: 'ms-word.document.macroEnabled.main',
    ppsx: 'openxmlformats-officedocument.presentationml.slideshow.main',
    potx: 'openxmlformats-officedocument.presentationml.template.main',
    pptm: 'ms-powerpoint.presentation.macroEnabled.main',
  };
  const files = [];
  for (const [ext, type] of Object.entries(variants)) {
    const word = ext.startsWith('d');
    const zip = await JSZip.loadAsync(word ? await createDocx() : await createPptx());
    const path = '[Content_Types].xml';
    const types = await zip.file(path).async('string');
    const main = word ? 'wordprocessingml.document' : 'presentationml.presentation';
    zip.file(path, types.replace('openxmlformats-officedocument.' + main + '.main', type));
    files.push({ name: '样例.' + ext, body: await zip.generateAsync({ type: 'nodebuffer' }), word });
  }
  const { external } = await documents(page, files);
  for (const { name, word } of files) {
    await row(page, name).locator('.file-name').click();
    await expect(frame(page).getByText(word ? '中文文档预览' : '春季读书会')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#preview-modal')).toHaveCount(0);
  }
  expect(external).toEqual([]);
});

test.describe('Finder Office previews', () => {
  test.use({ macOS: true });
  test('opening Excel then PowerPoint through Finder replaces the preview and supports immediate keyboard navigation', async ({ page }) => {
    const files = [
      { name: '收支 #50%.xlsx', body: createSheet() },
      { name: '分享 #50%.pptx', body: await createPptx() },
    ];
    const { reads, external } = await documents(page, files, '/home/Alpha');
    for (const [i, { name }] of files.entries()) {
      await page.evaluate(file => {
        sessionStorage.setItem('fixture.finderRequests', JSON.stringify([{ root: fixture.cfg.roots[0], dir: 'Alpha', file }]));
        fixture.emit('haystack:finder-open');
      }, name);
      const target = i === 0
        ? frame(page).getByRole('cell', { name: '十二月采购明细', exact: true })
        : frame(page).getByText('春季读书会', { exact: true });
      await expect(target).toBeVisible();
    }
    await page.keyboard.press('ArrowRight');
    await expect(frame(page).getByText('四月共读', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row(page, files[1].name)).toHaveClass(/highlight/);
    expect(reads).toEqual(files.map(f => '/home/Alpha/' + f.name));
    expect(external).toEqual([]);
  });
});
