import {DatabaseSync} from 'node:sqlite'
import {basename, join, resolve} from 'node:path'
import {existsSync, readdirSync, statSync, promises as fs} from 'node:fs'
import {homedir} from 'node:os'
import {UUID, addMessage, aggregate, chooseWindows, newTurn, points, readLog, record, telemetry} from './metrics.mjs'

const previewSize=2*1024*1024
const maxPreviewSize=32*1024*1024

// A single attachment can fill the entire preview. Retain the parsed prefix
// for appends. On cold opens, widen the window only when a reading is missing.
async function readSession(file,old,meta,preview) {
  const {id,size,ino}=file
  const limited=preview && file.file?.endsWith('.jsonl') && size>previewSize
  const append=old?.bytes>0 && old.file===file.file && file.file && !file.file.endsWith('.zst') &&
    old.ino===ino && size>old.bytes && (!limited || size-old.bytes<=maxPreviewSize)
  for (let span=previewSize; ;span*=4) {
    const t=append ? old : record(id)
    const start=limited && !append ? Math.max(0,size-span) : 0
    if (start) {t.partial=true;t.bytes=start}
    Object.assign(t,meta,{file:file.file,ino,model:meta.model || t.model,cwd:meta.cwd || t.cwd})
    if (file.file) await readLog(t,file.file,size,start>0)
    if (!start || span>=maxPreviewSize || t.contextReset ||
        (t.context?.capacity && telemetry(t).speed)) return t
  }
}

function openDb(root,name) {
  const file = readdirSync(root).filter(f=>f.startsWith(name+'_') && f.endsWith('.sqlite') &&
    /^\d+$/.test(f.slice(name.length+1,-7))).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))[0]
  if (!file) return null
  const db = new DatabaseSync(join(root,file), {readOnly:true, allowExtension:false})
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=200; PRAGMA trusted_schema=OFF')
  return db
}
function metadata(root,only) {
  const result = new Map()
  let db
  try {
    db = openDb(root,'state')
    if (!db) return result
    const names = db.prepare('PRAGMA table_info(threads)').all().map(r=>r.name)
    const cols = ['id','name','title','cwd','model','archived','updated_at','creator_account_id'].filter(s=>names.includes(s))
    const query=db.prepare('SELECT '+cols.join(',')+' FROM threads'+(only?' WHERE id=?':''))
    for (const row of only?query.iterate(only):query.iterate()) result.set(row.id,row)
  } catch { /* Older installations may only have JSONL files. */ }
  finally {db?.close()}
  return result
}
function findFiles(root,files,archived,depth=0,only=null) {
  if (!existsSync(root) || depth>4) return
  for (const file of readdirSync(root,{withFileTypes:true})) {
    const path = join(root,file.name)
    if (file.isDirectory()) {findFiles(path,files,archived,depth+1,only);continue}
    if (!file.isFile()) continue
    const id = /([0-9a-f-]{36})\.jsonl(?:\.zst)?$/i.exec(file.name)?.[1]
    if (!id || (only && id!==only) || !UUID.test(id)) continue
    const known = files.get(id)
    if (known && (!known.file.endsWith('.zst') || path.endsWith('.zst'))) continue
    const stat = statSync(path,{throwIfNoEntry:false})
    if (stat) files.set(id,{id,file:path,archived,size:stat.size,mtime:stat.mtimeMs,ino:stat.ino})
  }
}

