// Index only usage, visible messages and task events. No tool results or reasoning content.
import {createReadStream} from 'node:fs'
import {createZstdDecompress} from 'node:zlib'

export const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const number = value => Number.isFinite(value) && value > 0 ? value : 0
export function usage(v = {}) {
  const input = number(v.input_tokens)
  const output = number(v.output_tokens)
  return {input, output, cached: Math.min(input, number(v.cached_input_tokens)),
    total: number(v.total_tokens) || input + output}
}

export function windows(snapshot, timestamp) {
  if (!snapshot || !timestamp) return []
  const id = snapshot.limitId || snapshot.limit_id
  if (id && id !== 'codex') return []
  const result = []
  for (const w of [snapshot.primary, snapshot.secondary]) {
    if (!w) continue
    const mins = Number(w.windowDurationMins ?? w.window_minutes)
    const used = w.usedPercent ?? w.used_percent
    const reset = Number(w.resetsAt ?? w.resets_at) * 1000
    if (mins > 0 && Number.isFinite(used)) {
      result.push({mins, used: Math.min(100, Math.max(0,used)), reset: reset || null, timestamp})
    }
  }
  return result
}

export function chooseWindows(list, now = Date.now()) {
  const byTime = new Map()
  for (const w of list) {
    if (!byTime.has(w.mins) || byTime.get(w.mins).timestamp < w.timestamp) byTime.set(w.mins, w)
  }
  return [...byTime.values()].map(w => ({...w, expired: w.reset ? now >= w.reset : now-w.timestamp > w.mins*60000}))
    .sort((a,b) => a.mins-b.mins)
}

function parseJson(text) {
  try { return JSON.parse(text) } catch { return null }
}
function content(parts) {
  if (!Array.isArray(parts)) return ''
  return parts.map(p => typeof p?.text === 'string' ? p.text : '').filter(Boolean).join('\n')
}
function plan(list) {
  return Array.isArray(list) ? list.filter(p => typeof p?.step === 'string')
    .map(p => ({step:p.step.slice(0,420), status:p.status})).slice(0,100) : []
}
export function newTurn(id, time, status='inProgress') {
  return {id, time, status, messages:[], tools:0, plan:[], end:null, lastTool:'', agents:0}
}
export function addMessage(turn, role, text, time, phase) {
  if (typeof text !== 'string' || !text.trim()) return
  const prev = turn.messages.at(-1)
  if (prev?.role === role && prev.text === text && role !== 'command') return
  turn.messages.push({role, text, time, phase})
}
export function record(id) {
  return {id, model:'', points:[], legacy:[], turns:[], limits:new Map(), responseIds:new Set(),
    context:null, capacity:0, compactions:0, updated:0, bytes:0, skipped:0, toolMs:0}
}

function ensureTurn(thread, id, time) {
  let last = thread.turns.at(-1)
  if (!last || (id && last.id !== id)) {
    last = newTurn(id, time)
    thread.turns.push(last)
  }
  return last
}

