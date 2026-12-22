const JSZip = require('jszip');

const schema = 'http://schemas.openxmlformats.org';
const drawing = schema + '/drawingml/2006/main';
const relationships = schema + '/officeDocument/2006/relationships';
const ns = `xmlns:a="${drawing}" xmlns:p="${schema}/presentationml/2006/main" xmlns:r="${relationships}"`;
const emu = px => px * 9525; // 1280 × 720 slide at 96 dpi
const fill = rgb => `<a:solidFill><a:srgbClr val="${rgb}"/></a:solidFill>`;
const bounds = (x, y, w, h) => `<a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/>`;
const rect = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
const colors = ['162C42', 'FFFFFF', '26405C', 'EDF7F5', '08796D', '24679A', 'ECBC5A', 'B24E55', '634897', '417D94', '14598B', '62498C'];

function theme() {
  const palette = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']
    .map((key, i) => `<a:${key}><a:srgbClr val="${colors[i]}"/></a:${key}>`).join('');
  const font = '<a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/><a:cs typeface="Arial"/>';
  const placeholder = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return `<a:theme xmlns:a="${drawing}" name="Reading"><a:themeElements>
    <a:clrScheme name="Reading">${palette}</a:clrScheme>
    <a:fontScheme name="Reading"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme>
    <a:fmtScheme name="Reading">
      <a:fillStyleLst>${placeholder.repeat(3)}</a:fillStyleLst>
      <a:lnStyleLst>${[12700, 25400, 38100].map(w => `<a:ln w="${w}">${placeholder}<a:prstDash val="solid"/></a:ln>`).join('')}</a:lnStyleLst>
      <a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>
      <a:bgFillStyleLst>${placeholder.repeat(3)}</a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements></a:theme>`;
}

const tree = (shapes = '') => `<p:spTree>
  <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
  <p:grpSpPr/>${shapes}
</p:spTree>`;

function paragraph(text, size, color, link = false) {
  return `<a:p><a:r><a:rPr lang="zh-CN" sz="${size * 100}" b="${size > 30 ? 1 : 0}">
    ${fill(color)}<a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/>
    ${link ? '<a:hlinkClick r:id="rId3"/>' : ''}
  </a:rPr><a:t>${text}</a:t></a:r></a:p>`;
}

