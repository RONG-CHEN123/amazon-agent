'use strict';
// The desktop spreadsheet importer treats an empty shared string as its index. Normalize
// such cells to blank cells before reading an existing workbook, preserving unknown prices.
async function importExisting(file,temp,JSZip,FileBlob,SpreadsheetFile){
  const fs=require('node:fs');
  const zip=await JSZip.loadAsync(fs.readFileSync(file));
  const shared=zip.file('xl/sharedStrings.xml');
  if(!shared)return SpreadsheetFile.importXlsx(await FileBlob.load(file));
  const ss=await shared.async('string'),empty=new Set();
  const entries=ss.match(/<(?:[\w.-]+:)?si\b[^>]*\/>|<(?:[\w.-]+:)?si\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?si>/g)||[];
  entries.forEach((entry,index)=>{if(!entry.replace(/<[^>]*>/g,'').length)empty.add(index);});
  if(!empty.size)return SpreadsheetFile.importXlsx(await FileBlob.load(file));
  for(const sheet of zip.file(/^xl\/worksheets\/sheet\d+\.xml$/)){
    const xml=await sheet.async('string');
    const fixed=xml.replace(/<((?:[\w.-]+:)?c)\b([^<>]*\bt="s"[^<>]*?)>\s*<(?:[\w.-]+:)?v>(\d+)<\/(?:[\w.-]+:)?v>\s*<\/\1>/g,
      (cell,tag,attrs,index)=>empty.has(Number(index))?'<'+tag+attrs.replace(/\s+t="s"/,'')+'/>':cell);
    if(xml!==fixed)zip.file(sheet.name,fixed);
  }
  try{
    fs.writeFileSync(temp,await zip.generateAsync({type:'nodebuffer'}),{flag:'wx'});
    return await SpreadsheetFile.importXlsx(await FileBlob.load(temp));
  }finally{fs.rmSync(temp,{force:true});}
}
module.exports={importExisting};