// SQLite projections can outlive a log (or be populated while a log migrates).
// Limit recovery to visible message and command items.
function projected(db,id) {
  const turns = new Map()
  const query = db.prepare('SELECT turn_id,status,started_at,completed_at FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal')
  for (const r of query.iterate(id)) {
    const turn = newTurn(r.turn_id,stamp(r.started_at),r.status)
    turn.end = stamp(r.completed_at)
    turns.set(turn.id,turn)
  }
  const items = db.prepare(`SELECT turn_id,item_json,created_at_ms FROM thread_items
    WHERE thread_id=? AND item_type IN ('agentMessage','userMessage','commandExecution')
    ORDER BY rollout_ordinal`)
  for (const row of items.iterate(id)) {
    const turn = turns.get(row.turn_id)
    if (!turn) continue
    let item
    try {item = JSON.parse(row.item_json)} catch {continue}
    if (item.type === 'agentMessage') addMessage(turn,'assistant',item.text,row.created_at_ms,item.phase)
    if (item.type === 'userMessage') addMessage(turn,'user',item.content?.map(p=>p.text).filter(Boolean).join('\n'),row.created_at_ms)
    if (item.type === 'commandExecution') {
      turn.tools++
      addMessage(turn,'command',item.command,row.created_at_ms)
    }
  }
  return [...turns.values()]
}
const stamp = n => n && n<1e11 ? n*1000 : n
const tidy = s => (s || '').replace(/\s+/g,' ').trim()
function title(t) {
  return tidy(t.name || t.turns[0]?.messages.find(m=>m.role==='user')?.text || '会话 '+t.id.slice(0,8)).slice(0,130)
}
function summary(t) {
  const last = t.turns.at(-1)
  return {id:t.id,title:title(t),project:basename(t.cwd || ''),updated:t.updated,
    archived:t.archived, status:last?.status, model:t.model}
}
function snippet(t,term) {
  const excerpt = text => {
    const i = text.toLowerCase().indexOf(term)
    return i<0 ? null : (i>42?'…':'')+tidy(text.slice(Math.max(i-42,0),i+term.length+74))
  }
  if (excerpt(t.name || '') || excerpt(t.cwd || '') || t.id.includes(term)) return {text:'',kind:'title'}
  for (let i=t.turns.length-1;i>=0;i--) {
    for (const m of t.turns[i].messages) {
      const text = excerpt(m.text)
      if (text) return {text,kind:m.role,turn:t.turns[i].id,page:Math.floor((t.turns.length-1-i)/16)}
    }
  }
  return null
}
export function details(t, page=0) {
  const last = t.turns.at(-1)
  const clips = [...t.turns].reverse().slice(page*16,page*16+16).map((turn,i) => ({
    id:turn.id, index:t.turns.length-page*16-i, time:turn.time, status:turn.status,
    prompt:tidy(turn.messages.find(m=>m.role==='user')?.text).slice(0,180),
    reply:tidy(turn.messages.findLast(m=>m.role==='assistant')?.text).slice(0,200)
  }))
  return {...summary(t),count:t.turns.length,clips, page, context:t.context,compactions:t.compactions,
    total:aggregate([t],0).total, plan:last?.plan || [],tools:Math.max(last?.tools||0,last?.execCount||0),
    agents:last?.agents || 0, lastTool:last?.lastTool, start:last?.time, end:last?.end,
    progress:tidy(last?.messages.findLast(m=>m.role==='assistant')?.text).slice(0,260)}
}
export function markdown(t) {
  const out = ['# '+title(t),'','会话 `'+t.id+'`','']
  for (const [index,turn] of t.turns.entries()) {
    const visible=turn.messages.filter(m=>m.role==='user'||m.role==='assistant')
    if (!visible.length) continue
    out.push('## 第 '+(index+1)+' 轮','')
    for (const m of visible) {
      out.push('### '+(m.role==='user'?'我':'Codex'),'',m.text,'')
    }
  }
  return out.join('\n')
}
export async function exportThread(t,dir=join(homedir(),'Downloads','Codex-Powertools')) {
  if (!UUID.test(t.id)) throw new Error('会话编号无效')
  await fs.mkdir(dir,{recursive:true,mode:0o700})
  const file = join(dir,t.id+'-'+Date.now()+'.md')
  await fs.writeFile(file,markdown(t),{encoding:'utf8',mode:0o600,flag:'wx'})
  return file
}

