'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {randomUUID, createHash} = require('node:crypto');
const {localFile,validate} = require('./image-agent.cjs');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const deps = path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const bundled = name => require.resolve(name, {paths:[deps]});
const blue = '#005A9C';
function layout(book, name, title, headers, widths, rows) {
  const sheet = book.worksheets.add(name);
  const area = (row,height) => sheet.getRangeByIndexes(row,0,height,headers.length);
  const titleRow = area(0,1);
  sheet.mergeCells(titleRow.address.split('!').pop());
  sheet.getRange('A1').values = [[title]];
  titleRow.format.fill = '#173548'; titleRow.format.font = {color:'#FFFFFF',size:16,bold:true};
  titleRow.format.rowHeight = 34;
  const head = area(1,1);
  head.values = [headers]; head.format.fill = '#18706B'; head.format.font = {color:'#FFFFFF',bold:true};
  head.format.rowHeight = 26;
  const body = area(2,rows.length);
  body.values = rows; body.format.wrapText = true; body.format.verticalAlignment = 'center';
  widths.forEach((w,i) => sheet.getRangeByIndexes(1,i,1,1).format.columnWidth = w);
  rows.forEach((row,i) => {
    const band = area(i+2,1);
    if (i%2) band.format.fill = '#F0F6F6';
    const lines = Math.max(...row.map((value,index) => String(value).split('\n').reduce((n,v) => n+Math.max(1,Math.ceil(v.length*1.85/widths[index])),0)));
    band.format.rowHeight = Math.min(400,Math.max(48,lines*17+12));
  });
  sheet.freezePanes.freezeRows(2);
  return sheet;
}
function markLink(sheet, address) {
  sheet.getRange(address).format.font = {color:blue,bold:true};
}
const xmlEsc = s => String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
// WPS and desktop Excel store Unicode filenames directly in external relationships.
const relativeTarget = file => file.replace(/\\/g,'/').replace(/#/g,'%23');
// artifact-tool currently exports drawings but has no worksheet file-link setter.
// Add only the external hyperlink records; retain the workbook, styles and drawings it wrote.
async function addLinks(filename, groups) {
  const JSZip = require(bundled('jszip'));
  const zip = await JSZip.loadAsync(fs.readFileSync(filename));
  const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  for (const [i,links] of groups.entries()) {
    const file = 'xl/worksheets/sheet' + (i+1) + '.xml';
    const relFile = 'xl/worksheets/_rels/sheet' + (i+1) + '.xml.rels';
    const xml = await zip.file(file).async('string');
    const rels = zip.file(relFile) ? await zip.file(relFile).async('string') :
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const prefix = xml.match(/<([\w.-]+:)?worksheet\b/)?.[1] || '';
    const nodes = links.map(([cell],n) => '<'+prefix+'hyperlink ref="'+cell+'" r:id="externalImageLink'+n+'"/>').join('');
    const tag = '<'+prefix+'hyperlinks xmlns:r="'+ns+'">'+nodes+'</'+prefix+'hyperlinks>';
    const before = new RegExp('<'+prefix+'(?:printOptions|pageMargins|pageSetup|headerFooter|drawing|extLst)\\b|</'+prefix+'worksheet>');
    if (!before.test(xml) || !/<\/Relationships>/.test(rels)) throw Error('无法在 Excel 中登记图片链接');
    zip.file(file,xml.replace(before, m => tag + m));
    const records = links.map(([,url],n) => '<Relationship Id="externalImageLink'+n+'" Type="'+ns+'/hyperlink" Target="'+xmlEsc(url)+'" TargetMode="External"/>').join('');
    zip.file(relFile,rels.replace('</Relationships>', () => records+'</Relationships>'));
  }
  fs.writeFileSync(filename, await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
}
async function publish(inputFile) {
  const file = path.resolve(inputFile), folder = path.dirname(file);
  const raw = fs.readFileSync(file), task = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
  const {ordered,hashes} = validate(folder,task);
  const {Workbook,SpreadsheetFile} = await import(pathToFileURL(bundled('@oai/artifact-tool')).href);
  const sharp = require(bundled('sharp'));
  const book = Workbook.create();
  const rows = ordered.map(s => [s.slot,'',s.title,s.question,s.answer,s.reference,s.application,'打开原图']);
  const sheet = layout(book,'七图交付',task.product+'  ·  美国站七图',
    ['图位','预览','图名','买家疑问','图中解答','参考竞品','如何应用','最终图'],[7,24,19,32,42,26,40,14],rows);
  const mainLinks = [];
  for (const [i,s] of ordered.entries()) {
    const final = s.revisions.at(-1);
    const preview = await sharp(localFile(folder,final.file)).rotate().resize(144,144,{fit:'contain',background:'#ffffff'}).jpeg({quality:86}).toBuffer();
    sheet.images.add({dataUrl:'data:image/jpeg;base64,' + preview.toString('base64'),anchor:{from:{row:i+2,col:1},extent:{widthPx:144,heightPx:144}}});
    const row = sheet.getRangeByIndexes(i+2,0,1,rows[i].length);
    row.format.rowHeight = Math.max(120,row.format.rowHeight || 0);
    const cell = 'H' + (i+3);
    markLink(sheet,cell); mainLinks.push([cell,relativeTarget(final.file)]);
  }
  const audits = [], auditLinks = [];
  for (const s of ordered) for (const [i,rev] of s.revisions.entries()) for (const r of rev.reviews) {
    audits.push([s.slot,s.title,'V'+(i+1),r.round,r.reviewer,r.decision,r.reason,r.fidelity || '', '打开本稿']);
    auditLinks.push(['I'+(audits.length+2),relativeTarget(rev.file)]);
  }
  const history = layout(book,'审核记录',task.product+'  ·  逐图审核与退回原因',
    ['图位','图名','版本','轮次','审核者','结论','审核理由 / 退回原因',task.supplier?'与供应商图核对':'与实拍核对','查看版本'],[7,20,9,9,20,12,55,48,16],audits);
  for (const [i,r] of audits.entries()) {
    if (r[5] === '退回') history.getRange('F'+(i+3)).format.font = {bold:true,color:'#9D391D'};
    markLink(history,auditLinks[i][0]);
  }
  const refs = task.references.map(r => [r.name,r.visual,r.observation,r.checkedAt,r.url,r.position || '查看参考图',r.amazonUrl || '']);
  const referenceSheet = layout(book,'竞品参考','美国站竞品  ·  参考画面与购买疑问',
    ['竞品名称','可见的画面设计','参考说明','查看日期','来源页面','竞品图片','美国站商品映射'],[30,53,51,17,50,19,44],refs);
  const refLinks = task.references.flatMap((r,i) => [
    ['E'+(i+3),r.url], ['F'+(i+3),r.visualFile ? relativeTarget(r.visualFile) : r.visualUrl || r.url], ...(r.amazonUrl ? [['G'+(i+3),r.amazonUrl]] : [])
  ]);
  refLinks.forEach(([cell]) => markLink(referenceSheet,cell));
  const supplier=task.supplier;
  const fileRows = task.photos.map((p,i) => supplier
    ? [i+1,supplier.variant,supplier.skuId || '',supplier.images[i].label,'打开供货图','查看商品页',
      supplier.images[i].url ? '查看来源图片' : '见商品页',supplier.evidence,supplier.selectionDate,supplier.selectionName]
    : [i+1,p,'打开输入图']);
  const inputs = supplier ? layout(book,'1688货源',task.product+'  ·  选品 Agent 提供的供应商资料',
    ['序号','所选款式 / 规格','供应商 SKU','图片说明','原始文件','1688 来源','图片出处','规格与图片对应依据','选品日期','选品名称'],
    [8,28,22,30,19,18,22,52,17,38],fileRows)
    : layout(book,'产品输入图',task.product+'  ·  产品输入资料',['序号','文件','查看'],[10,66,20],fileRows);
  const inputLinks = task.photos.flatMap((p,i) => supplier ? [
    ['E'+(i+3),relativeTarget(p)],['F'+(i+3),supplier.offerUrl],['G'+(i+3),supplier.images[i].url || supplier.offerUrl]
  ] : [['C'+(i+3),relativeTarget(p)]]);
  inputLinks.forEach(([cell]) => markLink(inputs,cell));
  const temp = path.join(folder,'.'+randomUUID()+'.xlsx'), target = path.join(folder,'七图审核.xlsx');
  const receiptTemp = temp+'.receipt';
  try {
    await (await SpreadsheetFile.exportXlsx(book)).save(temp);
    await addLinks(temp,[mainLinks,auditLinks,refLinks,inputLinks]);
    if (!fs.readFileSync(file).equals(raw) || [...hashes].some(([f,h]) => sha256(fs.readFileSync(f)) !== h))
      throw Error('导出期间任务或图片有改动，请重新审核后导出');
    if (supplier) {
      const finals=ordered.map(shot=>{
        const file=shot.revisions.at(-1).file;
        return {file,sha256:hashes.get(localFile(folder,file))};
      });
      const receipt={taskHash:sha256(raw),workbookHash:sha256(fs.readFileSync(temp)),finals};
      fs.writeFileSync(receiptTemp,JSON.stringify(receipt,null,2),{flag:'wx'});
    }
    try {fs.renameSync(temp,target);}
    catch (e) {
      if (['EPERM','EBUSY','EACCES'].includes(e.code)) throw Error('无法替换七图审核.xlsx，请关闭已打开的工作簿，确认目录可写后重试。');
      throw e;
    }
    if (supplier) fs.renameSync(receiptTemp,path.join(folder,'交付校验.json'));
  } finally {
    fs.rmSync(temp,{force:true}); fs.rmSync(temp+'.inspect.ndjson',{force:true}); fs.rmSync(receiptTemp,{force:true});
  }
  return target;
}
module.exports = {publish};
