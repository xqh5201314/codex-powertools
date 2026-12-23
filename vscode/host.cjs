'use strict'
// This module handles only Codex Powertools messages. Existing Codex messages never
// reach it. VS Code owns the webview, editor, authentication and normal code review.
const path=require('node:path')
const {Worker}=require('node:worker_threads')
const vscode=require('vscode')
const views=new Map()
const viewKeys=new WeakMap()
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const replyType='local-powertools/response-v1'
let instance, serial=0, stop, warned=false
function startup() {
  const system={linux:'linux',darwin:'macos',win32:'windows'}[process.platform]
  const cpu={x64:'x86_64',arm64:'aarch64'}[process.arch]
  const cli=path.resolve(__dirname,'../../../bin',system+'-'+cpu,process.platform==='win32'?'codex.exe':'codex')
  const worker=new Worker(path.join(__dirname,'worker.mjs'),{workerData:{cli},execArgv:[]})
  worker.on('message',answer)
  worker.on('error',()=>{
    if (!warned) vscode.window.showWarningMessage('Codex Powertools 无法读取本地统计，原生对话仍可使用。')
    warned=true
  })
  worker.on('exit',()=>{if (instance===worker) instance=undefined})
  return worker
}
function release(key) {
  views.delete(key)
  instance?.postMessage({key,dispose:true})
  if (views.size) return
  clearTimeout(stop)
  stop=setTimeout(()=>{if (!views.size) {const w=instance;instance=undefined;void w?.terminate()}},10000)
  stop.unref()
}
async function editor(action) {
  if (action.editor==='patch' && typeof action.patch==='string') {
    const doc=await vscode.workspace.openTextDocument({language:'diff',content:action.patch})
    await vscode.window.showTextDocument(doc,{preview:true,viewColumn:vscode.ViewColumn.Active})
    return '已在 VS Code 打开本轮补丁'
  }
  if (action.editor==='thread' && uuid.test(action.id)) {
    const uri=vscode.Uri.from({scheme:'openai-codex',authority:'route',path:'/local/'+action.id})
    await vscode.commands.executeCommand('vscode.openWith',uri,'chatgpt.conversationEditor')
    return '已在 VS Code 打开本地会话'
  }
  if (action.editor==='scm') {
    await vscode.commands.executeCommand('workbench.view.scm')
    return '已打开源代码管理'
  }
  throw Error('不支持的编辑器操作')
}
async function answer(packet) {
  const {key,seq,data,action,token,failed,bridge}=packet
  const slot=views.get(key)
  if (!slot || slot.seq!==seq || slot.bridge!==bridge) return
  if (action && data) {
    try {data.notice={message:await editor(action)}}
    catch {data.notice={message:'无法在编辑器中打开，请确认工作区和会话仍然有效',error:true}}
  }
  slot.waiting=false
  try {await slot.webview.postMessage({type:replyType,bridge,seq,token,data,failed})} catch {}
}
exports.receive=function(owner,m) {
  if (!vscode.workspace.isTrusted || !uuid.test(m.bridge) || !Number.isSafeInteger(m.seq) || !m.scene?.view) return
  let key=viewKeys.get(owner)
  if (!key) {
    key=++serial
    viewKeys.set(owner,key)
    views.set(key,{webview:owner.webview,seq:0,waiting:false})
    owner.onDidDispose(()=>release(key))
  }
  const slot=views.get(key)
  if (!slot || (slot.bridge===m.bridge && slot.waiting && Date.now()-slot.start<55000)) return
  if (slot.bridge!==m.bridge) instance?.postMessage({key,dispose:true})
  slot.bridge=m.bridge
  slot.seq=m.seq;slot.waiting=true;slot.start=Date.now()
  try {
    instance??=startup()
    instance.postMessage({key,seq:m.seq,bridge:m.bridge,scene:m.scene})
  } catch {
    slot.waiting=false
    void slot.webview.postMessage({type:replyType,bridge:m.bridge,seq:m.seq,failed:true})
  }
}
