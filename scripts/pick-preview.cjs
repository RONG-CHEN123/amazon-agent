'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

function loadPreviews(folder, items) {
  const file = path.join(folder,'images.json');
  const rows = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')).items : [];
  if (!Array.isArray(rows)) throw Error('图片清单需要 items 列表');
  const byName = new Map();
  for (const row of rows) {
    if (!row.name || byName.has(row.name) || !row.file || path.basename(row.file)!==row.file ||
        !/\.(png|jpe?g)$/i.test(row.file) || !row.label || !/^https?:\/\/\S+$/.test(row.source))
      throw Error('参考图清单缺少来源、规格或有效文件名');
    const bytes=fs.readFileSync(path.join(folder,row.file));
    byName.set(row.name,{...row,bytes,digest:createHash('sha256').update(bytes).digest('hex')});
  }
  return items.map(item=>byName.get(item.name)||null);
}
async function drawPreviews(sheet, photos, sharp) {
  for (const [i,photo] of photos.entries()) {
    const row=sheet.getRangeByIndexes(i+2,0,1,9);
    row.format.rowHeight=Math.max(row.format.rowHeight || 60,83);
    if (!photo) continue;
    const jpeg=await sharp(photo.bytes).rotate().flatten({background:'#ffffff'}).resize(132,100,{fit:'contain',background:'#ffffff'}).jpeg({quality:88}).toBuffer();
    sheet.images.add({dataUrl:'data:image/jpeg;base64,'+jpeg.toString('base64'),anchor:{from:{row:i+2,col:1},extent:{widthPx:132,heightPx:100}}});
  }
}
module.exports={loadPreviews,drawPreviews};
