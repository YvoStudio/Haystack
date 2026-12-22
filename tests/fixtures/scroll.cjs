const JSZip = require('jszip');
const { createDocx } = require('./docx.cjs');

// Distinct landmarks at the top, middle and bottom of each page make short
// wheel gestures visible even before the next page enters the viewport.
const colors = ['185ABC', 'B23A12', '087553'];
function lines(page) {
  return [
    [48, `Page ${page}`],
    [18, 'Morning light reaches the river.'],
    [18, 'The trail follows the east bank.'],
    [18, 'A wooden bridge crosses the water.'],
    [18, 'The path climbs through the trees.'],
    [30, `Middle of page ${page}`],
    [18, 'A lookout stands above the valley.'],
    [18, 'The river turns toward the coast.'],
    [18, 'A sailboat passes the lighthouse.'],
    [18, 'The last ferry returns at sunset.'],
    [24, `End of page ${page}`],
  ];
}

async function createLongDocx() {
  const zip = await JSZip.loadAsync(await createDocx());
  const file = 'word/document.xml';
  const xml = await zip.file(file).async('string');
  const pages = colors.map((color, i) => lines(i + 1).map(([size, text]) => `
    <w:p>
      <w:pPr><w:spacing w:after="580"/></w:pPr>
      <w:r><w:rPr>${size > 18 ? '<w:b/>' : ''}<w:color w:val="${size > 18 ? color : '344659'}"/>
        <w:sz w:val="${size * 2}"/></w:rPr><w:t>${text}</w:t></w:r>
    </w:p>`).join(''));
  const body = pages.join('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  zip.file(file, xml.replace(/<w:body>[\s\S]*?<w:sectPr>/, '<w:body>' + body + '<w:sectPr>'));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function createLongPdf() {
  // ASCII only, so string lengths are also byte offsets in the xref table.
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  ];
  colors.forEach((color, i) => {
    const rgb = color.match(/../g).map(hex => (parseInt(hex, 16) / 255).toFixed(3)).join(' ');
    const stream = lines(i + 1).map(([size, text], index) =>
      `BT /F1 ${size} Tf ${size > 18 ? rgb : '0.2 0.27 0.35'} rg 50 ${750 - index * 65} Td (${text}) Tj ET\n`
    ).join('');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`
    );
  });
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = pdf.length;
  const count = objects.length + 1;
  pdf += `xref\n0 ${count}\n0000000000 65535 f \n${offsets.join('')}`;
  pdf += `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

module.exports = { createLongDocx, createLongPdf };