function sampleTime(thread,time,legacy) {
  const last = (legacy ? thread.legacy : thread.points).at(-1)
  const turn = thread.turns.at(-1)
  const start=turn?.time || (thread.partial && last?.time)
  if (!start || !time) return null
  const begin = Math.max(start, last?.time || 0, thread.toolEnd || 0)
  // Zero-length batches, replayed histories and long user pauses are not speed samples.
  const ms=time-begin
  return ms>=100 && ms<600000 ? ms : null
}
function toolFinished(thread, time, call) {
  const begin=thread.toolStarts?.get(call)
  if (begin && time>=begin && time-begin<86400000) thread.toolMs+=time-begin
  thread.toolStarts?.delete(call)
  if (time) thread.toolEnd=time
}
function trackCount(thread, payload, time) {
  if (!thread.inherited) for (const win of windows(payload.rate_limits, time)) thread.limits.set(win.mins, win)
  const info = payload.info
  if (!info) return
  thread.capacity = number(info.model_context_window) || thread.capacity
  const current = usage(info.last_token_usage || {})
  if (current.total) {
    thread.context = {tokens:current.total, input:current.input, cached:current.cached, capacity:thread.capacity, time}
    thread.contextReset=false
  }
  // Old logs can repeat the same cumulative count in quota-only events.
  const total = usage(info.total_token_usage || {})
  const prev = thread.previous
  if (!total.total || total.total === prev?.total) return
  thread.previous = total
  const delta = prev && prev.total < total.total
    ? Object.fromEntries(Object.keys(total).map(k => [k, number(total[k]-prev[k])]))
    : current.total ? current : total
  const turn = thread.turns.at(-1)
  if (!thread.inherited) {
    thread.legacy.push({...delta, time, ms:sampleTime(thread,time,true), model:thread.model, turnId:turn?.id})
  }
}

function itemMessage(turn, item, time) {
  if (item.type === 'UserMessage') addMessage(turn,'user',content(item.content),time)
  if (item.type === 'AgentMessage') addMessage(turn,'assistant',content(item.content),time,item.phase)
  if (item.type === 'CommandExecution') {
    const cmd = Array.isArray(item.command) ? item.command.join(' ') : item.command
    if (turn.messages.at(-1)?.role !== 'command' || !cmd?.includes(turn.messages.at(-1).text))
      addMessage(turn,'command',cmd,time)
    turn.execCount = (turn.execCount || 0)+1
  }
  if (item.type === 'SubAgentActivity') turn.agents++
}

export function ingest(thread, row) {
  const p = row?.payload
  if (!p || typeof p !== 'object') return
  const time = Date.parse(row.timestamp) || 0
  thread.updated = Math.max(thread.updated, time)
  if (row.type === 'session_meta') {
    // A real fork can include the parent's session_meta and replayed token_count rows.
    if (p.id && p.id!==thread.id) return
    thread.created = Date.parse(p.timestamp) || time
    thread.forked = p.forked_from_id || p.forked_from_thread_id
    thread.inherited = !!thread.forked
    if (typeof p.cwd === 'string') thread.cwd = p.cwd
    return
  }
  if (row.type === 'token_usage_record') {
    if ((p.thread_id && thread.id !== p.thread_id) || !p.usage) return
    thread.inherited = false
    if (p.response_id && thread.responseIds.has(p.response_id)) return
    if (p.response_id) thread.responseIds.add(p.response_id)
    const sample = usage(p.usage)
    if (sample.total) thread.points.push({...sample, time, ms:sampleTime(thread,time,false), model:p.model || thread.model,
      turnId:p.turn_id, response:p.response_id})
    return
  }
  if (row.type === 'turn_context') {
    thread.model = p.model || thread.model
    if (p.turn_id) ensureTurn(thread,p.turn_id,time)
    return
  }
  if (row.type === 'compacted') {
    thread.compactions++
    thread.context = null
    thread.contextReset = true
    return
  }
  if (row.type === 'response_item') {
    if (p.type !== 'function_call' && p.type !== 'custom_tool_call') return
    if (p.call_id) {
      thread.toolStarts ??= new Map()
      thread.toolStarts.set(p.call_id,time)
    }
    const turn = ensureTurn(thread,null,time)
    turn.tools++
    turn.lastTool = String(p.name || '').slice(0,80)
    if (p.name === 'update_plan') turn.plan = plan(parseJson(p.arguments)?.plan)
    if (['exec_command','shell','shell_command'].includes(p.name)) {
      const args = parseJson(p.arguments)
      const cmd = args?.cmd ?? args?.command
      addMessage(turn,'command',Array.isArray(cmd) ? cmd.join(' ') : cmd,time)
    }
    return
  }
  if (row.type !== 'event_msg') return
  if (p.type === 'thread_settings_applied' && p.thread_id===thread.id) thread.inherited=false
  if (p.type === 'token_count') return trackCount(thread,p,time)
  if (p.type === 'task_started') {
    thread.capacity = number(p.model_context_window) || thread.capacity
    ensureTurn(thread,p.turn_id,time)
    return
  }
  if (p.type === 'context_compacted') {
    thread.context = null
    thread.contextReset = true
    return
  }
  if (!['task_complete','turn_aborted','error','user_message','agent_message','item_completed','plan_update'].includes(p.type)) return
  const turn = ensureTurn(thread,p.turn_id,time)
  switch (p.type) {
    case 'user_message': addMessage(turn,'user',p.message,time); break
    case 'agent_message': addMessage(turn,'assistant',p.message,time,p.phase); break
    case 'item_completed': itemMessage(turn,p.item || {},time); break
    case 'plan_update': turn.plan = plan(p.plan); break
    case 'task_complete':
      if (p.last_agent_message && !turn.messages.some(m=>m.role==='assistant' && m.text===p.last_agent_message))
        addMessage(turn,'assistant',p.last_agent_message,time,'final_answer')
      turn.firstTokenMs=number(p.time_to_first_token_ms) || null
      turn.status = 'completed'
      turn.end = time
      break
    case 'turn_aborted': turn.status = 'interrupted'; turn.end = time; break
    case 'error': turn.status = 'failed'; turn.end = time; break
  }
}

