// The preview frame receives only bytes. Never insert workbook HTML, follow
// hyperlinks or evaluate a formula. Only cached results are available here.
const SHEET_ROWS = 1000;
const SHEET_COLUMNS = 128;

function decodeSheetText(bytes) {
  const [a, b] = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // 兼容中文 Windows 上保存的非 UTF-8 CSV。
    return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
  }
}

// Preserve leading zeros, dates and formulas as plain text in CSV and TSV.
function readDelimitedSheet(bytes, delimiter) {
  const text = decodeSheetText(bytes);
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw new Error('Invalid text');
  const rows = [];
  const separator = delimiter === ',' && /^sep=([,;\t|])\r?\n/i.exec(text);
  if (separator) delimiter = separator[1];
  let pos = separator ? separator[0].length : 0, width = 0;
  while (pos < text.length && rows.length < SHEET_ROWS) {
    const row = [];
    let column = 0;
    for (;;) {
      let value;
      if (text[pos] === '"') {
        const start = ++pos;
        for (;;) {
          pos = text.indexOf('"', pos);
          if (pos < 0) throw new Error('Unclosed quote');
          if (text[pos + 1] !== '"') break;
          pos += 2;
        }
        value = text.slice(start, pos++).replace(/""/g, '"');
      } else {
        const start = pos;
        while (pos < text.length && text[pos] !== delimiter && text[pos] !== '\r' && text[pos] !== '\n') pos++;
        value = text.slice(start, pos);
      }
      if (column < SHEET_COLUMNS && value) row[column] = { t: 's', v: value };
      column++;
      if (text[pos] !== delimiter) break;
      pos++;
    }
    if (text[pos] === '\r') pos++;
    else if (pos < text.length && text[pos] !== '\n') throw new Error('Invalid delimiter');
    if (text[pos] === '\n') pos++;
    width = Math.max(width, column);
    row.length = Math.min(column, SHEET_COLUMNS);
    rows.push(row);
  }
  return { '!data': rows, '!partial': pos < text.length || width > SHEET_COLUMNS };
}

function readPreviewSheets(bytes, ext) {
  if (ext === 'csv' || ext === 'tsv') {
    return [{ name: ext.toUpperCase(), sheet: readDelimitedSheet(bytes, ext === 'csv' ? ',' : '\t') }];
  }

  // Reject mislabelled binary files before SheetJS can fall back to plaintext.
  const data = new Uint8Array(bytes);
  const starts = (...signature) => signature.every((byte, i) => data[i] === byte);
  const xls = starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1) ||
    (data[0] === 9 && [0, 2, 4, 8].includes(data[1]));
  if (ext === 'xls' ? !xls : !starts(0x50, 0x4b, 3, 4)) throw new Error('Invalid signature');
  const book = XLSX.read(data, {
    dense: true, sheetRows: SHEET_ROWS, cellStyles: ext !== 'ods',
    cellNF: true, cellText: ext !== 'ods',
    cellFormula: true, cellHTML: false, bookVBA: false, dateNF: 'yyyy-mm-dd',
  });
  const sheets = book.SheetNames
    .filter((name, i) => !book.Workbook?.Sheets?.[i]?.Hidden && book.Sheets[name] && !book.Sheets[name]['!type'])
    .map(name => ({ name, sheet: book.Sheets[name] }));
  if (!sheets.length) throw new Error('No visible worksheets');
  return sheets;
}

function sheetText(cell) {
  if (cell?.v == null) return cell?.f ? '=' + cell.f : '';
  if (cell.t === 's') return cell.v;
  return String(cell.w ?? XLSX.utils.format_cell(cell));
}

function sheetWidth(sheet, column) {
  const meta = sheet['!cols']?.[column];
  const px = meta?.wpx || meta?.wch * 7;
  if (px > 0) return Math.max(44, Math.min(420, px));
  let width = 96;
  for (let r = 0; r < 50 && width < 260; r++) {
    const text = sheetText(sheet['!data']?.[r]?.[column]).slice(0, 40);
    width = Math.max(width, 18 + text.replace(/[^\x00-\xff]/g, 'xx').length * 7);
  }
  return Math.min(260, width);
}

