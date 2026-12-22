const XLSX = require('xlsx');

function createSheet(type = 'xlsx') {
  if (type === 'csv' || type === 'tsv') {
    const sep = type === 'csv' ? ',' : '\t';
    const bom = type === 'csv' ? '\uFEFF' : '';
    return Buffer.from(bom + '编号' + sep + '备注\r\n' +
      '00123' + sep + '"中文' + sep + '""引号""\n下一行"\r\n' +
      '00456' + sep + '已确认\r\n');
  }

  const book = XLSX.utils.book_new();
  const summary = XLSX.utils.aoa_to_sheet([
    ['十二月采购明细'],
    ['分类', '日期', '品名', '数量', '单价', '金额'],
    ['设备', 46000, '电子阅读器', 2, 1234.5, 2469],
    [null, 46001, '阅读灯', 3, 80, 240],
    ['图书', 46002, '精装绘本', 10, 45.5, 455],
    ['合计', null, null, null, null, 3164],
  ]);
  summary['!merges'] = ['A1:F1', 'A3:A4', 'A6:E6'].map(XLSX.utils.decode_range);
  for (const row of [3, 4, 5]) {
    summary['B' + row].z = type === 'ods' ? 'yyyy/mm/dd' : 'yyyy-mm-dd';
    summary['E' + row].z = '#,##0.00';
    summary['F' + row].z = '#,##0.00';
    summary['F' + row].f = 'D' + row + '*E' + row;
  }
  summary.F6.f = 'SUM(F3:F5)';
  summary.F6.z = '#,##0.00';
  XLSX.utils.book_append_sheet(book, summary, '采购明细');

  const notes = XLSX.utils.aoa_to_sheet([
    ['资料', '备注'],
    ['供应商网站', '<img src="https://example.invalid/cell.png">'],
  ]);
  XLSX.utils.cell_set_hyperlink(notes.A2, 'https://example.invalid/vendor');
  XLSX.utils.book_append_sheet(book, notes, '附注');

  if (type === 'numbers') {
    return XLSX.write(book, { type: 'buffer', bookType: type, numbers: require('xlsx/dist/xlsx.zahl.js') });
  }
  const data = XLSX.write(book, { type: 'buffer', bookType: type === 'xltx' ? 'xlsx' : type });
  if (type !== 'xltx') return data;

  // SheetJS reads templates but has no XLTX writer. Mark the workbook part
  // as an OOXML template so that the test exercises a real template package.
  const zip = XLSX.CFB.read(data, { type: 'buffer' });
  const types = XLSX.CFB.find(zip, '[Content_Types].xml');
  types.content = Buffer.from(types.content.toString().replace(
    'spreadsheetml.sheet.main+xml', 'spreadsheetml.template.main+xml'));
  types.size = types.content.length;
  return XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip' });
}

module.exports = { createSheet };