// New Codex logs contain both token_usage_record and token_count. Prefer records,
// retaining old-format turns if a session straddles the format change.
export function points(thread) {
  if (!thread.points.length) return thread.legacy
  if (thread._length !== thread.points.length + thread.legacy.length) {
    const turns = new Set(thread.points.map(p => p.turnId))
    thread._points = [...thread.legacy.filter(p => p.turnId && !turns.has(p.turnId) && p.time < thread.points[0].time),...thread.points]
    thread._length = thread.points.length + thread.legacy.length
  }
  return thread._points
}

// Skip big base64 image/tool payloads without decoding their entire lines.
// Keep partial writes unread until a newline arrives on a later scan.
function wanted(head) {
  return /"type"\s*:\s*"(?:session_meta|turn_context|token_usage_record)"/.test(head) ||
    (/"type"\s*:\s*"event_msg"/.test(head) &&
      !/"type"\s*:\s*"(?:Reasoning|McpToolCall|WebSearch|ImageGeneration|mcp_tool_call_end|web_search_end|exec_command_end)"/.test(head)) ||
    (/"type"\s*:\s*"response_item"/.test(head) && /"type"\s*:\s*"(?:custom_tool_call|function_call)"/.test(head))
}
export async function readLog(thread, file, size, skipFirst=false) {
  const compressed = file.endsWith('.zst')
  if (!size || size === thread.bytes) return
  const stream = createReadStream(file,{start:compressed ? 0 : thread.bytes, end:size-1,highWaterMark:256*1024})
  const input = compressed ? stream.pipe(createZstdDecompress()) : stream
  if (compressed) stream.on('error',e => input.destroy(e))
  let offset = compressed ? 0 : thread.bytes
  let pieces = [], length = 0, skip = skipFirst, header = null
  try {
    for await (const chunk of input) {
      let start = 0
      while (start < chunk.length) {
        const nl = chunk.indexOf(10, start)
        const part = chunk.subarray(start, nl < 0 ? chunk.length : nl)
        length += part.length
        if (!skip && (!pieces.length || length-part.length < 480) && (nl >= 0 || length >= 480)) {
          const head = pieces.length ? Buffer.concat([...pieces,part],Math.min(length,480)).toString() : part.toString('utf8',0,480)
          // The replacement history in a compaction row may be hundreds of MB.
          if (/"type"\s*:\s*"compacted"/.test(head)) {
            header={type:'compacted',timestamp:/"timestamp"\s*:\s*"([^"]+)"/.exec(head)?.[1],payload:{}}
            skip=true
          } else if (/"type"\s*:\s*"(?:custom_tool_call_output|function_call_output)"/.test(head)) {
            header={type:'toolEnd', timestamp:/"timestamp"\s*:\s*"([^"]+)"/.exec(head)?.[1],
              call:/"call_id"\s*:\s*"([^"]+)"/.exec(head)?.[1]}
            skip=true
          } else if (!wanted(head)) skip=true
        }
        if (!skip && length > 8*1024*1024) {skip=true; thread.skipped++}
        if (!skip) pieces.push(part)
        if (nl === -1) break
        if (header?.type==='toolEnd') toolFinished(thread,Date.parse(header.timestamp),header.call)
        else if (header) ingest(thread,header)
        header=null
        if (!skip) {
          const line = pieces.length === 1 ? pieces[0] : Buffer.concat(pieces)
          if (wanted(line.toString('utf8',0,480))) {
            const row = parseJson(line.toString())
            if (row) ingest(thread,row)
            else thread.skipped++
          }
        }
        offset += length+1
        if (!compressed) thread.bytes = offset
        pieces = []; length = 0; skip = false
        start = nl+1
      }
    }
    if (compressed) thread.bytes = size
  } finally { stream.destroy() }
}