// Clip merges to visible cells on this page. Never expand a raw workbook range
// into an array: even a tiny workbook can declare millions of empty rows.
function pageMerges(sheet, rows, columns) {
  const covered = new Map();
  for (const { s, e } of sheet['!merges'] || []) {
    if (e.r < rows[0] || s.r > rows[rows.length - 1] || s.c >= SHEET_COLUMNS) continue;
    const rr = rows.filter(r => r >= s.r && r <= e.r);
    const cc = columns.filter(c => c >= s.c && c <= e.c);
    if (!rr.length || !cc.length) continue;
    for (const r of rr) for (const c of cc) {
      const key = r * SHEET_COLUMNS + c;
      if (covered.has(key)) throw new Error('Overlapping cells');
      covered.set(key, null);
    }
    covered.set(rr[0] * SHEET_COLUMNS + cc[0], { start: s, rows: rr.length, columns: cc.length });
  }
  return covered;
}

function paintSheetCell(td, cell) {
  const text = sheetText(cell);
  td.textContent = text.length > 1024 ? text.slice(0, 1024) + '…' : text;
  if (cell?.t === 'n' || cell?.t === 'd') td.style.textAlign = 'right';
  if (cell?.t === 'b') td.style.textAlign = 'center';
  if (cell?.f) td.title = cell.v == null ? '公式没有缓存结果' : '公式结果来自文件缓存';
  const style = cell?.s;
  const rgb = style?.fgColor?.rgb?.slice(-6);
  if (style?.patternType !== 'solid' || !/^[\da-f]{6}$/i.test(rgb)) return;
  td.style.backgroundColor = '#' + rgb;
  const [r, g, b] = rgb.match(/../g).map(part => parseInt(part, 16));
  if (0.3 * r + 0.59 * g + 0.11 * b < 130) td.style.color = 'white';
}

