'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {ROLES,loadRole,buildPlan,findExecutable,dailyPicksTask}=require('./agent-runtime.cjs');
test('daily team runs selection, costs, images, listing, then one dated workbook in order',()=>{
  const prompt=dailyPicksTask('2026-04-01');
  const stages=['阶段1｜选品','阶段2｜成本','阶段3｜出图','阶段4｜Listing','阶段5｜日结'].map(stage=>prompt.indexOf(stage));
  assert.ok(stages.every((index)=>index>=0));
  assert.deepEqual(stages,[...stages].sort((a,b)=>a-b));
  assert.match(prompt,/单个商品缺资料或失败时记录状态并继续其他商品/);
  assert.match(prompt,/禁止重复生成图片或重复付费/);
});
test('all native role overrides contain complete shared and role instructions',()=>{
  for(const role of Object.keys(ROLES)){
    const loaded=loadRole(role);const p=buildPlan(role);
    assert.equal(p.role,ROLES[role].name);
    const override=p.args[p.args.indexOf('-c')+1];
    assert.equal(JSON.parse(override.slice('developer_instructions='.length)),loaded.instructions);
    assert.ok(loaded.instructions.includes('等待用户'));
    assert.ok(!p.args.includes('--dangerously-bypass-approvals-and-sandbox'));
  }
});
test('unknown role and missing result path fail before a model can run',()=>{
  for(const role of ['../secret','toString','constructor'])assert.throws(()=>buildPlan(role));
  assert.throws(()=>buildPlan('selection',{exec:true}));
});
test('a task is sent to exec stdin instead of interpreted as a shell command',()=>{
  const task='分析 $HOME `hello` $(do-not-run) 和含引号的产品资料。';
  const p=buildPlan('selection',{task,exec:true,output:'work/runtime-result.md'});
  assert.ok(p.prompt.endsWith(task));assert.equal(p.args.at(-1),'-');
  assert.equal(p.args.includes(task),false);
  assert.ok(p.args.includes('--ephemeral'));
});

test('Windows shortcut finds the desktop CLI even without Codex on PATH', t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ads-codex-test-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const bin = path.join(root, 'OpenAI', 'Codex', 'bin');
  const desktop = path.join(bin, 'version-with-cli');
  fs.mkdirSync(desktop, {recursive:true});
  fs.mkdirSync(path.join(bin, 'version-without-cli'));
  const exe = path.join(desktop, 'codex.exe');
  fs.writeFileSync(exe, '');
  const options = {platform:'win32', env:{LOCALAPPDATA:root, PATH:''}};
  assert.equal(findExecutable('codex', options), exe);

  const customBin = path.join(root, 'custom-bin');
  fs.mkdirSync(customBin);
  const customExe = path.join(customBin, 'codex.exe');
  fs.writeFileSync(customExe, '');
  options.env.PATH = customBin;
  assert.equal(findExecutable('codex', options), customExe);
});