export function aggregate(entries,days=7,now=Date.now()) {
  const start = new Date(now)
  start.setHours(0,0,0,0)
  start.setDate(start.getDate()-(days || 30)+1)
  const since = days ? start.getTime() : 0
  const series = Array.from({length:days || 30},(_,i)=>{
    const date = new Date(start); date.setDate(date.getDate()+i)
    return {time:date.getTime(), total:0}
  })
  const byDay = new Map(series.map(d=>[d.time,d]))
  const total = {...usage(),requests:0}
  const byModel = new Map()
  const ids = new Set()
  for (const t of entries) for (const p of points(t)) {
    if (p.time < since || p.time > now || (p.response && ids.has(p.response))) continue
    if (p.response) ids.add(p.response)
    const name = p.model || t.model || '未标注'
    if (!byModel.has(name)) byModel.set(name,{name,...usage(),requests:0})
    for (const target of [total,byModel.get(name)]) {
      for (const k of ['input','output','cached','total']) target[k]+=p[k]
      target.requests++
    }
    const date = new Date(p.time); date.setHours(0,0,0,0)
    const day = byDay.get(date.getTime())
    if (day) day.total+=p.total
  }
  return {...total, series, models:[...byModel.values()].sort((a,b)=>b.total-a.total)}
}

// Effective output throughput is estimated between log events, not measured at the transport.
export function telemetry(t) {
  const samples=points(t)
  if (t.snapshot && t.snapshot.key===t.bytes && t.snapshot.count===samples.length) return t.snapshot.value
  const series=[]
  let input=0,cached=0,total=0,output=0,modelMs=0,peak=0
  for (const p of samples) {
    input+=p.input; cached+=p.cached; total+=p.total
    if (!(p.ms && p.output)) continue
    const speed=1000*p.output/p.ms
    modelMs+=p.ms;output+=p.output
    peak=Math.max(speed,peak)
    series.push({speed,time:p.time,cache:p.input?p.cached/p.input:null,output:p.output})
  }
  const recent=series.slice(-14)
  const value={
    turns:t.turns.length,requests:samples.length,model:samples.at(-1)?.model || t.model,
    compactions:t.compactions,total,cache:input?cached/input:null,series:recent,
    firstToken:t.turns.findLast(turn=>turn.firstTokenMs)?.firstTokenMs || null,
    speed:recent.at(-1)?.speed || null,mean:modelMs?output*1000/modelMs:null,
    peak:peak||null,modelMs,toolMs:t.toolMs
  }
  t.snapshot={key:t.bytes,count:samples.length,value}
  return value
}
