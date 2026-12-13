'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {createHash,randomUUID} = require('node:crypto');
const hash = data => createHash('sha256').update(data).digest('hex');
const read = f => fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'');
const {buildCostRows} = require('./pick-costs.cjs');
const {loadPreviews,drawPreviews} = require('./pick-preview.cjs');
const projectPicks = path.resolve(__dirname,'../data/每日选品');

function getContext(base,date){
  if(!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)
    throw Error('推荐日期无效');
  const folder=path.join(base,date), raw=read(path.join(folder,'Dot推荐.txt'));
  if(!raw.trim())throw Error('请先保存 Dot 推荐原文');
  const ideasPath=path.join(base,'我的选品想法.txt');
  const ideas=fs.existsSync(ideasPath)?read(ideasPath):'';
  return {date,folder,raw,ideas,sourceHash:hash(raw),ideasHash:hash(ideas)};
}
function validate(c,r){
  if(c.sourceHash!==r.sourceHash||c.ideasHash!==r.ideasHash)throw Error('原文或选品想法已更新，请重新复审');
  if(!Array.isArray(r.items)||!r.items.length)throw Error('请填写实际候选品');
  const seen=new Set();
  for(const i of r.items){
    for(const k of ['name','source','originalReason','decision','reason','next','sourceQuote'])
      if(typeof i[k]!=='string'||!i[k].trim()||i[k].length>32000)throw Error('复审缺少或超长字段 '+k);
    for(const k of ['asin','evidence','rule'])if(i[k]!=null&&(typeof i[k]!=='string'||i[k].length>32000))throw Error('无效字段 '+k);
    if(!c.raw.includes(i.sourceQuote))throw Error('原文找不到摘录 '+i.name);
    if(!['继续','待补资料','淘汰'].includes(i.decision))throw Error('复审结论无效');
    if(i.asin && !/^[A-Z0-9]{10}$/.test(i.asin))throw Error('ASIN 格式错误');
    if(i.decision!=='待补资料' && !/(https?:\/\/[^\s/]+|本地[：:].+|[A-Za-z]:[\\/].+)/.test(i.evidence||''))throw Error('继续或淘汰需要可复查证据');
    const key=i.asin||i.name.trim().toLowerCase();
    if(seen.has(key))throw Error('同产品重复，请合并并保留来源 '+i.name);
    seen.add(key);
  }
  const numbered=[...c.raw.matchAll(/^\s*(?:#{1,5}\s*)?(?:\*\*)?(\d{1,2})[.、)）]\s*([^\n]+)/gm)];
  if(numbered.length>=2 && numbered.every((m,index)=>Number(m[1])===index+1)){
    for(const [n,m] of numbered.entries()){
      const block=c.raw.slice(m.index,numbered[n+1]?.index??c.raw.length);
      if(!r.items.some(i=>block.includes(i.sourceQuote)))throw Error('第 '+m[1]+' 项尚未复审');
    }
  }
}
function candidates(i){return [i.name.trim().toLowerCase(),...(i.asin?[i.asin]:[])];}
function history(base,date){
  const past=new Map();
  for(const d of fs.readdirSync(base).filter(n=>/^\d{4}-\d\d-\d\d$/.test(n)&&n<date).sort()){
    const receipt=path.join(base,d,'发布记录.json');
    if(fs.existsSync(receipt))for(const k of JSON.parse(read(receipt)).keys)past.set(k,d);
  }
  return past;
}
function addSheet(book,date,name,headers,values,widths){
  const existing=book.worksheets.items.find(sheet=>sheet.name===name);
  const s=existing || book.worksheets.add(name);
  if(existing){
    const range=s.getUsedRange();
    if(range){range.unmerge();range.clear();}
    if(name==='今日选品'||name==='竞品与货源')s.deleteAllDrawings();
  }
  const last=String.fromCharCode(64+headers.length);
  s.mergeCells('A1:'+last+'1');s.getRange('A1').values=[[date+'  ·  '+name+'  |  '+values.length+(name==='Dot 推荐原文'?' 段原文':' 个候选品')]];
  const title=s.getRange('A1:'+last+'1');title.format.fill='#133449';title.format.font={bold:true,color:'#FFFFFF',size:16};title.format.rowHeight=36;
  const head=s.getRange('A2:'+last+'2');head.values=[headers];head.format.fill='#08665F';head.format.font={bold:true,color:'#FFFFFF'};head.format.rowHeight=26;
  const body=s.getRangeByIndexes(2,0,values.length,widths.length);body.values=values;body.format.wrapText=true;body.format.verticalAlignment='center';
  widths.forEach((width,k)=>s.getRangeByIndexes(1,k,1,1).format.columnWidth=width);
  values.forEach((row,k)=>{
    const band=s.getRangeByIndexes(k+2,0,1,row.length);
    if(k%2===1)band.format.fill='#EDF5F4';
    band.format.rowHeight=Math.min(390,Math.max(45,...row.map((v,j)=>18*Math.ceil(String(v).length*1.75/widths[j]))));
  });
  s.freezePanes.freezeRows(2);
  return s;
}
async function publish(base,date){
  const c=getContext(base,date),reviewFile=path.join(c.folder,'复审.json'),reviewText=read(reviewFile),r=JSON.parse(reviewText);
  validate(c,r);
  const optionalText = file => {
    try {return read(file);} catch (e) {if(e.code === 'ENOENT') return null; throw e;}
  };
  const isLive=path.resolve(base)===projectPicks;
  const outputFolder=isLive?path.resolve(__dirname,'../选品',date):c.folder;
  fs.mkdirSync(outputFolder,{recursive:true});
  const profitFile=isLive?path.resolve(base,'../单品利润/输入.json'):path.resolve(base,'../data/单品利润/输入.json'),quotesFile=path.join(c.folder,'采购报价.json');
  const profitText=optionalText(profitFile),quotesText=optionalText(quotesFile);
  const parseCostFile=(content,file)=>{
    if(content===null)return null;
    const obj=JSON.parse(content);
    if(!obj || typeof obj!=='object' || Array.isArray(obj))throw Error('成本资料格式无效 '+file);
    return obj;
  };
  const costs=buildCostRows(r.items,parseCostFile(profitText,profitFile),parseCostFile(quotesText,quotesFile));
  const marketFile=path.join(c.folder,'市场与货源.json');
  const marketText=optionalText(marketFile);
  const market=require('./pick-market.cjs').readMarket(marketText,r.items);
  const past=history(base,date);
  const previous=i=>candidates(i).map(k=>past.get(k)).filter(Boolean).sort().at(-1)||'';
  const photos=loadPreviews(path.resolve(base,'../选品参考图',date),r.items);
  const marketSources=[...market.values()].flatMap(item=>item.sources);
  const marketPhotos=loadPreviews(path.resolve(base,'../选品参考图',date,'比价'),marketSources.map(row=>({name:row.url})));
  const target=path.join(outputFolder,date+'-选品.xlsx'),receipt=path.join(c.folder,'发布记录.json');
  const stamp=hash(JSON.stringify(['pick-preview-v2',photos.map(p=>p&&[p.digest,p.source,p.label]),reviewText,c.sourceHash,c.ideasHash,r.items.map(previous),profitText,quotesText,marketText,marketPhotos.map(pic=>pic?.digest)]));
  const published={stamp,keys:r.items.flatMap(candidates),imageItems:r.items.filter(i=>i.decision==='继续')};
  async function deliver() {
    if(isLive)await require('./selection-image-queue.cjs').sync(date);
    return target;
  }
  if(fs.existsSync(receipt)&&fs.existsSync(target)) {
    const prior=JSON.parse(read(receipt));
    if(prior.stamp===stamp) {
      if(!Array.isArray(prior.imageItems)) {
        const tempReceipt=receipt+'.'+randomUUID();
        try {
          fs.writeFileSync(tempReceipt,JSON.stringify(published),{flag:'wx'});
          fs.renameSync(tempReceipt,receipt);
        } finally {fs.rmSync(tempReceipt,{force:true});}
      }
      return deliver();
    }
  }
  const dep=path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
  const {Workbook,SpreadsheetFile,FileBlob}=await import(pathToFileURL(require.resolve('@oai/artifact-tool',{paths:[dep]})).href);
  const book=fs.existsSync(target)?await require('./pick-import.cjs').importExisting(target,path.join(c.folder,randomUUID()+'.xlsx'),require(require.resolve('jszip',{paths:[dep]})),FileBlob,SpreadsheetFile):Workbook.create();
  const summary=addSheet(book,date,'今日选品',['产品','竞品参考图','复审结论','采购价 USD','拟售 / 实售 USD','预计贡献利润 USD','下一步','成本状态','上次出现',...(market.size?['市场与货源复核']:[])],
    r.items.map((i,n)=>[i.name.split('·')[0].trim(),photos[n]?'':'待补图',i.decision,costs[n].purchaseUsd??'待核价',costs[n].price??'待核价',costs[n].profit??'待核算',i.next,costs[n].status,previous(i),...(market.size?[market.get(i.name)?.summary||'本轮未深挖']:[])]),[27,22,15,15,18,20,54,21,16,...(market.size?[44]:[])]);
  await drawPreviews(summary,photos,require(require.resolve('sharp',{paths:[dep]})));
  addSheet(book,date,'来源与依据',['产品','Dot 原文摘录','推荐来源','Dot 推荐理由','独立复核依据','命中的选品想法','ASIN','复审理由','配图说明','图片来源'],
    r.items.map((i,n)=>[i.name,i.sourceQuote,i.source,i.originalReason,i.evidence||'待核实',i.rule||'',i.asin||'',i.reason,photos[n]?.label||'待补图',photos[n]?.source||'']),[30,38,40,47,65,35,17,65,40,54]);
  const marketTab=book.worksheets.items.find(sheet=>sheet.name==='竞品与货源');
  if(market.size){
    const rows=require('./pick-market.cjs').evidenceRows(market);
    const sheet=addSheet(book,date,'竞品与货源',['产品','货源参考图','渠道及商家','对比规格','价格与数量条件','对本款的判断','降本或验证动作','商品页面','规格图或图片页'],rows.map((row,n)=>[row[0],marketPhotos[n]?'':'见来源页',...row.slice(1)]),[23,22,25,34,38,43,48,47,45]);
    await drawPreviews(sheet,marketPhotos,require(require.resolve('sharp',{paths:[dep]})));
    sheet.getRange('A1').values=[[date+' · 竞品与货源 | '+market.size+' 款 · '+rows.length+' 条来源']];
  }else if(marketTab){marketTab.delete();}
  const lines=c.raw.split(/\r?\n/).filter(v=>v.trim());
  addSheet(book,date,'Dot 推荐原文',['行','推荐原文'],lines.map((line,i)=>[i+1,line]),[8,110]);
  const costSheet=addSheet(book,date,'成本与售价',['产品','SKU','成本状态','售价口径','售价 USD','采购 USD','平台费 USD','头程或自配送 USD','预计单件贡献利润 USD','贡献率','待补资料','来源'],
    costs.map(i=>[i.name,i.sku,i.status,i.priceType || '',i.price,i.purchaseUsd,i.platformFee,i.shippingUsd,i.profit,i.margin,i.issues.join('；'),i.sources.join('；')]),
    [34,23,30,19,16,16,18,24,27,16,42,70]);
  costs.forEach((row,index)=>{
    if(row.profit===null)return;
    const n=index+3;
    costSheet.getRange('I'+n).formulas=[['=IF(AND(COUNT(E'+n+':H'+n+')=4,E'+n+'='+row.price+',MIN(F'+n+':H'+n+')>=0),E'+n+'-SUM(F'+n+':H'+n+'),"")']];
    costSheet.getRange('J'+n).formulas=[['=IF(ISNUMBER(I'+n+'),I'+n+'/E'+n+',"")']];
  });
  costSheet.getRangeByIndexes(2,4,costs.length,5).setNumberFormat('0.00');
  costSheet.getRangeByIndexes(2,9,costs.length,1).setNumberFormat('0.00%');
  const temp=path.join(c.folder,'.'+randomUUID()+'.xlsx'),tmpReceipt=receipt+'.'+randomUUID();
  try{
    await (await SpreadsheetFile.exportXlsx(book)).save(temp);
    const latest=getContext(base,date);
    if(latest.sourceHash!==c.sourceHash||latest.ideasHash!==c.ideasHash||read(reviewFile)!==reviewText||optionalText(profitFile)!==profitText||optionalText(quotesFile)!==quotesText||optionalText(marketFile)!==marketText)throw Error('发布期间材料已更新，请重试');
    if(fs.existsSync(target)){
      const old=fs.readFileSync(target),oldPath=path.join(c.folder,'历史版本',hash(old).slice(0,16)+'.xlsx');
      fs.mkdirSync(path.dirname(oldPath),{recursive:true});
      if(!fs.existsSync(oldPath))fs.writeFileSync(oldPath,old,{flag:'wx'});
    }
    fs.writeFileSync(tmpReceipt,JSON.stringify(published));
    fs.renameSync(temp,target);fs.renameSync(tmpReceipt,receipt);
  }finally{fs.rmSync(temp,{force:true});fs.rmSync(temp+'.inspect.ndjson',{force:true});fs.rmSync(tmpReceipt,{force:true});}
  return deliver();
}
module.exports={getContext,validate,publish};
if(require.main===module)(async()=>{
  const [cmd,date]=process.argv.slice(2);
  if(cmd==='context')console.log(JSON.stringify(getContext(projectPicks,date)));
  else if(cmd==='publish')console.log(await publish(projectPicks,date));
  else throw Error('使用 context 或 publish 并填写推荐日期');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
