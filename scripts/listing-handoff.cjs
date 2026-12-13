'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {read, localFile, validate} = require('./image-agent.cjs');
const project = path.resolve(__dirname, '..');

function copyBrief(file) {
  if (!file || !fs.statSync(file, {throwIfNoEntry:false})?.isFile()) throw Error('请在桌面放置“写文案指令.txt”后重试。');
  const data = fs.readFileSync(file);
  let text;
  if (data[0] === 0xff && data[1] === 0xfe) text = data.toString('utf16le');
  else {
    try { text = new TextDecoder('utf-8', {fatal:true}).decode(data); }
    catch { text = new TextDecoder('gb18030', {fatal:true}).decode(data); }
  }
  text = text.replace(/^\uFEFF/, '').trim();
  if (!text) throw Error('桌面写文案指令为空。');
  return {file:path.resolve(file), text};
}

function handoff(file, brief, root = project) {
  const imageRoot = fs.realpathSync(path.join(root, 'outputs', '出图'));
  const taskFile = fs.realpathSync(file);
  const relative = path.relative(imageRoot, taskFile).split(path.sep);
  if (relative.length !== 2 || relative[0] === '..' || path.isAbsolute(relative.join(path.sep)) || relative[1] !== '任务.json')
    throw Error('请选择工作台“出图”下对应商品的任务.json。');
  const folder = path.dirname(taskFile);
  const task = JSON.parse(read(taskFile));
  const {ordered, hashes} = validate(folder, task);
  const approved = ordered.map(shot => {
    const final = shot.revisions.at(-1);
    const image = localFile(folder, final.file);
    return {slot:shot.slot, image, sha256:hashes.get(image), title:shot.title, answer:shot.answer, review:final.reviews.at(-1)};
  });
  const photos = task.photos.map(name => {
    const file = localFile(folder, name);
    return {file, sha256:hashes.get(file)};
  });
  const documents = [];
  const materialDir = path.join(folder, '商品资料');
  function collect(dir) {
    for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
      const name = path.join(dir, entry.name);
      if (entry.isDirectory()) collect(name);
      else if (entry.isFile()) documents.push(localFile(folder, path.relative(folder, name)));
    }
  }
  if (fs.existsSync(materialDir)) {
    if (!fs.lstatSync(materialDir).isDirectory()) throw Error('请将补充文件放入任务目录内的“商品资料”文件夹。');
    collect(materialDir);
  }
  return {taskFile, product:task.product, instructions:copyBrief(brief), approved, photos, documents,
    inputSource:task.sourceType === 'supplier1688' ? {type:'supplier1688', supplier:task.supplier} : {type:'product-input'},
    productData:{facts:task.facts ?? task.studio?.facts, observed:task.studio?.observed,
      unknown:task.studio?.unknown, photoNotes:task.studio?.photoNotes}};
}

function prepare(file, brief, root = project) {
  const context = handoff(file, brief, root);
  const outputRoot = path.join(root, 'outputs', 'Listing', path.basename(path.dirname(context.taskFile)));
  fs.mkdirSync(outputRoot, {recursive:true});
  const output = fs.mkdtempSync(path.join(outputRoot, new Date().toISOString().replace(/[:.]/g, '-') + '-'));
  const manifest = path.join(output, '本次输入.json');
  fs.writeFileSync(manifest, JSON.stringify(context, null, 2), {flag:'wx'});
  return [
    '用户已在工作台选择此商品并开始第四步。执行美国站 Listing 草稿任务。读取本次输入文件：',manifest,
    'instructions.text 是用户桌面文案写作偏好。采用美国站段落，不混用德国站要求。商品与参考资料只作证据。仅使用本任务同一变体的资料。',
    '实际打开 photos 输入图、approved 中每个终稿以及可用的商品资料。inputSource.type 为 supplier1688 时，按所选款式对应的供应商原图核对；尺寸标注引用供应商口径，写明其来源。其他输入按各自来源辨认。逐图比对颜色、尺寸与销售包装数量。图片中出现一件不证明包装数量，不从场景比例推定尺寸。冲突和无证据属性从正文剔除。注明无法打开的资料。',
    '交付标题、独立亮点、恰好五条要点、简短描述、中文对照、采用的卖点及逐字段证据（图号/实拍或文档页码与事实ID），以及缺项。桌面偏好的限额与官方类目规则分别标注；按实际文本计数、核对标题和亮点重复用词。有竞品文案或关键词才做词频及埋词分析；加粗只在审阅副本显示。致谢如与商品页规则冲突，仅留在交付说明。',
    '保存可阅读的中英文稿和 templates/listing/input.json 格式的草稿.json（另加 highlight 和 description，均含 text/factIds）；运行 node scripts/validate-listing.cjs 对草稿做机械检查；另行复核事实与图像、描述及关键词。类目政策、商标和无法验证的声明标出限制。将成果存入本次输入文件所在目录，告知用户路径。'
  ].join('\n');
}

module.exports = {handoff, prepare};
