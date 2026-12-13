'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const deps = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const limit = 24 * 1024 * 1024;
const clean = v => typeof v === 'string' ? v.normalize('NFKC').trim().replace(/\s+/g,' ') : '';
const read = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));

function offer(raw) {
  let url;
  try {url = new URL(raw);} catch {throw Error('缺少对应款式的 1688 商品详情链接');}
  const id = /^\/offer\/(\d+)(?:\.html)?\/?$/.exec(url.pathname)?.[1];
  if (!['https:','http:'].includes(url.protocol) || url.port || url.username || url.password ||
      !/(^|\.)1688\.com$/i.test(url.hostname) || !id) throw Error('需要 1688 具体商品详情页，搜索页或竞品页不能作为货源');
  return {id,url:'https://detail.1688.com/offer/'+id+'.html',skuId:url.searchParams.get('skuId') || ''};
}

function imageUrl(raw, base) {
  const url = new URL(typeof raw==='string' && raw.startsWith('//') ? 'https:'+raw : raw,base);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/(^|\.)(alicdn\.com|1688\.com|alibabausercontent\.com)$/.test(url.hostname)) throw Error('供应商原图须来自 1688 或阿里图片域名');
  return url.href;
}

async function download(raw) {
  let uri=imageUrl(raw);
  for (let hop=0;hop<5;hop++) {
    const response = await fetch(uri,{redirect:'manual',signal:AbortSignal.timeout(25000)});
    if ([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel();
      const next = response.headers.get('location');
      if (!next) throw Error('图片跳转缺少目标地址');
      uri=imageUrl(next,uri);
      continue;
    }
    if (!response.ok || !response.body || Number(response.headers.get('content-length'))>limit) {
      await response.body?.cancel(); throw Error('未能取得供应商原图（HTTP '+response.status+'，单图限 24 MB）');
    }
    const parts=[];let size=0;
    for await (const chunk of response.body) {
      size+=chunk.length;
      if (size>limit) throw Error('供应商原图超过 24 MB');
      parts.push(chunk);
    }
    return Buffer.concat(parts);
  }
  throw Error('供应商原图跳转过多');
}

function sourceFile(folder,name) {
  const root=fs.realpathSync(folder);
  if (!name || path.isAbsolute(name) || /[:\x00-\x1f]/.test(name)) throw Error('货源图应填写选品参考图目录内的相对路径');
  const requested=path.resolve(root,name), requestedRel=path.relative(root,requested);
  if (!requestedRel || requestedRel==='..' || requestedRel.startsWith('..'+path.sep) || path.isAbsolute(requestedRel))
    throw Error('货源图片路径超出选品参考图目录');
  const full=fs.realpathSync(requested);
  const rel=path.relative(root,full);
  if (!rel || rel==='..' || rel.startsWith('..'+path.sep) || path.isAbsolute(rel)) throw Error('货源图片路径超出选品参考图目录');
  const stat=fs.statSync(full);
  if (!stat.isFile() || stat.size>limit) throw Error('货源图片无效或超过 24 MB');
  return fs.readFileSync(full);
}

function supplierRow(item, folder) {
  const manifest=path.join(folder,'1688货源.json'), previews=path.join(folder,'images.json');
  const rowsIn = file => {
    if (!fs.existsSync(file)) return [];
    const {items}=read(file);
    if (!Array.isArray(items)) throw Error(path.basename(file)+' 缺少 items 列表');
    return items.filter(row => row && clean(row.name)===clean(item.name));
  };
  let rows=rowsIn(manifest);
  if (rows.length) {
    if (rows.length!==1) throw Error('同一选品有多个供应商规格，请由选品 Agent 确定本次款式');
    return rows[0];
  }
  rows=rowsIn(previews).filter(r => {
    try {offer(r.offerUrl || r.source);return true;}catch{return false;}
  });
  if (!rows.length) throw Error('待选品 Agent 提供同款 1688 详情页、已选规格和供应商图');
  if (rows.length!==1) throw Error('同名参考图未唯一绑定采购款式');
  const r=rows[0];
  if (/竞品参考图|不同款|非同款|不同规格|配色不符/.test(r.label || '')) throw Error('选品参考图标为竞品或规格不符，不能作为供货图');
  const labelVariant=/(?:已选规格|已选款式|所选规格|所选款式)[：:]\s*([^；;\n]+)/.exec(r.label || '')?.[1];
  if (r.variant && labelVariant && clean(r.variant)!==clean(labelVariant)) throw Error('参考图标注的规格与选品字段不符');
  const variant=r.variant || labelVariant;
  return {...r,offerUrl:r.offerUrl || r.source,variant,evidence:r.evidence || (labelVariant ? r.label : ''),
    images:r.images || [{file:r.file,url:r.imageUrl,label:r.label}]};
}

function selectionIdentity(row,item) {
  const source=offer(row.offerUrl);
  const variant=clean(row.variant);
  const evidence=clean(row.evidence);
  if (!variant || !evidence || /^(待核实|待确认|未知|未确认|默认|见图|同款|参考图|unknown|tbd)$/i.test(variant))
    throw Error('待选品 Agent 核对具体规格及对应图片依据');
  const skuId=row.skuId==null ? source.skuId : String(row.skuId).trim();
  const expectedPages=[item.supplierOfferUrl,item.offerUrl,item.supplier?.offerUrl].filter(Boolean).map(offer);
  const expectedIds=[row.offerId,item.offerId,item.supplierOfferId,item.supplier?.offerId,...expectedPages.map(p=>p.id)];
  if (expectedIds.some(id=>id!=null && id!=='' && String(id).trim()!==source.id))
    throw Error('1688 详情页与复审选定的货号不符');
  const expectedSkuIds=[source.skuId,item.skuId,item.supplierSkuId,item.supplier?.skuId,...expectedPages.map(p=>p.skuId)];
  if (expectedSkuIds.some(id=>id!=null && id!=='' && String(id).trim()!==skuId))
    throw Error('供货规格编号与复审选择不符');
  if ([item.variant,item.supplierVariant,item.supplier?.variant].some(v=>v && clean(v)!==variant)) throw Error('供货规格与复审选择不符');
  const key=hash(JSON.stringify([source.id,skuId || variant.toLowerCase()]));
  return {offerId:source.id,offerUrl:source.url,variant,evidence,skuId,key};
}

async function materialize({date,item,sourcesDir,outputRoot}) {
  if (item?.decision !== '继续') return {status:'waiting',reason:'选品复审尚未决定继续'};
  let staging;
  try {
    if (!clean(item.name)) throw Error('复审缺少选品名称');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)
      throw Error('选品日期无效');
    const row=supplierRow(item,sourcesDir);
    const identity=selectionIdentity(row,item);
    if (!Array.isArray(row.images) || !row.images.length) throw Error('待选品 Agent 取得该规格的供应商原图');
    const sharp=require(require.resolve('sharp',{paths:[deps]}));
    fs.mkdirSync(outputRoot,{recursive:true});
    staging=fs.mkdtempSync(path.join(outputRoot,'.supplier-'));
    fs.mkdirSync(path.join(staging,'1688供货图'));
    const images=[],seen=new Set();
    for (const img of row.images) {
      if (!img || typeof img!=='object') throw Error('供应商图片条目需要文件名或原图链接');
      const page=img.offerUrl ? offer(img.offerUrl) : null;
      if ((img.skuId!=null && String(img.skuId)!==identity.skuId) ||
          (img.variant && clean(img.variant)!==identity.variant) ||
          (page && (page.id!==identity.offerId || (page.skuId && page.skuId!==identity.skuId)))) throw Error('供货图中的货号或规格与选定商品不一致');
      const url=img.url ? imageUrl(img.url) : '';
      if (!img.file && !url) throw Error('货源图缺少本地文件或原图链接');
      let bytes;
      if (img.file) {
        try {bytes=sourceFile(sourcesDir,img.file);}
        catch(e) {if (e.code!=='ENOENT' || !url) throw e;}
      }
      if (!bytes) bytes=await download(url);
      const digest=hash(bytes);
      if (img.sha256 && digest!==String(img.sha256).toLowerCase()) throw Error('供应商图片与选品 Agent 保存的 SHA256 不一致，请重新核对来源');
      if (seen.has(digest)) continue;
      const reader=sharp(bytes,{limitInputPixels:67000000,failOn:'error'});
      const meta=await reader.metadata();
      const ext={jpeg:'jpg',png:'png',webp:'webp'}[meta.format];
      if (!ext || !meta.width || !meta.height || (meta.pages || 1)!==1) throw Error('货源文件须为可读的静态 JPG、PNG 或 WebP 图片');
      await reader.resize(16,16,{fit:'inside'}).raw().toBuffer();
      const file='1688供货图/'+digest.slice(0,20)+'.'+ext;
      fs.writeFileSync(path.join(staging,file),bytes,{flag:'wx'});
      images.push({file,url,label:clean(img.label) || identity.variant,sha256:digest,width:meta.width,height:meta.height});
      seen.add(digest);
    }
    const revision=hash(JSON.stringify([identity.key,identity.variant,[...seen].sort()]));
    const origin={sourceType:'supplier1688',selectionDate:date,selectionName:item.name,...identity,revision,images};
    const folder=path.join(outputRoot,'1688-'+identity.offerId+'-'+identity.key.slice(0,12)+'-'+revision.slice(0,12));
    const taskFile=path.join(folder,'任务.json');
    const photos=images.map(img=>img.file);
    const shots=Array.from({length:7},(_,i)=>({slot:i+1,title:'',question:'',answer:'',reference:'',application:'',revisions:[]}));
    const task={product:item.name+' · '+identity.variant,sourceType:'supplier1688',supplier:origin,photos,references:[],shots};
    fs.writeFileSync(path.join(staging,'任务.json'),JSON.stringify(task,null,2),{flag:'wx'});
    if (JSON.stringify(row)!==JSON.stringify(supplierRow(item,sourcesDir))) throw Error('入队期间选品货源清单已变化，请重新同步');
    try {fs.renameSync(staging,folder);staging=null;}catch(e) {
      if (!fs.existsSync(taskFile)) throw e;
      const existing=read(taskFile);
      if (existing.supplier?.key!==identity.key || existing.supplier?.revision!==revision) throw Error('已有任务的供应商身份不一致');
      for (const input of images) {
        if (hash(sourceFile(folder,input.file))!==input.sha256) throw Error('任务内的供货原图已被替换，需恢复对应原图');
      }
    }
    return {status:'ready',key:identity.key,revision,taskFile};
  } catch(e) {
    return {status:'waiting',reason:e.message};
  } finally {
    if (staging && path.dirname(path.resolve(staging))===path.resolve(outputRoot) && path.basename(staging).startsWith('.supplier-'))
      fs.rmSync(staging,{recursive:true,force:true});
  }
}

function validateSupplier(task,image) {
  const source=task.supplier;
  if (!source || source.sourceType!=='supplier1688' || !source.selectionDate || !source.selectionName || !source.offerUrl || !source.variant || !source.evidence)
    throw Error('缺少 1688 商品来源、采购规格或选品依据');
  const identity=selectionIdentity(source,{});
  if (source.offerId!==identity.offerId || source.key!==identity.key) throw Error('货源商品编号与任务不符');
  if (!Array.isArray(source.images) || source.images.length!==task.photos.length) throw Error('任务来源图记录不全');
  const digests=new Set();
  for (const [index,img] of source.images.entries()) {
    if (img.file!==task.photos[index] || img.sha256!==image(img.file)) throw Error('供货原图已改变，请重新从选品结果接收并核对');
    if (img.url) imageUrl(img.url);
    digests.add(img.sha256);
  }
  if (source.revision!==hash(JSON.stringify([identity.key,identity.variant,[...digests].sort()]))) throw Error('货源版本与采购图不符');
}
module.exports={materialize,validateSupplier};
