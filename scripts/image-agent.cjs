'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID, createHash} = require('node:crypto');
const root = path.resolve(__dirname, '../outputs/出图');
const supported = /\.(?:png|jpe?g|webp)$/i;
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2), {flag:'wx'});

function localFile(folder, name) {
  if (typeof name !== 'string' || !name || path.isAbsolute(name) || /[:\x00-\x1f]/.test(name)) throw Error('请填写任务文件夹内的相对路径');
  const base = fs.realpathSync(folder);
  const resolved = fs.realpathSync(path.resolve(base, name));
  const relative = path.relative(base, resolved);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || !fs.statSync(resolved).isFile())
    throw Error('文件必须位于任务文件夹内：' + name);
  return resolved;
}
function need(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > 16000) throw Error('请填写' + field);
  return value.trim();
}
function pictures(source) {
  if (fs.statSync(source).isFile()) {
    if (!supported.test(source)) throw Error('支持 JPG、PNG 和 WebP 图片');
    return [path.resolve(source)];
  }
  return fs.readdirSync(source, {withFileTypes:true}).filter(e => e.isFile() && supported.test(e.name))
    .sort((a,b) => a.name.localeCompare(b.name, 'zh-CN', {numeric:true})).map(e => path.resolve(source, e.name));
}
function copyImage(file, folder, subdir, n) {
  const dest = subdir + '/' + String(n).padStart(2,'0') + path.extname(file).toLowerCase();
  if (!supported.test(dest)) throw Error('不支持的图片格式：' + path.basename(file));
  fs.mkdirSync(path.join(folder, subdir), {recursive:true});
  fs.copyFileSync(file, path.join(folder, dest), fs.constants.COPYFILE_EXCL);
  return dest;
}
function create(product, photos, drafts = [], details = {}) {
  need(product, '产品名称');
  if (!photos.length) throw Error('没有找到实拍或参考图。请选择包含 JPG、PNG 或 WebP 的文件夹。');
  const name = product.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0,60);
  const id = randomUUID().slice(0,8);
  const dest = path.join(root, name + '-' + id);
  fs.mkdirSync(root, {recursive:true});
  const folder = fs.mkdtempSync(path.join(root,'.creating-'));
  try {
    prepareTask(folder,product,photos,drafts,details);
    fs.renameSync(folder,dest);
    return path.join(dest,'任务.json');
  } finally {
    if (path.dirname(folder) === root && path.basename(folder).startsWith('.creating-') && fs.existsSync(folder))
      fs.rmSync(folder,{recursive:true,force:true});
  }
}
function prepareTask(folder,product,photos,drafts,details) {
  const photosIn = photos.map((file,i) => copyImage(file,folder,'输入图',i+1));
  const shots = Array.from({length:7}, (_,i) => {
    const card = details.cards?.find(c => c.index === i) || {};
    return {slot:i+1,title:card.name || '',question:card.buyerQuestion || '',answer:'',reference:'',application:'',
      revisions:drafts[i] ? [{file:copyImage(drafts[i],folder,'图片',i+1),reviews:[]}] : []};
  });
  const task = {product,photos:photosIn,references:[],shots};
  if (details.source) task.studio = details.source;
  if (details.history?.length) {
    task.studioHistory = details.history.map((v,i) => ({slot:v.index+1,file:copyImage(v.file,folder,'历史草稿',i+1),createdAt:v.createdAt}));
  }
  write(path.join(folder,'任务.json'), task);
}
function importStudio(filename) {
  const input = JSON.parse(read(filename));
  if (!Array.isArray(input.photos)) throw Error('请选择含照片的出图助手 project.json');
  const dir = path.dirname(path.resolve(filename));
  const photos = input.photos.map(p => localFile(dir, p.file));
  const drafts = [];
  for (const r of input.renders || []) {
    if (!Number.isInteger(r.index) || r.index < 0 || r.index > 6 || drafts[r.index]) throw Error('项目图位无效或重复');
    drafts[r.index] = localFile(dir, r.file);
  }
  const history = [];
  for (const r of input.renderHistory || []) {
    if (Number.isInteger(r.index) && r.index >= 0 && r.index < 7 && r.file && fs.existsSync(path.resolve(dir,r.file))) {
      history.push({...r, file:localFile(dir,r.file)});
    }
  }
  const source = {name:input.name, facts:input.facts, observed:input.plan?.observed, unknown:input.plan?.unknown,
    photoNotes:input.plan?.photoNotes, priorReview:input.qualityReview};
  return create(input.plan?.productName || input.name, photos, drafts, {cards:input.plan?.cards, source, history});
}
function validate(folder, task) {
  need(task.product,'产品名称');
  if (!Array.isArray(task.photos) || !task.photos.length) throw Error('缺少产品来源图片');
  const hashes = new Map();
  function image(name) {
    if (!supported.test(name)) throw Error('无效图片格式：' + name);
    const full = localFile(folder,name);
    if (!hashes.has(full)) hashes.set(full,createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
    return hashes.get(full);
  }
  task.photos.forEach(image);
  if (task.sourceType==='supplier1688' || task.supplier || /^1688-\d+-[a-f0-9]+-[a-f0-9]+$/.test(path.basename(folder))) {
    if (task.sourceType!=='supplier1688') throw Error('选品来源须标为 1688 供应商图');
    require('./supplier-image-intake.cjs').validateSupplier(task,image);
  }
  if (!Array.isArray(task.references) || !task.references.length) throw Error('请补充美国站竞品页面和主副图观察');
  const refs = new Set();
  let hasUsProduct = false;
  const httpsURL = (raw,label) => {
    let url;
    try {url = new URL(raw);} catch {throw Error(label + '需要完整的 HTTPS 链接');}
    if (url.protocol !== 'https:' || url.username || url.password) throw Error(label + '需要 HTTPS 链接');
    return url;
  };
  const isUsProduct = url => ['amazon.com','www.amazon.com','smile.amazon.com','m.amazon.com'].includes(url.hostname) &&
    /\/(?:dp|gp\/product|gp\/aw\/d)\/[A-Z0-9]{10}(?:\/|$)/i.test(url.pathname);
  for (const ref of task.references) {
    const name = need(ref.name,'竞品名称');
    if (refs.has(name)) throw Error('竞品名称重复：' + name);
    refs.add(name);
    const url = httpsURL(ref.url,'竞品页面');
    const usPage = ref.amazonUrl ? httpsURL(ref.amazonUrl,'映射的美国站商品页') : url;
    if (ref.amazonUrl && !isUsProduct(usPage)) throw Error('映射链接需要指向美国 Amazon 的具体 ASIN');
    if (isUsProduct(usPage)) hasUsProduct = true;
    if (ref.visualFile) image(ref.visualFile);
    if (ref.visualUrl) httpsURL(ref.visualUrl,'竞品图片');
    if (!ref.visualFile && !ref.visualUrl && !/主图|图\s*[一二三四五六七八九十\d]+|(?:image|photo)\s*#?\s*\d+|main image/i.test(ref.position || ''))
      throw Error(name+'需登记具体竞品图片文件、图片链接或页内图位（如“图3”）');
    need(ref.visual, '竞品图的具体画面观察'); need(ref.observation,'竞品参考说明');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ref.checkedAt) || !Number.isFinite(Date.parse(ref.checkedAt)) || new Date(ref.checkedAt).toISOString().slice(0,10) !== ref.checkedAt)
      throw Error('请填写有效的竞品查看日期');
  }
  if (!hasUsProduct) throw Error('缺少可定位 ASIN 的美国 Amazon 商品页。请在 url 或 amazonUrl 填写该竞品的美国站商品链接。');
  if (!Array.isArray(task.shots) || task.shots.length !== 7) throw Error('需要七个不同的图位');
  const ordered = [...task.shots].sort((a,b) => a.slot-b.slot);
  const finals = new Set();
  for (const [i,shot] of ordered.entries()) {
    if (shot.slot !== i+1) throw Error('图位需从 1 到 7，各出现一次');
    const label = '图' + shot.slot;
    for (const [key,field] of Object.entries({title:'标题',question:'买家疑问',answer:'图片解答',application:'参考方式'}))
      need(shot[key],label+field);
    if (!refs.has(shot.reference)) throw Error(label+'缺少对应竞品参考');
    if (!Array.isArray(shot.revisions) || !shot.revisions.length) throw Error(label+'尚无图片');
    const versions = new Set();
    let lastRound = 0;
    for (const rev of shot.revisions) {
      const digest = image(rev.file);
      if (versions.has(digest)) throw Error(label+'重复使用了同一稿，请保留真实改动的图片');
      versions.add(digest);
      if (!Array.isArray(rev.reviews) || !rev.reviews.length) throw Error(label+'有未审核版本');
      for (const [j,r] of rev.reviews.entries()) {
        if (!Number.isInteger(r.round) || r.round < 1 || r.round <= lastRound || (!lastRound && r.round !== 1)) throw Error(label+'的轮次应从 1 开始并按顺序递增');
        lastRound = r.round;
        if (!['通过','退回'].includes(r.decision)) throw Error(label+'审核结论无效');
        need(r.reason,label+'审核理由'); need(r.reviewer,label+'审核人');
        if (r.decision === '通过') need(r.fidelity,label+'与产品来源图核对结论');
        if (r.decision === '退回' && j !== rev.reviews.length-1) throw Error(label+'退回后需要另一张实际修改过的图');
      }
    }
    const final = shot.revisions.at(-1);
    if (final.reviews.at(-1).decision !== '通过') throw Error(label+'仍待重做，请保留退回稿并审核新稿');
    const digest = image(final.file);
    if (finals.has(digest)) throw Error(label+'与其他最终图重复');
    finals.add(digest);
  }
  if (Math.max(...ordered.map(s => s.revisions.at(-1).reviews.at(-1).round)) < 2) throw Error('请完成第二轮审核');
  return {ordered,hashes};
}
async function main([cmd, first, second, third]) {
  if (cmd === 'create' && first && second) {
    const drafts = third ? pictures(third) : [];
    if (third && drafts.length !== 7) throw Error('七图草稿目录应有七张图，文件名依次编号 01 到 07');
    return create(first,pictures(second),drafts);
  }
  if (cmd === 'import' && first) return importStudio(first);
  if (cmd === 'publish' && first) return require('./image-workbook.cjs').publish(first);
  throw Error('使用 create <产品名> <实拍文件或目录> [七图草稿目录]、import <project.json> 或 publish <任务.json>');
}
module.exports = {read,localFile,validate,main};
if (require.main === module) main(process.argv.slice(2)).then(p => console.log(p)).catch(e => {console.error(e.message);process.exitCode=1;});