function textBox(id, name, x, y, text, size, color, link) {
  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm>${bounds(x, y, 1020, 90)}</a:xfrm>${rect}<a:noFill/></p:spPr>
    <p:txBody><a:bodyPr lIns="0" tIns="0" anchor="t"/><a:lstStyle/>${paragraph(text, size, color, link)}</p:txBody>
  </p:sp>`;
}

function table() {
  const cell = (text, header) => `<a:tc>
    <a:txBody><a:bodyPr/><a:lstStyle/>${paragraph(text, 22, header ? 'FFFFFF' : '162C42')}</a:txBody>
    <a:tcPr anchor="ctr">${fill(header ? '08796D' : 'FFFFFF')}</a:tcPr>
  </a:tc>`;
  return `<p:graphicFrame>
    <p:nvGraphicFramePr><p:cNvPr id="5" name="阅读统计"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm>${bounds(80, 274, 960, 176)}</p:xfrm>
    <a:graphic><a:graphicData uri="${schema}/drawingml/2006/table">
      <a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="${emu(480)}"/><a:gridCol w="${emu(480)}"/></a:tblGrid>
        <a:tr h="${emu(88)}">${cell('月份', true)}${cell('共读书目', true)}</a:tr>
        <a:tr h="${emu(88)}">${cell('三月')}${cell('12 本')}</a:tr>
      </a:tbl>
    </a:graphicData></a:graphic>
  </p:graphicFrame>`;
}

async function createPptx() {
  const zip = new JSZip();
  const xml = (path, body) => zip.file(path, '<?xml version="1.0" encoding="UTF-8"?>' + body);
  const rels = (file, entries) => xml(file, `<Relationships xmlns="${schema}/package/2006/relationships">
    ${entries.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${relationships}/${type}" Target="${target}"${type === 'hyperlink' ? ' TargetMode="External"' : ''}/>`).join('')}
  </Relationships>`);
  const parts = {
    'presentation': 'presentationml.presentation.main',
    'slideMasters/slideMaster1': 'presentationml.slideMaster',
    'slideLayouts/slideLayout1': 'presentationml.slideLayout',
    'theme/theme1': 'theme',
    'slides/slide1': 'presentationml.slide',
    'slides/slide2': 'presentationml.slide',
  };
  xml('[Content_Types].xml', `<Types xmlns="${schema}/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Default Extension="png" ContentType="image/png"/>
    ${Object.entries(parts).map(([part, type]) => `<Override PartName="/ppt/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join('')}
  </Types>`);
  rels('_rels/.rels', [['officeDocument', 'ppt/presentation.xml']]);
  rels('ppt/_rels/presentation.xml.rels', [
    ['slideMaster', 'slideMasters/slideMaster1.xml'], ['slide', 'slides/slide1.xml'], ['slide', 'slides/slide2.xml'],
  ]);
  // Both ZIP order and relationship order put slide1 first. The actual
  // presentation starts on slide2, as specified by p:sldIdLst.
  xml('ppt/presentation.xml', `<p:presentation ${ns}>
    <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
    <p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst>
    <p:sldSz cx="${emu(1280)}" cy="${emu(720)}" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/>
  </p:presentation>`);
  xml('ppt/theme/theme1.xml', theme());
  rels('ppt/slideMasters/_rels/slideMaster1.xml.rels', [['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']]);
  xml('ppt/slideMasters/slideMaster1.xml', `<p:sldMaster ${ns}>
    <p:cSld>${tree()}</p:cSld>
    <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
    <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
  </p:sldMaster>`);
  rels('ppt/slideLayouts/_rels/slideLayout1.xml.rels', [['slideMaster', '../slideMasters/slideMaster1.xml']]);
  xml('ppt/slideLayouts/slideLayout1.xml', `<p:sldLayout ${ns} type="blank" preserve="1"><p:cSld name="Blank">${tree()}</p:cSld></p:sldLayout>`);
  const layout = ['slideLayout', '../slideLayouts/slideLayout1.xml'];
  rels('ppt/slides/_rels/slide1.xml.rels', [layout]);
  rels('ppt/slides/_rels/slide2.xml.rels', [layout, ['image', '../media/pixel.png'], ['hyperlink', 'https://example.invalid/reading']]);
  zip.file('ppt/media/pixel.png', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', { base64: true });
  const marker = `<p:pic>
    <p:nvPicPr><p:cNvPr id="4" name="图片标记"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
    <p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
    <p:spPr><a:xfrm>${bounds(80, 189, 20, 20)}</a:xfrm>${rect}</p:spPr>
  </p:pic>`;
  const slide = (bg, ...shapes) => `<p:sld ${ns}><p:cSld>
    <p:bg><p:bgPr>${fill(bg)}<a:effectLst/></p:bgPr></p:bg>
    ${tree(shapes.join(''))}
  </p:cSld></p:sld>`;
  xml('ppt/slides/slide1.xml', slide('162C42',
    textBox(2, '标题', 80, 70, '四月共读', 42, 'FFFFFF'),
    textBox(3, '正文', 80, 180, '下一次读书会定在 4 月 12 日。', 24, 'EDF7F5')));
  xml('ppt/slides/slide2.xml', slide('EDF7F5',
    textBox(2, '标题', 80, 70, '春季读书会', 42, '162C42'),
    textBox(3, '正文', 124, 176, '三月共读了 12 本书。', 24, '26405C'),
    marker, table(), textBox(6, '书单链接', 80, 520, '查看书单', 22, '14598B', true)));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { createPptx };
