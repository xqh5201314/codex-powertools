'use strict'
// The installed VSIX runs this maintenance task in a short-lived worker.
// No external runtime, shell, project code, user conversations or network.
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const crypto=require('node:crypto')
const {isMainThread,parentPort,workerData}=require('node:worker_threads')
const {join}=path
const marker='/* codex-powertools-local-v1 */'
const host='out/extension.js'
const moduleName='webview/assets/codex-powertools-local.js'
const backend='out/codex-powertools'
const extras=[moduleName,...['vscode/host.cjs','vscode/worker.mjs','vscode/service.mjs',
  'lib/store.mjs','lib/actions.mjs','lib/metrics.mjs'].map(n=>backend+'/'+n)]
const check=(ok,message)=>{if (!ok) throw Error(message)}
const digest=data=>crypto.createHash('sha256').update(data).digest('hex')
const hashes=files=>Object.fromEntries(Object.entries(files).map(([n,data])=>[n,digest(data)]))
function dataDir(platform=process.platform) {
  const home=os.homedir()
  const dir=platform==='win32' ? process.env.LOCALAPPDATA || join(home,'AppData','Local') :
    platform==='darwin' ? join(home,'Library','Application Support') :
    process.env.XDG_DATA_HOME || join(home,'.local','share')
  return join(dir,'codex-powertools-vscode')
}
function target(root,name) {
  let file=root
  for (const part of name.split('/')) {
    check(/^[\w.-]+$/.test(part) && part!=='.' && part!=='..','文件名不符合预期。')
    file=join(file,part)
    check(!fs.lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink(),'拒绝写入链接路径 '+name)
  }
  return file
}
const read=(root,name)=>fs.readFileSync(target(root,name))
const readJSON=(root,name)=>JSON.parse(read(root,name).toString('utf8').replace(/^\uFEFF/,''))
function active(dir,platform,arch,optional) {
  const registry=target(dir,'extensions.json')
  const items=fs.existsSync(registry)?readJSON(dir,'extensions.json'):[]
  const found=items.filter(item=>item.identifier?.id?.toLowerCase()==='openai.chatgpt')
  if (!found.length && optional) return
  check(found.length===1,'请先在本机 VS Code 安装官方 Codex 扩展。')
  const {relativeLocation,version}=found[0]
  const expected='openai.chatgpt-'+version
  check(/^\d+\.\d+\.\d+$/.test(version) && [expected,expected+'-'+platform+'-'+arch].includes(relativeLocation),
    '扩展版本或平台与本机不一致，请确认 Codex 安装在本机。')
  const folder=target(dir,relativeLocation)
  const info=readJSON(folder,'package.json')
  check(info.name==='chatgpt' && info.publisher==='openai' && info.main==='./out/extension.js' && info.version===version,
    'Codex 扩展清单与登记信息不一致。')
  return {version,folder}
}
function locate(folder) {
  const index=read(folder,'webview/index.html').toString()
  const modules=[...index.matchAll(/src=["']\.\/assets\/([a-zA-Z0-9_.-]+\.js)["']/g)]
    .map(m=>'webview/assets/'+m[1]).filter(n=>read(folder,n).includes('acquireVsCodeApi()'))
  check(modules.length===1,'无法定位唯一的 Codex Webview 入口。')
  return modules[0]
}
function inject(server,client) {
  check(!server.includes(marker) && !client.includes(marker),'检测到未登记的适配，请先恢复原版。')
  const starts=[...server.matchAll(/async initializeWebview\(([\w$]+)\)\{(?:let|const|var)\{webview:([\w$]+),onDidDispose:[\w$]+\}=\1(?=[,;])/g)]
  check(starts.length===1,'当前版本的 Webview 初始化结构未适配，未修改文件。')
  const [init,owner,webview]=starts[0]
  const offset=starts[0].index+init.length
  const hooks=[...server.slice(offset,offset+4096).matchAll(/(?:let|const|var) [\w$]+=([\w$]+)\.onDidReceiveMessage\(([\w$]+)=>\{(?=if\([\w$]+\.markMessageReceived\(\),\2\.type===["']chunked-message-ack["']\))/g)]
  check(hooks.length===1 && hooks[0][1]===webview,'当前版本的消息入口未适配，未修改文件。')
  const [hook,,msg]=hooks[0]
  const api=[...client.matchAll(/(?:let|const|var) ([\w$]+)=acquireVsCodeApi\(\);/g)]
  check(api.length===1 && new Set([owner,webview,msg]).size===3 &&
    [owner,webview,msg,api[0][1]].every(n=>/^[a-zA-Z_$][\w$]*$/.test(n)),'Webview 变量作用域不明确。')
  const pos=offset+hooks[0].index+hook.length
  const handle=marker+`if(${msg}?.type==="local-powertools/request-v1"){
      try{require("./codex-powertools/vscode/host.cjs").receive(${owner},${msg})}
      catch{void ${webview}.postMessage({type:"local-powertools/response-v1",seq:${msg}.seq,bridge:${msg}.bridge,failed:true})}
      return
    }`
  const launch=marker+`((api)=>{void import("./codex-powertools-local.js").then(({start})=>{
      const mount=()=>start(({seq,scene,bridge})=>api.postMessage({type:"local-powertools/request-v1",seq,scene,bridge}));
      if(document.body)mount();else document.addEventListener("DOMContentLoaded",mount,{once:true})
    }).catch(()=>console.warn("Codex Powertools UI unavailable"))})(${api[0][1]});`
  const i=api[0].index+api[0][0].length
  return [server.slice(0,pos)+handle+server.slice(pos),client.slice(0,i)+launch+client.slice(i)]
}
function replace(file,bytes) {
  if (bytes===null) {fs.unlinkSync(file);return}
  const dir=path.dirname(file)
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const temp=join(dir,'.cpt-'+crypto.randomUUID())
  try {
    const mode=fs.statSync(file,{throwIfNoEntry:false})?.mode ?? 0o600
    fs.writeFileSync(temp,bytes,{flag:'wx',mode:mode & 0o777,flush:true})
    fs.renameSync(temp,file)
  } finally {if(fs.existsSync(temp)) fs.unlinkSync(temp)}
}
function commit(mutations) {
  const changed=[]
  try {
    for (const [file,prior,next] of mutations) {
      const actual=fs.existsSync(file)?fs.readFileSync(file):null
      check(actual===null?prior===null:prior && actual.equals(prior),'写入前检测到其他修改，已停止。')
      if (actual===null?next===null:next && actual.equals(next)) continue
      replace(file,next)
      changed.push([file,prior])
      check(next===null?!fs.existsSync(file):fs.readFileSync(file).equals(next),'写入校验失败。')
    }
  } catch (err) {
    for (const [file,prior] of changed.reverse()) replace(file,prior)
    throw err
  }
}

function maintain(mode,{folder,version},data) {
  const names=[host,locate(folder)]
  const backup=target(data,'backups/openai.chatgpt-'+version)
  const meta=target(backup,'manifest.json')
  const priorManifest=fs.existsSync(meta)?fs.readFileSync(meta):null
  const report=priorManifest && JSON.parse(priorManifest.toString())
  if (report) check(report.bundle===names[1] && report.version===version,'备份与当前版本不符。')
  const current={},original={},more={},prior={}
  for (const name of names) {
    current[name]=read(folder,name)
    original[name]=report?read(backup,name):current[name]
    if (report) {
      check(digest(original[name])===report.original[name],'备份校验失败。')
      check([report.original[name],report.installed[name]].includes(digest(current[name])),'文件已被其他程序修改，保留现状 '+name)
    }
  }
  for (const n of extras) {
    const file=target(folder,n)
    prior[n]=fs.existsSync(file)?fs.readFileSync(file):null
    more[n]=read(join(__dirname,'payload'),n)
    check(!prior[n] || report && (digest(prior[n])===report.extras[n] || prior[n].equals(more[n])),
      '存在其他同名模块，保留现状 '+n)
  }
  if (mode==='restore') {
    check(report,'此扩展版本没有可用的备份。')
    commit([...names.map(n=>[target(folder,n),current[n],original[n]]),
      ...extras.map(n=>[target(folder,n),prior[n],null])])
    for (const n of [backend+'/vscode',backend+'/lib',backend]) {
      const dir=target(folder,n)
      if (fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir)
    }
    return {changed:true,text:'已还原原版 Codex 扩展 '+version}
  }
  const patched=inject(...names.map(n=>original[n].toString()))
  const updated=Object.fromEntries(names.map((n,i)=>[n,Buffer.from(patched[i])]))
  const complete=report && names.every(n=>current[n].equals(updated[n])) && extras.every(n=>prior[n]?.equals(more[n]))
  if (complete || mode==='check') return {changed:false,text:'Codex '+version+(complete?' 内嵌版已安装，文件校验通过。':' 可适配，未写入。')}
  if (!report) {
    for (const n of names) {
      const file=target(backup,n)
      if (!fs.existsSync(file)) replace(file,original[n])
      check(read(backup,n).equals(original[n]),'发现不同的原始备份，已停止。')
    }
  }
  const manifest={version,bundle:names[1],original:hashes(original),installed:hashes(updated),extras:hashes(more)}
  const saveMeta=[meta,priorManifest,Buffer.from(JSON.stringify(manifest,null,2))]
  const changes=[...extras.map(n=>[target(folder,n),prior[n],more[n]]),
    ...names.map(n=>[target(folder,n),current[n],updated[n]])]
  // First install records recovery hashes in advance. During an adapter upgrade
  // keep the previous manifest until both old and new modules are accounted for.
  commit(report?[...changes,saveMeta]:[saveMeta,...changes])
  return {changed:true,text:'已适配 Codex '+version+'，备份目录 '+backup}
}
function run({mode,dir,platform=process.platform,arch=process.arch,data=dataDir(platform)}) {
  check(['auto','install','check','restore'].includes(mode),'未知操作。')
  check(['linux','darwin','win32'].includes(platform) && ['x64','arm64'].includes(arch),'仅支持桌面版 Windows、macOS、Linux 的 x64 和 ARM64 版本。')
  const task=()=>{
    const info=active(dir,platform,arch,mode==='auto')
    if (!info) return {changed:false,text:''}
    return maintain(mode,info,data)
  }
  if (mode==='check') return task()
  check(path.isAbsolute(data),'当前用户的本地数据目录不可用。')
  fs.mkdirSync(data,{recursive:true,mode:0o700})
  // Use the bundled SQLite file lock to serialize all local VS Code windows.
  const {DatabaseSync}=require('node:sqlite')
  const db=new DatabaseSync(target(data,'adapter.sqlite'),{allowExtension:false})
  try {
    db.exec('PRAGMA busy_timeout=15000; BEGIN IMMEDIATE')
    return task()
  } finally {db.close()}
}
module.exports={run,inject,dataDir}
if (!isMainThread && workerData?.adapterTask) {
  try {parentPort.postMessage(run(workerData.adapterTask))}
  catch(error) {parentPort.postMessage({error:error.message})}
} else if (require.main===module) {
  try {console.log(run({mode:process.argv[2] || 'check',dir:join(os.homedir(),'.vscode','extensions')}).text)}
  catch(error) {console.error(error.message);process.exitCode=1}
}
