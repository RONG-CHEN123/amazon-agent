'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const os = require('node:os');
const {spawn} = require('node:child_process');
const {randomUUID, createHash} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {ROOT, findExecutable, buildPlan, imageReviewTask} = require('./agent-runtime.cjs');

const datesRoot = path.join(ROOT,'data','每日选品');
const outputRoot = path.join(ROOT,'outputs','出图');
const readJson = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const optional = (file, fallback) => fs.existsSync(file) ? readJson(file) : fallback;
const digest = text => createHash('sha256').update(text).digest('hex').slice(0,24);
function save(file,value) {
  const temp = file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
    fs.renameSync(temp,file);
  } finally { fs.rmSync(temp,{force:true}); }
}
function dayFolder(date) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10)!==date) throw Error('日期无效');
  return path.join(datesRoot,date);
}
function validTask(file) {
  if (!file || !fs.existsSync(file)) return false;
  const rel=path.relative(fs.realpathSync(outputRoot),fs.realpathSync(file)).split(path.sep);
  return rel.length===2 && rel[0]!=='..' && rel[1]==='任务.json';
}
function pipe(topic) {
  const name='codex-amz-image-'+digest(ROOT+'|'+topic);
  return process.platform==='win32' ? '\\\\.\\pipe\\'+name : path.join(os.tmpdir(),name+'.sock');
}
function listen(server, name) {
  return new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(name,()=>{server.removeListener('error',reject);resolve();});
  });
}
async function withDateLock(date, action) {
  const server=net.createServer(socket=>socket.end());
  for(let n=0;;n++) {
    try {await listen(server,pipe(date));break;}
    catch(e){if(e.code!=='EADDRINUSE' || n>=600)throw e;await delay(250);}
  }
  try {return await action();} finally {await new Promise(done=>server.close(done));}
}
const fileHashes=new Map();
function checkedHash(filename) {
  const stat=fs.statSync(filename);
  if(!stat.isFile() || stat.size===0)throw Error('文件缺失或为空');
  const version=[stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join('/');
  const known=fileHashes.get(filename);
  if(known?.version===version)return known.hash;
  const hash=createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
  fileHashes.set(filename,{version,hash});
  return hash;
}
function delivered(taskFile) {
  const dir=path.dirname(taskFile);
  try {
    const proof=readJson(path.join(dir,'交付校验.json'));
    const book=path.join(dir,'七图审核.xlsx');
    if(proof.taskHash!==checkedHash(taskFile) || proof.workbookHash!==checkedHash(book) ||
       !Array.isArray(proof.finals) || proof.finals.length!==7)return false;
    const task=readJson(taskFile);
    const shots=[...task.shots].sort((a,b)=>a.slot-b.slot);
    return shots.length===7 && proof.finals.every((f,i)=>{
      const rev=shots[i].revisions.at(-1);
      if(shots[i].slot!==i+1 || rev?.reviews.at(-1)?.decision!=='通过' || f.file!==rev.file)return false;
      const full=fs.realpathSync(path.resolve(dir,f.file));
      const rel=path.relative(fs.realpathSync(dir),full);
      return rel && !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep) &&
        checkedHash(full)===f.sha256;
    });
  } catch{return false;}
}
function status(row) {
  if (row.status==='已撤回' || !row.taskFile) return row;
  if (!validTask(row.taskFile)) return {...row,status:'需续做',detail:'找不到任务文件，请重新同步货源。'};
  const dir=path.dirname(row.taskFile), workbook=path.join(dir,'七图审核.xlsx');
  if (fs.existsSync(workbook) && delivered(row.taskFile)) return {...row,status:'已交付',detail:'已校验审核工作簿和七张终稿',workbook};
  const run=optional(path.join(dir,'选品出图运行.json'),{});
  if(run.status==='制作中') {
    if(alive(run.pid) || alive(run.modelPid)) return {...row,status:'制作中',detail:run.detail || '正在制作七图。'};
    return {...row,status:'排队中',detail:'上次运行中断，等待从已有版本续做。'};
  }
  if(run.status==='需续做' && (!row.retryAt || row.retryAt<=run.updatedAt))
    return {...row,status:'需续做',detail:run.detail};
  if((fs.existsSync(workbook)||run.status==='已交付') && (!row.retryAt || row.retryAt<=run.updatedAt))
    return {...row,status:'需续做',detail:'现有工作簿或终稿与本任务的交付记录不符，需要重新核对并导出。'};
  return {...row,status:'排队中',detail:'货源图已接收，等待出图。'};
}
function alive(pid) {
  if(!Number.isInteger(pid) || pid<=0)return false;
  try{process.kill(pid,0);return true;}catch(e){return e.code==='EPERM';}
}
function list(){
  if(!fs.existsSync(datesRoot))return [];
  return fs.readdirSync(datesRoot).filter(n=>/^\d{4}-\d\d-\d\d$/.test(n)).sort().reverse()
    .flatMap(n=>optional(path.join(datesRoot,n,'出图接单.json'),{items:[]}).items.map(status));
}
function selected(folder) {
  const daily=optional(path.join(folder,'发布记录.json'),{}).imageItems || [];
  const direct=optional(path.join(folder,'独立定品发布.json'),{items:[]}).items;
  const unique=new Map();
  for(const i of [...daily,...direct]) {
    if(typeof i.name!=='string' || !i.name.trim())throw Error('选品记录缺少商品名称');
    unique.set(i.name.trim(),i);
  }
  return [...unique.values()];
}
async function sync(date,{retryKey,submit=false}={}) {
  const folder=dayFolder(date);
  const rows=await withDateLock(date, async()=>{
    if(submit) {
      const direct=readJson(path.join(folder,'独立定品.json'));
      if(!Array.isArray(direct.items) || direct.items.some(i=>!i || !i.name?.trim() || !['继续','待补资料','淘汰'].includes(i.decision)))
        throw Error('独立定品.json 需要 items，逐款填写 name 和 decision。');
      save(path.join(folder,'独立定品发布.json'),{items:direct.items.filter(i=>i.decision==='继续')});
    }
    const file=path.join(folder,'出图接单.json'),previous=optional(file,{items:[]}).items;
    const accepted=selected(folder), current=[];
    const sourceDir=path.join(ROOT,'data','选品参考图',date);
    const intake=require('./supplier-image-intake.cjs');
    for(const item of accepted) {
      const key=digest(date+'|'+item.name.trim());
      const old=previous.find(r=>r.key===key);
      if(retryKey && retryKey!=='*' && retryKey!==key && old) { current.push(old);continue;}
      const row={date,key,product:item.name,status:'等待货源图',detail:'',taskFile:'',workbook:''};
      try {
        const result=await intake.materialize({date,item,sourcesDir:sourceDir,outputRoot});
        if(result.status==='ready' && validTask(result.taskFile)) {
          row.taskFile=result.taskFile;row.status='排队中';
          if(retryKey)row.retryAt=new Date().toISOString();
          else if(old?.taskFile===row.taskFile && old.retryAt)row.retryAt=old.retryAt;
        } else row.detail=result.reason || '选品 Agent 待补对应款式的 1688 商品链接、规格依据和货源图。';
      } catch(e){row.detail=e.message;}
      current.push(row);
    }
    if(retryKey && retryKey!=='*' && !current.some(r=>r.key===retryKey))throw Error('该商品当前未入选，请刷新任务列表。');
    for(const old of previous)if(!current.some(r=>r.key===old.key))
      current.push({...old,status:'已撤回',detail:'本次已发布选品清单不再包含这款商品。'});
    save(file,{date,items:current});
    return current.map(status);
  });
  if(rows.some(r=>r.status==='排队中'))await startWorker();
  return rows;
}
function startWorker() {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[__filename,'worker'],{cwd:ROOT,detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
    const timeout=setTimeout(()=>finish(Error('队列启动超时，任务已保留。')),30000);
    let finished=false;
    function finish(err) {
      if(finished)return;
      finished=true;clearTimeout(timeout);
      if(child.connected)child.disconnect();
      child.unref();
      if(err)reject(err);else resolve();
    }
    child.once('message',message=>finish(message==='ready'?null:Error('未能启动出图队列，任务已保留。')));
    child.once('error',finish); child.once('exit',()=>finish(Error('出图进程提前退出，任务已保留。')));
  });
}
function classifyError(message) {
  const rules=[
    [/sandbox|沙盒|restricted token|CreateProcessAsUser/i,'沙盒或本机工具权限'],
    [/401|unauthenticated|unauthorized|not logged in|authentication failed/i,'Codex 登录'],
    [/429|quota|rate.limit|usage limit/i,'额度或请求频率'],
    [/connect|timed out|timeout|stream disconnected|network|dns/i,'网络或服务连接'],
    [/image.*(?:unavailable|unsupported)|tool.*(?:unavailable|not found)/i,'工具不可用']
  ];
  return rules.find(([pattern])=>pattern.test(message))?.[1] || '';
}
function observe(process,progress) {
  let tail='',skip=false;
  process.stdout.setEncoding('utf8');
  process.stdout.on('data',chunk=>{
    for(const part of chunk.match(/[^\n]*\n|[^\n]+$/g)||[]) {
      const complete=part.endsWith('\n');
      if(!skip && tail.length+part.length<=65536)tail+=part;
      else skip=true;
      if(!complete)continue;
      if(!skip)try {
        const e=JSON.parse(tail), item=e.item||{};
        if(e.type==='thread.started'||e.type==='turn.started'||e.type==='turn.completed')
          progress({'thread.started':'会话已连接','turn.started':'开始处理','turn.completed':'本轮结束'}[e.type]);
        if(e.type==='error'||e.type==='turn.failed')
          progress('运行事件',classifyError(e.message||e.error?.message||'')||'Codex 报告错误');
        if(e.type==='item.started'||e.type==='item.completed') {
          const tool=(item.type||'')+' '+(item.tool||item.name||'');
          const hit=[[/image_gen|imagegen|generate_image/,'生成图片'],[/view_image|open_image/,'查看图片'],
            [/web_search|web_fetch|web\.run|web__run/,'检索竞品'],[/command_execution/,'本机命令'],
            [/file_change/,'保存文件'],[/mcp_tool_call|dynamic_tool_call/,'调用工具'],[/agent_message/,'Agent 回复']].find(([pat])=>pat.test(tool));
          const failed=item.status==='failed'||(Number.isInteger(item.exit_code)&&item.exit_code!==0);
          if(hit)progress(hit[1]+(failed?'失败':e.type==='item.started'?'中':'结束'),
            failed?classifyError(item.aggregated_output||item.error?.message||''):'');
        }
      } catch { /* Ignore unknown and oversized events. */ }
      tail='';skip=false;
    }
  });
  process.stderr.setEncoding('utf8').on('data',chunk=>{
    const kind=classifyError(chunk);
    if(kind)progress('运行诊断',kind);
  });
}
async function makeImages(row) {
  const dir=path.dirname(row.taskFile),runFile=path.join(dir,'选品出图运行.json');
  const summary=path.join(dir,'Agent制作结果.md');
  const set=(status,detail,modelPid)=>save(runFile,{status,detail,pid:process.pid,modelPid,updatedAt:new Date().toISOString()});
  set('制作中','启动出图 Agent');
  try {
    // This is an authorized continuation of a published selection, without a new
    // human at the CLI terminal. Keep the normal confirmation rule for new tasks.
    const mandate='本项选品到出图的执行任务，主会话已报告模型和强度，用户明确回复“开始”。你是执行这一已确认任务的下游出图 Agent。工作台已核实商品被正式选中，正在自动交接。依照项目 AGENTS.md 的委派规则，查美国竞品、生成和复审七图及本地 Excel 交付属于本次已确认任务的常规步骤，立即执行。不要重新建议强度、等待“开始”或要求用户拍照。仅在需要新的任务授权时才使用启动确认流程。';
    const plan=buildPlan('team',{task:mandate+'\n'+imageReviewTask(row.taskFile),exec:true,output:summary});
    const native=plan.args.indexOf('-c')+1;
    plan.args[native]='developer_instructions='+JSON.stringify(plan.instructions+'\n\n## 已确认的本次委派\n'+mandate);
    const args=['--search',...plan.args];
    args.splice(args.indexOf('exec')+1,0,'--sandbox','workspace-write');
    let diagnostic='',lastEvent='';
    const journal=path.join(dir,'出图进度.jsonl');
    const code=await new Promise((resolve,reject)=>{
      const proc=spawn(findExecutable('codex'),args,{cwd:ROOT,windowsHide:true,stdio:['pipe','pipe','pipe']});
      observe(proc,(stage,error='')=>{
        if(error)diagnostic=error;
        const detail=stage+(error?' · '+error:'');
        if(detail===lastEvent)return;
        lastEvent=detail;
        try {
          fs.appendFileSync(journal,JSON.stringify({time:new Date().toISOString(),stage,error})+'\n');
          set('制作中',detail,proc.pid);
        } catch { /* A preview lock must not interrupt the model. */ }
      });
      proc.once('error',reject); proc.once('exit',code=>resolve(code));
      proc.stdin.on('error',()=>{});proc.stdin.end(plan.prompt);
      if(proc.pid)set('制作中','已启动出图 Agent',proc.pid);
    });
    if(!delivered(row.taskFile))throw Error(code===0 ?
      '本次运行未形成审核工作簿，请查看任务中的 Agent制作结果.md，补齐后续做。':
      'Codex 出图中断'+(diagnostic?'（'+diagnostic+'）':'')+'，退出码 '+String(code)+'。已保留草稿，可在工作台续做。');
    set('已交付','工作簿已生成');
  } catch(e){set('需续做',e.message);}
}
function notifyWorker(name) {
  return new Promise(resolve=>{
    const client=net.createConnection(name);
    let ok=false;
    client.setTimeout(3000,()=>client.destroy());
    client.on('data',b=>{ok ||= b.toString().includes('ok');});
    client.on('error',()=>{});client.on('close',()=>resolve(ok));
  });
}
async function worker() {
  let changed=false;
  const name=pipe('worker');
  const server=net.createServer(client=>{changed=true;client.on('error',()=>{});client.end('ok');});
  for(let i=0;;i++) {
    try {await listen(server,name);break;}
    catch(e){
      if(e.code!=='EADDRINUSE' || i>20)throw e;
      if(await notifyWorker(name)){process.send?.('ready');return;}
      await delay(100);
    }
  }
  process.send?.('ready');
  try {
    for(;;) {
      changed=false;
      const next=list().find(r=>r.status==='排队中');
      if(next){await makeImages(next);continue;}
      // Also recover a still-running Codex child left by an interrupted supervisor.
      if(list().some(r=>r.status==='制作中')){await delay(5000);continue;}
      await delay(180);
      if(!changed)break;
    }
  } finally {await new Promise(done=>server.close(done));}
}
async function main([cmd,date,key]){
  if(cmd==='list'){console.log(JSON.stringify(list()));return;}
  if(cmd==='wake') {if(list().some(r=>r.status==='排队中'))await startWorker();return;}
  if(cmd==='worker'){await worker();return;}
  if(!['retry','sync','submit'].includes(cmd))throw Error('使用 list、sync 日期、retry 日期 [商品编号] 或 submit 日期。');
  const folder=dayFolder(date);
  const receipt=optional(path.join(folder,'发布记录.json'),null);
  if(receipt && !receipt.imageItems) {
    // Legacy receipts carry candidate keys without the final decision. Republish
    // through the normal validation path before admitting any of these items.
    await require('./daily-picks.cjs').publish(datesRoot,date);
  }
  if(!fs.existsSync(folder))throw Error('没有本日选品资料');
  console.log(JSON.stringify(await sync(date,{retryKey:cmd==='retry' ? key || '*' : undefined,submit:cmd==='submit'})));
}
module.exports={sync,list,delivered};
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
