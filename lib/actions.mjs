import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {promises as fs} from 'node:fs'
import {windows, UUID} from './metrics.mjs'
import {exportThread} from './store.mjs'

export const defaults = {theme:'system',compact:false,bubbles:true,bar:true}
export function prefs(obj) {
  const result={...defaults}
  if (['system','spruce','paper','night'].includes(obj?.theme)) result.theme=obj.theme
  for (const k of ['compact','bubbles','bar']) if (typeof obj?.[k] === 'boolean') result[k]=obj[k]
  return result
}
const configDir=join(process.env.XDG_CONFIG_HOME||join(homedir(),'.config'),'codex-powertools')
const configFile=join(configDir,'preferences.json')
export async function preferences(value) {
  if (!value) {
    try {return prefs(JSON.parse(await fs.readFile(configFile,'utf8')))} catch {return prefs()}
  }
  const settings=prefs(value)
  await fs.mkdir(configDir,{recursive:true,mode:0o700})
  const temp=configFile+'.'+process.pid+'.tmp'
  await fs.writeFile(temp,JSON.stringify(settings)+'\n',{mode:0o600,flag:'wx'})
  await fs.rename(temp,configFile)
  return settings
}

// Private stdio to the installed CLI. Never resume a thread or start a model turn.
export function request(cli, method, params, env=process.env) {
  if (!['account/rateLimits/read','account/usage/read','thread/fork'].includes(method)) throw new Error('不支持的操作')
  return new Promise((resolve,reject)=>{
    const child=spawn(cli,['app-server','--stdio'],{env,cwd:env.HOME||homedir(),stdio:['pipe','pipe','ignore']})
    let settled=false
    const lines=createInterface({input:child.stdout})
    const deadline=setTimeout(()=>finish(new Error('Codex 接口超时，请核对会话列表后再试')),45000)
    function finish(error,result) {
      if (settled) return
      settled=true
      clearTimeout(deadline)
      lines.close()
      child.stdin.end()
      const done=()=>error ? reject(error) : resolve(result)
      if (!child.pid || child.exitCode!==null || child.signalCode) {done();return}
      // Let the CLI flush the new rollout before rescanning or releasing a temporary profile.
      const end=setTimeout(()=>{if (child.exitCode===null) child.kill()},3000)
      child.once('exit',()=>{clearTimeout(end);done()})
      end.unref()
    }
    function send(msg) {child.stdin.write(JSON.stringify(msg)+'\n')}
    child.on('error',()=>finish(new Error('无法运行桌面端附带的 Codex CLI')))
    child.stdin.on('error',()=>finish(new Error('Codex 接口连接失败')))
    child.once('exit',()=>finish(new Error('Codex 接口意外退出')))
    lines.on('line',line=>{
      let r
      try {r=JSON.parse(line)} catch {return}
      if (r.method) {
        if (r.id!=null) send({id:r.id,error:{code:-32601,message:'Unsupported request'}})
        return
      }
      if (r.error) {
        const reason = method==='thread/fork' ? '无法创建分支，请确认该轮已完成且历史记录仍可用' : '刷新失败，请检查桌面端登录状态和网络'
        finish(new Error(reason+' ('+(Number(r.error.code)||0)+')'))
      } else if (r.id===1) {
        send({method:'initialized'})
        send({id:2,method,params})
      } else if (r.id===2) finish(null,r.result)
    })
    send({id:1,method:'initialize',params:{clientInfo:{name:'codex_powertools',version:'1.0.0',title:'Codex Powertools'}}})
  })
}
export async function forkThread(t,turnId,rpc) {
  if (!UUID.test(t.id) || typeof turnId!=='string' || !UUID.test(turnId) ||
      !t.turns.some(turn=>turn.id===turnId && turn.status==='completed')) throw new Error('只能从已完成的一轮创建分支')
  const result=await rpc('thread/fork',{threadId:t.id,lastTurnId:turnId,excludeTurns:true})
  const id=result?.thread?.id
  if (!UUID.test(id) || id===t.id) throw new Error('未收到新分支编号，请查看最近会话')
  return id
}

export async function act(context,command) {
  const {app,store,rpc}=context
  if (command.type==='settings') {
    context.settings=await preferences(command.value)
    return {message:'外观已保存'}
  }
  if (command.type==='refresh') {
    const r=await rpc('account/rateLimits/read',{})
    const readings=windows(r?.rateLimitsByLimitId?.codex || r?.rateLimits,Date.now())
    if (!readings.length) throw new Error('当前账号未返回 Codex 额度窗口')
    store.manualLimits=readings
    return {message:'已刷新账号额度'}
  }
  const t=store.get(command.id)
  if (command.type==='cost') {
    const res=await rpc('account/usage/read',{threadId:t.id})
    const u=res?.threadUsage
    const usd=u?.estimatedUsageUsdMicros ?? u?.nativeUsageUsdMicros
    const cost=u?.threadId===t.id && typeof usd==='number' && usd>=0 ? usd/1e6 : null
    store.costs.set(t.id,cost)
    return {message:cost===null?'当前账号没有返回会话费用估算':'已读取会话费用估算'}
  }
  if (command.type==='export') {
    const path=await exportThread(t)
    return {message:'已导出 '+path}
  }
  if (command.type==='open') {
    const launch=spawn(app,['codex://threads/'+t.id],{stdio:'ignore',detached:true})
    await new Promise((resolve,reject)=>{
      launch.once('spawn',resolve)
      launch.once('error',()=>reject(new Error('无法打开会话')))
    })
    launch.unref()
    return {message:'已请求在桌面端打开会话'}
  }
  if (command.type==='fork') {
    const id=await forkThread(t,command.turnId,rpc)
    await store.refresh(id)
    return {message:'分支已创建，可在最近会话中继续',forkId:id}
  }
  throw new Error('不支持的操作')
}
