const JSZip = require('jszip');

// A self-contained WordprocessingML file. The link is deliberately external,
// but the image is a local 1×1 PNG stored in the package.
async function createDocx() {
  const zip = new JSZip();
  const schema = 'http://schemas.openxmlformats.org';
  const relationships = schema + '/officeDocument/2006/relationships';
  const xml = (path, body) => zip.file(path, '<?xml version="1.0" encoding="UTF-8"?>' + body);
  xml('[Content_Types].xml', `
    <Types xmlns="${schema}/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="png" ContentType="image/png"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`);
  xml('_rels/.rels', `
    <Relationships xmlns="${schema}/package/2006/relationships">
      <Relationship Id="rId1" Type="${relationships}/officeDocument" Target="word/document.xml"/>
    </Relationships>`);
  xml('word/_rels/document.xml.rels', `
    <Relationships xmlns="${schema}/package/2006/relationships">
      <Relationship Id="rId1" Type="${relationships}/image" Target="media/pixel.png"/>
      <Relationship Id="rId2" Type="${relationships}/hyperlink" Target="https://example.invalid/document" TargetMode="External"/>
    </Relationships>`);
  zip.file('word/media/pixel.png', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', { base64: true });
  xml('word/document.xml', `
    <w:document xmlns:w="${schema}/wordprocessingml/2006/main" xmlns:r="${relationships}"
        xmlns:a="${schema}/drawingml/2006/main" xmlns:pic="${schema}/drawingml/2006/picture"
        xmlns:wp="${schema}/drawingml/2006/wordprocessingDrawing">
      <w:body>
        <w:p><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t>中文文档预览</w:t></w:r></w:p>
        <w:p><w:r><w:t>本地读取 Word 文件，无需联网。</w:t></w:r></w:p>
        <w:tbl>
          <w:tblPr><w:tblW w:w="6000" w:type="dxa"/></w:tblPr>
          <w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>
          <w:tr>
            <w:tc><w:p><w:r><w:t>项目</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>数量</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:p><w:r><w:t>文件</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>12</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
        <w:p><w:r><w:drawing><wp:inline>
          <wp:extent cx="152400" cy="152400"/>
          <wp:docPr id="1" name="示例图片"/>
          <a:graphic><a:graphicData uri="${schema}/drawingml/2006/picture">
            <pic:pic>
              <pic:nvPicPr><pic:cNvPr id="1" name="pixel.png"/><pic:cNvPicPr/></pic:nvPicPr>
              <pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
              <pic:spPr>
                <a:xfrm><a:off x="0" y="0"/><a:ext cx="152400" cy="152400"/></a:xfrm>
                <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
              </pic:spPr>
            </pic:pic>
          </a:graphicData></a:graphic>
        </wp:inline></w:drawing></w:r></w:p>
        <w:p><w:hyperlink r:id="rId2"><w:r><w:t>外部链接</w:t></w:r></w:hyperlink></w:p>
        <w:sectPr><w:pgSz w:w="11906" w:h="16838"/>
          <w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/>
        </w:sectPr>
      </w:body>
    </w:document>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// Linked paragraph and character styles are alternative choices in Word.
// Their formatting intentionally differs so applying both is detectable.
async function createCoverDocx({ normalFirst = false } = {}) {
  const zip = await JSZip.loadAsync(await createDocx());
  const schema = 'http://schemas.openxmlformats.org';
  const types = await zip.file('[Content_Types].xml').async('string');
  zip.file('[Content_Types].xml', types.replace('</Types>',
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'));
  zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="${schema}/package/2006/relationships">
    <Relationship Id="rId1" Type="${schema}/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  </Relationships>`);
  zip.remove('word/media');
  const normal = `<w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:pPr><w:ind w:firstLine="720"/><w:jc w:val="left"/></w:pPr>
    <w:rPr><w:color w:val="334455"/><w:sz w:val="21"/></w:rPr>
  </w:style>`;
  const centered = '<w:pPr><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr>';
  const cover = `<w:style w:type="paragraph" w:styleId="FernCover">
    <w:name w:val="Fern Cover"/><w:basedOn w:val="Normal"/><w:link w:val="FernInk"/>
    ${centered}<w:rPr><w:b/><w:color w:val="000000"/><w:sz w:val="24"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="FernInk">
    <w:name w:val="Fern Ink"/><w:link w:val="FernCover"/>
    <w:rPr><w:color w:val="123456"/><w:sz w:val="52"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="FernCredit">
    <w:name w:val="Fern Credit"/><w:basedOn w:val="Normal"/>${centered}
  </w:style>`;
  zip.file('word/styles.xml', `<w:styles xmlns:w="${schema}/wordprocessingml/2006/main">
    ${normalFirst ? normal + cover : cover + normal}
  </w:styles>`);
  const document = await zip.file('word/document.xml').async('string');
  const body = `
    <w:p><w:pPr><w:pStyle w:val="FernCover"/></w:pPr>
      <w:r><w:t>苔铃岛自然观察社的春季林间植物与候鸟观察手册</w:t></w:r>
      <w:r><w:br/></w:r><w:r><w:t>溪谷步道与湿地篇</w:t></w:r>
    </w:p>
    <w:p><w:pPr><w:pStyle w:val="FernCredit"/></w:pPr><w:r><w:t>编写组　风铃小队　编号 FERN-704</w:t></w:r></w:p>
    <w:p><w:r><w:t>清晨沿着溪水向东走，可以听见林中的鸟鸣。</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="FernCover"/></w:pPr>
      <w:r><w:rPr><w:rStyle w:val="FernInk"/></w:rPr><w:t>观察要点</w:t></w:r>
      <w:r><w:rPr><w:rStyle w:val="FernInk"/><w:color w:val="AA3300"/><w:sz w:val="30"/></w:rPr><w:t>林间路线</w:t></w:r>
    </w:p>`;
  zip.file('word/document.xml', document.replace(/<w:body>[\s\S]*?<w:sectPr>/, '<w:body>' + body + '<w:sectPr>'));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { createDocx, createCoverDocx };
