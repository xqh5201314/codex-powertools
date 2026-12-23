import {spawn} from 'node:child_process'
import {EventEmitter} from 'node:events'

// A child-process pipe scoped to this invocation. No listening socket or port.
export class Pipe extends EventEmitter {
  constructor(binary,args=[],options={}) {
    super()
    this.process=spawn(binary,[...args,'--remote-debugging-pipe'],
      {...options,stdio:['ignore','ignore',options.stderr || 'ignore','pipe','pipe']})
    this.sequence=0
    this.pending=new Map()
    this.closed=false
    const end=()=>{
      if (this.closed) return
      this.closed=true
      for (const p of this.pending.values()) p.reject(new Error('管道已关闭'))
      this.pending.clear()
      this.emit('close')
    }
    this.process.once('exit',end)
    this.process.once('error',end)
    const input=this.process.stdio[4]
    input.on('end',end)
    this.process.stdio[3].on('error',end)
    input.on('error',end)
    let buf=''
    input.setEncoding('utf8')
    input.on('data',fragment=>{
      const messages=(buf+fragment).split('\0')
      buf=messages.pop()
      for (const raw of messages) {
        let msg
        try {msg=JSON.parse(raw)} catch {continue}
        const pending=this.pending.get(msg.id)
        if (pending) {
          this.pending.delete(msg.id)
          if (msg.error) pending.reject(new Error(msg.error.message))
          else pending.resolve(msg.result)
        } else if (msg.method==='Target.detachedFromTarget') this.emit('detach',msg.params.sessionId)
      }
    })
  }
  send(method,params={},sessionId) {
    if (this.closed) return Promise.reject(new Error('管道已关闭'))
    const id=++this.sequence
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error(method+' 超时'))},6000)
      this.pending.set(id,{resolve:r=>{clearTimeout(timer);resolve(r)},reject:e=>{clearTimeout(timer);reject(e)}})
      this.process.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
    })
  }
}

export function appPage(url) {
  try {
    const u=new URL(url)
    return u.protocol==='app:' && u.host==='-' && !u.username && !u.password &&
      /^\/(?:index\.html|local\/[0-9a-f-]{36}|threads\/[0-9a-f-]{36})?$/i.test(u.pathname)
  } catch {return false}
}
export async function attach(pipe,targetId,code,allowed=appPage) {
  const {sessionId}=await pipe.send('Target.attachToTarget',{targetId,flatten:true})
  try {
    const {frameTree}=await pipe.send('Page.getFrameTree',{},sessionId)
    if (!allowed(frameTree.frame.url)) throw new Error('当前页面不是 Codex 主页面')
    const isolated=await pipe.send('Page.createIsolatedWorld',
      {frameId:frameTree.frame.id,worldName:'codex-powertools-local'},sessionId)
    async function evaluate(expression) {
      const {result,exceptionDetails}=await pipe.send('Runtime.evaluate',
        {expression,contextId:isolated.executionContextId,returnByValue:true,awaitPromise:false},sessionId)
      if (exceptionDetails) throw new Error('增强界面执行失败 '+(exceptionDetails.exception?.description||'').slice(0,130))
      return result.value
    }
    await evaluate(code)
    return {evaluate,sessionId}
  } catch (e) {
    await pipe.send('Target.detachFromTarget',{sessionId}).catch(()=>{})
    throw e
  }
}
