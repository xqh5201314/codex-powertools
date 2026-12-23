'use strict'
const vscode=require('vscode')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {Worker}=require('node:worker_threads')
function maintain(installer,mode,dir) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(installer,{workerData:{adapterTask:{mode,dir}},execArgv:[]})
    worker.once('message',result=>result.error?reject(new Error(result.error)):resolve(result))
    worker.once('error',reject)
    worker.once('exit',code=>reject(new Error('适配进程提前退出 '+code)))
  })
}

exports.activate=function(context) {
  if (!vscode.workspace.isTrusted) return
  const parent=path.dirname(context.extensionPath)
  const dir=fs.existsSync(path.join(parent,'extensions.json'))?parent:path.join(os.homedir(),'.vscode','extensions')
  const registry=path.join(dir,'extensions.json')
  const installer=path.join(context.extensionPath,'installer.cjs')
  const config=()=>vscode.workspace.getConfiguration('codexPowertools')
  const enabled=()=>config().get('autoAdapt',true)
  const channel=vscode.window.createOutputChannel('Codex Powertools')
  let disposed=false, timer, queued=Promise.resolve(), lastProblem=''
  async function apply(mode) {
    if (disposed || (mode==='auto' && !enabled())) return
    try {
      if (mode==='restore') await config().update('autoAdapt',false,vscode.ConfigurationTarget.Global)
      if (mode!=='restore' && (!process.getBuiltinModule?.('node:sqlite')?.DatabaseSync ||
        !require('node:zlib').createZstdDecompress)) throw Error('请更新 VS Code，当前内置运行环境缺少 SQLite 或 Zstandard 支持。')
      const {text:line,changed}=await maintain(installer,mode,dir)
      lastProblem=''
      if (disposed || !line) return
      channel.appendLine(line)
      if (changed) {
        const message=mode==='restore'?'已关闭自动适配并还原 Codex。':'已为 Codex 安装 Powertools。'
        void vscode.window.showInformationMessage(message+' 请在任务结束后重载窗口生效。','重新加载窗口')
          .then(answer=>{if (answer==='重新加载窗口') return vscode.commands.executeCommand('workbench.action.reloadWindow')})
      } else if (mode!=='auto') {
        void vscode.window.showInformationMessage(line)
      }
    } catch (err) {
      if (disposed) return
      const reason=(err.stderr || err.message || '操作未完成').trim().slice(0,300)
      channel.appendLine(reason)
      if (mode!=='auto' || reason!==lastProblem) {
        const action=mode==='restore'?'还原未完成，请核对自动适配设置。':'本次未能适配 Codex。'
        void vscode.window.showWarningMessage('Codex Powertools '+action+reason)
      }
      lastProblem=reason
    }
  }
  const queue=mode=>(queued=queued.then(()=>apply(mode)))
  function schedule() {
    clearTimeout(timer)
    if (!disposed && enabled()) timer=setTimeout(()=>queue('auto'),1500)
  }
  // Updates can change the registered version before VS Code reloads its extension host.
  // Watch the small registry only. Never watch projects, user conversations or credentials.
  fs.watchFile(registry,{interval:4000,persistent:false},schedule)
  context.subscriptions.push(
    channel,
    vscode.commands.registerCommand('codexPowertools.adaptNow',()=>queue('install')),
    vscode.commands.registerCommand('codexPowertools.restore',()=>queue('restore')),
    vscode.workspace.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('codexPowertools.autoAdapt')) schedule()}),
    vscode.extensions.onDidChange(schedule),
    {dispose(){disposed=true;clearTimeout(timer);fs.unwatchFile(registry,schedule)}}
  )
  schedule()
}