export class LocalStore {
  constructor(root = process.env.CODEX_HOME || join(homedir(),'.codex')) {
    this.root = resolve(root)
    this.entries = new Map()
    this.manualLimits=[]
    this.costs=new Map()
    this.revision=0
    this.live=null
    this.state={done:0,total:0,errors:0,scanning:true}
  }
  // Resolve an on-screen turn without parsing or opening unrelated conversations.
  threadForTurns(candidates) {
    const ids=candidates.filter(id=>UUID.test(id)).slice(0,16)
    if (!ids.length) return null
    let db
    try {
      db=openDb(this.root,'thread_history')
      if (!db) return null
      const matches=db.prepare('SELECT DISTINCT thread_id FROM thread_turns WHERE turn_id IN ('+
        ids.map(()=>'?').join(',')+') LIMIT 2').all(...ids)
      return matches.length===1 && UUID.test(matches[0].thread_id)?matches[0].thread_id:null
    } catch {return null} finally {db?.close()}
  }
  async refresh(priority,{focused=false,preview=false}={}) {
    if (focused && !UUID.test(priority)) return
    const only=focused?priority:null
    if (this.live) await this.live
    if (this.refreshing) return
    this.refreshing=true
    let release
    this.live=new Promise(resolve=>{release=resolve})
    try {
      const files = new Map()
      findFiles(join(this.root,'sessions'),files,false,0,only)
      if (!only || !files.has(only)) findFiles(join(this.root,'archived_sessions'),files,true,0,only)
      const meta = metadata(this.root,only)
      const todo = [...files.values()].sort((a,b)=>Number(b.id===priority)-Number(a.id===priority) || b.mtime-a.mtime)
      for (const [id,row] of meta) if (!files.has(id) && UUID.test(id)) todo.push({id,mtime:stamp(row.updated_at)})
      let done=0, errors=0, db
      const tracked = new Set(todo.map(t=>t.id))
      for (const id of this.entries.keys()) if ((!only || id===only) && !tracked.has(id)) {this.entries.delete(id);this.revision++}
      try {
        for (const file of todo) {
          const {id,mtime} = file
          const cached = this.entries.get(id)
          const old = cached?.partial && !preview ? null : cached
          const info = meta.get(id)
          const name = info?.name || info?.title || ''
          const archived = !!(file.archived || info?.archived)
          if (old && old.file===file.file && old.mtime===mtime && old.bytes===file.size && old.name===name && old.archived===archived) {done++; continue}
          this.state={done,total:todo.length,errors,scanning:true}
          try {
            const t=await readSession(file,old,{name,archived,account:info?.creator_account_id,
              model:info?.model,cwd:info?.cwd},preview)
            if (!t.partial && (!file.file || !t.turns.length)) {
              db ??= openDb(this.root,'thread_history')
              if (db) t.turns=projected(db,id)
              if (!file.file) t.bytes=undefined
            }
            if (file.file || t.turns.length) {
              t.mtime=mtime
              t.updated = t.updated || mtime
              this.entries.set(id,t)
              this.revision++
            }
          } catch { errors++ }
          done++
        }
      } finally {db?.close()}
      this.state={done,total:todo.length,errors,scanning:false}
    } finally {this.refreshing=false;this.live=null;release()}
  }
  get(id) {
    if (typeof id !== 'string' || !UUID.test(id) || !this.entries.has(id)) throw new Error('找不到本地会话，请等待索引完成')
    return this.entries.get(id)
  }
  resolve(view) {
    if (view.id && this.entries.has(view.id)) return view.id
    if (view.fixed) return view.id
    const ids = new Set((view.candidates || []).filter(id=>UUID.test(id)).slice(0,32))
    if (!ids.size) return view.id
    for (const id of ids) if (this.entries.has(id)) return id
    const matches=[]
    for (const t of this.entries.values()) {
      const turn=t.turns.findLast(v=>ids.has(v.id))
      if (turn) matches.push(t)
    }
    // Related forks may share earlier turns. Never pick between ambiguous matches.
    return matches.length===1 ? matches[0].id : view.id
  }
  view({id,open,tab,days,query,page,offset,archived}) {
    const list = [...this.entries.values()].sort((a,b)=>b.updated-a.updated)
    const selected = this.entries.get(id)
    const account = selected?.account || list.find(t=>t.account)?.account
    const same = list.filter(t=>t.account===account)
    const limits = chooseWindows([...same.flatMap(t=>[...t.limits.values()]),...this.manualLimits])
    const last = selected && points(selected).at(-1)
    const result = {state:this.state,count:list.length,limits,active:selected?.id,context:selected?.context,
      cache:last?.input ? last.cached/last.input : null, status:selected?.turns.at(-1)?.status}
    if (selected) {
      if (selected.partial) result.partial=true
      if (selected.contextReset) result.contextReset=true
      result.live={...telemetry(selected),cost:this.costs.get(selected.id)}
      if (!result.context && !selected.contextReset && last && selected.capacity && !selected.compactions)
        result.context={tokens:last.total,capacity:selected.capacity,input:last.input,cached:last.cached,time:last.time}
    }
    if (!open) return result
    if (tab==='usage') {
      result.stats=aggregate(list,[1,7,30,0].includes(days)?days:7)
      result.recent=list.flatMap(t=>points(t).slice(-8).map(p=>({
        id:t.id,time:p.time,model:p.model || t.model,total:p.total,cached:p.cached,input:p.input
      }))).sort((a,b)=>b.time-a.time).slice(0,8)
    }
    if (tab==='sessions') {
      const term = typeof query==='string' ? query.trim().toLowerCase().slice(0,160) : ''
      const matches=[]
      for (const t of list) {
        if (t.archived && !archived) continue
        const match = term ? snippet(t,term) : null
        if (term && !match) continue
        matches.push({...summary(t),match})
      }
      const start = Math.max(0,Number(offset)||0)
      result.matches=matches.slice(start,start+24)
      result.total=matches.length
    }
    if (tab==='thread' && selected && !selected.partial) result.thread=details(selected,Math.max(0,Number(page)||0))
    return result
  }
}