async function renderSheet(bytes, container, ext) {
  const sheets = readPreviewSheets(bytes, ext);
  const add = (parent, tag, cls, text = '') => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  container.replaceChildren();
  container.classList.add('sheet-preview');
  const bar = add(container, 'div', 'sheet-bar');
  const address = add(bar, 'span', 'sheet-address');
  add(bar, 'i', 'sheet-fx', 'fx');
  const value = add(bar, 'div', 'sheet-value');
  add(bar, 'span', 'sheet-mode', '只读');
  const view = add(container, 'div', 'sheet-scroll');
  view.tabIndex = 0;
  const footer = add(container, 'div', 'sheet-footer');
  const tabs = add(footer, 'div', 'sheet-tabs');
  tabs.setAttribute('role', 'tablist');
  const status = add(footer, 'span', 'sheet-status');
  const prev = add(footer, 'button', 'sheet-step', '上一页');
  const next = add(footer, 'button', 'sheet-step', '下一页');
  let current = 0, page = 0;
  sheets.forEach(({ name }, i) => {
    const tab = add(tabs, 'button', 'sheet-tab', name);
    tab.setAttribute('role', 'tab');
    tab.onclick = () => { current = i; page = 0; draw(); };
  });
  prev.onclick = () => { page--; draw(); };
  next.onclick = () => { page++; draw(); };

  function draw() {
    const { sheet, name } = sheets[current];
    Array.from(tabs.children).forEach((tab, i) => tab.setAttribute('aria-selected', String(i === current)));
    const data = sheet['!data'] || [];
    const ref = sheet['!fullref'] || sheet['!ref'];
    const last = ref ? XLSX.utils.decode_range(ref).e : { r: -1, c: -1 };
    let height = Math.max(data.length, last.r + 1), width = last.c + 1;
    for (const { e } of sheet['!merges'] || []) {
      height = Math.max(height, e.r + 1);
      width = Math.max(width, e.c + 1);
    }
    for (let r = 0; r < Math.min(height, SHEET_ROWS); r++) width = Math.max(width, data[r]?.length || 0);
    const clipped = sheet['!partial'] || height > SHEET_ROWS || width > SHEET_COLUMNS;
    height = Math.min(height, SHEET_ROWS);
    width = Math.min(width, SHEET_COLUMNS);
    // Keep a usable blank grid for a new, empty workbook.
    const indices = (n, meta) => Array.from({ length: n }, (_, i) => i).filter(i => !meta?.[i]?.hidden);
    const columns = indices(Math.max(1, width), sheet['!cols']);
    const visible = indices(Math.max(1, height), sheet['!rows']);
    const step = Math.min(500, Math.floor(32000 / Math.max(columns.length, 1)));
    const pages = Math.max(1, Math.ceil(visible.length / step));
    const rows = visible.slice(page * step, (page + 1) * step);
    const range = pages > 1 ? (rows[0] + 1) + '–' + (rows[rows.length - 1] + 1) + ' 行' : '';
    const size = height && width ? height + ' 行 × ' + width + ' 列' : '空白工作表';
    status.textContent = [clipped ? '仅显示 ' + size : (!range ? size : ''), range].filter(Boolean).join(' · ');
    prev.hidden = next.hidden = pages === 1;
    prev.disabled = page === 0;
    next.disabled = page === pages - 1;

    const table = document.createElement('table');
    table.setAttribute('aria-label', name);
    const group = add(table, 'colgroup', '');
    add(group, 'col', '').style.width = '48px';
    let total = 48;
    for (const c of columns) {
      const px = sheetWidth(sheet, c);
      add(group, 'col', '').style.width = px + 'px';
      total += px;
    }
    // Only fill spare space with blank cells. Extra rows and columns shouldn't
    // force scrollbars on a sheet which would otherwise fit.
    const viewport = view.clientWidth;
    for (let c = Math.max(1, width); total + 44 <= viewport && c < SHEET_COLUMNS; c++) {
      const px = viewport - total < 140 ? viewport - total : 96;
      columns.push(c);
      add(group, 'col', '').style.width = px + 'px';
      total += px;
    }
    table.style.width = total + 'px';
    if (pages === 1) {
      const available = Math.floor(view.clientHeight / 27) - 1;
      for (let r = Math.max(1, height); rows.length < available && r < SHEET_ROWS; r++) rows.push(r);
    }
    const head = table.createTHead().insertRow();
    add(head, 'th', 'sheet-corner');
    for (const c of columns) add(head, 'th', '', XLSX.utils.encode_col(c)).scope = 'col';
    const body = table.createTBody();
    const merged = pageMerges(sheet, rows, columns);
    for (const r of rows) {
      const row = body.insertRow();
      add(row, 'th', '', r + 1).scope = 'row';
      const meta = sheet['!rows']?.[r];
      const px = meta?.hpx || meta?.hpt * 4 / 3;
      if (px > 0) row.style.height = Math.min(200, px) + 'px';
      for (const c of columns) {
        const merge = merged.get(r * SHEET_COLUMNS + c);
        if (merge === null) continue;
        const td = row.insertCell();
        if (merge) {
          td.colSpan = merge.columns;
          td.rowSpan = merge.rows;
        }
        const pos = merge?.start || { r, c };
        td.dataset.address = XLSX.utils.encode_cell(pos);
        paintSheetCell(td, data[pos.r]?.[pos.c]);
      }
    }
    let selected;
    function select(td) {
      selected?.classList.remove('selected');
      head.querySelector('.selected')?.classList.remove('selected');
      selected?.parentElement.firstChild.classList.remove('selected');
      selected = td;
      td.classList.add('selected');
      td.parentElement.firstChild.classList.add('selected');
      address.textContent = td.dataset.address;
      const { r, c } = XLSX.utils.decode_cell(td.dataset.address);
      const index = columns.indexOf(c);
      if (index >= 0) head.cells[index + 1].classList.add('selected');
      const cell = data[r]?.[c];
      value.textContent = cell?.f ? '=' + cell.f : sheetText(cell);
      value.scrollLeft = value.scrollTop = 0;
    }
    table.onclick = event => { if (event.target.tagName === 'TD') select(event.target); };
    view.replaceChildren(table);
    view.scrollTop = view.scrollLeft = 0;
    const first = table.querySelector('td');
    if (first) select(first);
    else address.textContent = value.textContent = '';
  }
  draw();
}
