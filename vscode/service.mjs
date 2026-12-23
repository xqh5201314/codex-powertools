import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {readdirSync} from 'node:fs'
import {UUID} from '../lib/metrics.mjs'
import {LocalStore} from '../lib/store.mjs'
import {act,preferences,request} from '../lib/actions.mjs'

const enumTabs=new Set(['usage','sessions','thread','style'])
const idOf=n=>typeof n==='string' && UUID.test(n) ? n : null
const bounded=(n,limit=100000)=>Number.isSafeInteger(n)?Math.min(limit,Math.max(0,n)):0

export function parseView(raw={}) {
  if (!raw || typeof raw!=='object') throw new Error('无效视图')
  return {
    token:bounded(raw.token,Number.MAX_SAFE_INTEGER),
    tab:enumTabs.has(raw.tab)?raw.tab:'usage',open:raw.open===true,fixed:raw.fixed===true,detail:raw.detail===true,
    days:[0,1,7,30].includes(raw.days)?raw.days:7,id:idOf(raw.id),
    candidates:Array.isArray(raw.candidates)?raw.candidates.slice(0,32).map(idOf).filter(Boolean):[],
    query:typeof raw.query==='string'?raw.query.slice(0,160):'',page:bounded(raw.page),
    offset:bounded(raw.offset),archived:raw.archived===true
  }
}

export function resolveView(store,view) {
  if (view.id || view.fixed || !view.candidates.length) return {id:view.id}
  return {id:store.threadForTurns(view.candidates) || store.resolve(view) || null}
}

function patchText(change) {
  const path=String(change.path||'file').replace(/[\r\n]/g,' ')
  const kind=change.kind?.type
  const dest=String(change.kind?.move_path || path).replace(/[\r\n]/g,' ')
  const text=typeof change.diff==='string'?change.diff:''
  if (!text) return ''
  if (text.startsWith('diff --git ') || text.startsWith('--- ')) return text
  const header='--- '+(kind==='add'?'/dev/null':path)+'\n+++ '+(kind==='delete'?'/dev/null':dest)+'\n'
  if (kind!=='add' && kind!=='delete' || text.startsWith('@@ ')) return header+text
  const lines=text.replace(/\n$/,'').split('\n')
  const hunk=kind==='add'?'@@ -0,0 +1,'+lines.length+' @@':'@@ -1,'+lines.length+' +0,0 @@'
  return header+hunk+'\n'+lines.map(line=>(kind==='add'?'+':'-')+line).join('\n')
}

// Show only changes recorded for this turn. Never run commands from history, and never
// use paths in the diff to open or modify files in the working tree.
export function turnPatch(root,threadId,turnId) {
  if (!idOf(threadId) || !idOf(turnId)) throw new Error('会话或轮次编号无效')
  const file=readdirSync(root).filter(s=>/^thread_history_\d+\.sqlite$/.test(s))
    .sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))[0]
  if (!file) return ''
  const db=new DatabaseSync(join(root,file),{readOnly:true,allowExtension:false})
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=150; PRAGMA trusted_schema=OFF')
    const query=db.prepare(`SELECT item_json FROM thread_items WHERE thread_id=? AND turn_id=?
      AND item_type='fileChange' ORDER BY rollout_ordinal`)
    const parts=[]
    let total=0
    for (const row of query.iterate(threadId,turnId)) {
      const item=JSON.parse(row.item_json)
      if (item.status!=='completed' || !Array.isArray(item.changes)) continue
      for (const change of item.changes) {
        const text=patchText(change)
        total+=Buffer.byteLength(text)
        if (total>8*1024*1024) throw new Error('本轮补丁超过 8 MiB，请用原生审阅查看')
        if (text) parts.push(text)
      }
    }
    return parts.join('\n\n')
  } finally {db.close()}
}

export function service({root,cli,settings,store=new LocalStore(root),rpc}={}) {
  const context={store,settings,rpc:rpc||((method,args)=>request(cli,method,args))}
  const keys=new Map()
  let lastScan=0, lastScope='', loading=false, actionBusy=false, version=0
  async function refresh(id,focused=false,preview=false) {
    const scope=focused?(id || '')+(preview?'/preview':'/full'):'all'
    if (loading || (scope===lastScope && Date.now()-lastScan<(focused?1700:12000))) return
    loading=true
    try {
      if (!context.settings) context.settings=await preferences()
      await store.refresh(id,{focused,preview})
    } catch {
      store.state={...store.state,errors:store.state.errors+1,scanning:false}
    } finally {loading=false;lastScope=scope;lastScan=Date.now()}
  }
  async function run(cmd,view) {
    if (actionBusy) throw new Error('正在处理上一个操作')
    actionBusy=true
    try {
      if (!cmd || typeof cmd!=='object') throw new Error('操作无效')
      if (cmd.type==='scm') return {editor:'scm'}
      if (['refresh','settings'].includes(cmd.type)) return await act(context,cmd)
      if (!idOf(cmd.id) || cmd.id!==view.id) throw new Error('会话已切换，请重新选择')
      const thread=store.get(cmd.id)
      if (thread.partial && (cmd.type==='export' || cmd.type==='fork')) throw Error('请等待本会话完整记录加载完成')
      if (cmd.type==='open') return {editor:'thread',id:thread.id}
      if (cmd.type==='changes') {
        if (!idOf(cmd.turnId) || !thread.turns.some(t=>t.id===cmd.turnId)) throw new Error('无法定位这轮对话')
        const patch=turnPatch(store.root,cmd.id,cmd.turnId)
        if (!patch) return {message:'这轮没有可用的补丁记录。命令行修改可在「源代码管理」中查看。'}
        return {editor:'patch',patch}
      }
      if (!['export','fork','cost'].includes(cmd.type)) throw new Error('不支持的操作')
      return await act(context,cmd)
    } finally {actionBusy=false;version++}
  }
  return {
    store,refresh,dispose:key=>keys.delete(key),
    async answer(key,scene) {
      const view=parseView(scene.view)
      const selected=resolveView(store,view)
      view.id=selected.id
      const mirror={...view,id:view.id || null}
      const focused=!view.open || !['usage','sessions'].includes(view.tab)
      const preview=focused && !view.detail && !view.open
      if (preview) await refresh(view.id,true,true)
      else if (!focused || view.id) void refresh(view.id,focused,false)
      let notice
      if (scene.command) {
        try {notice=await run(scene.command,view)}
        catch (e) {notice={message:e.message?.slice(0,180)||'操作未完成',error:true}}
      }
      const signature=JSON.stringify([mirror,store.state,store.revision,version,Math.floor(Date.now()/30000),!!(loading && store.state.scanning)])
      if (!notice && keys.get(key)===signature) return {unchanged:true}
      keys.set(key,signature)
      const action=notice?.editor?notice:null
      const data=store.view(view)
      data.settings=context.settings||{theme:'system',compact:false,bubbles:true,bar:true}
      data.focused=focused
      if (loading && (!data.active || data.partial)) data.state={...data.state,scanning:true}
      else if (!view.id && focused) data.state={...data.state,scanning:false}
      if (!action && notice) data.notice=notice
      return {data,token:view.token,action}
    }
  }
}
