const {test}=require('node:test');
const assert=require('node:assert/strict');
const {getContext,validate,publish}=require('./daily-picks.cjs');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const base=fs.mkdtempSync(path.join(os.tmpdir(),'picks-qa-'));
const sample={name:'合成商品',source:'本地测试原文',sourceQuote:'合成商品',originalReason:'待查',decision:'待补资料',reason:'尚缺美国站比价',next:'核对竞品',evidence:'',rule:'',asin:''};
function fixture(date){
  const folder=path.join(base,date);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'Dot推荐.txt'),'1. 合成商品\n');
  const {sourceHash,ideasHash}=getContext(base,date);
  const review={sourceHash,ideasHash,items:[sample]};fs.writeFileSync(path.join(folder,'复审.json'),JSON.stringify(review));return review;
}
test('拒绝无效日期、来源变化和没有证据的结论',()=>{
  const d='2026-04-01',r=fixture(d),c=getContext(base,d);
  assert.throws(()=>getContext(base,'2026-02-31'));
  assert.throws(()=>validate(c,{...r,sourceHash:'stale'}));assert.throws(()=>validate(c,{...r,ideasHash:'stale'}));
  assert.throws(()=>validate(c,{...r,items:[{...sample,sourceQuote:'另一款'}]}));
  assert.throws(()=>validate(c,{...r,items:[{...sample,decision:'继续'}]}));
  assert.throws(()=>validate(c,{...r,items:[sample,sample]}));
  const other={...sample,name:'另一款',sourceQuote:'另一款'};
  const list={...c,raw:'1. 合成商品\n理由\n2. 另一款\n3. 合成商品'};
  assert.throws(()=>validate(list,r),/第 2 项尚未复审/);
  validate(list,{...r,items:[sample,other]});
});
const dep=path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
test('导出两个工作表、重复执行和备份',{skip:!fs.existsSync(path.join(dep,'@oai/artifact-tool'))},async()=>{
  const d='2026-04-02',r=fixture(d);const f=await publish(base,d),first=fs.readFileSync(f);assert.equal(first.toString('ascii',0,2),'PK');
  assert.deepEqual(first,fs.readFileSync(await publish(base,d)));
  r.items=[{...sample,next:'检查运输报价'}];fs.writeFileSync(path.join(base,d,'复审.json'),JSON.stringify(r));
  await publish(base,d);const versions=path.join(base,d,'历史版本');assert.deepEqual(fs.readFileSync(path.join(versions,fs.readdirSync(versions)[0])),first);
  const newer='2026-04-03';fixture(newer);await publish(base,newer);
  console.log('隔离验收文件 '+path.join(base,newer,newer+'-选品.xlsx'));
});
