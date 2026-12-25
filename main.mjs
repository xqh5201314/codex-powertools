import {existsSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {LocalStore} from './lib/store.mjs'
import {preferences,request} from './lib/actions.mjs'
import {Pipe} from './lib/pipe.mjs'
import {enhance} from './lib/bridge.mjs'

const app=process.env.CPT_APP
const cli=process.env.CPT_CLI
const store=new LocalStore()
const argv=process.argv.slice(2)
const links=argv.filter(value=>value.startsWith('codex://'))

function warn(message) {
  console.error(message)
  if (argv.includes('--desktop') && existsSync('/usr/bin/zenity')) {
    spawn('/usr/bin/zenity',['--info','--title=Codex Powertools','--text='+message],{stdio:'ignore'})
  }
}
if (argv.includes('--check')) {
  await store.refresh()
  const list=[...store.entries.values()]
  const info = store.view({open:true,tab:'usage',days:0})
  console.log(JSON.stringify({desktop:existsSync(app),cli:existsSync(cli),
    sessions:list.length,withMessages:list.filter(t=>t.turns.some(u=>u.messages.length)).length,
    compressed:list.filter(t=>t.file?.endsWith('.zst')).length,withContext:list.filter(t=>t.context).length,
    quotaWindows:info.limits.map(w=>({minutes:w.mins,expired:w.expired})),
    withUsage:info.stats.requests>0,skippedRows:list.reduce((n,t)=>n+t.skipped,0),
    errors:info.state.errors},null,2))
  if (store.state.errors || !existsSync(app) || !existsSync(cli)) process.exitCode=1
} else if (argv.some(v=>!['--debug','--desktop'].includes(v) && !links.includes(v))) {
  console.log('用法  ./run [--check | --test | --debug | --desktop]')
} else if (!existsSync(app) || !existsSync(cli)) {
  warn('找不到桌面端或 Codex CLI，请核对 CPT_APP 和 CPT_CLI。')
  process.exitCode=1
} else {
  const context={store,app,debug:argv.includes('--debug'),settings:await preferences(),rpc:(method,params)=>request(cli,method,params)}
  const pipe=new Pipe(app,links,{cwd:process.env.HOME})
  let warned=false
  const timer=setTimeout(()=>{
    warned=true
    warn('暂未连接到 Codex 主窗口。请确认已完全退出原有桌面端，再使用增强入口启动。')
  },20000)
  const ready=await enhance(pipe,context,()=>{
    clearTimeout(timer)
    console.log('Codex Powertools 已连接。可用 Alt+Shift+P 切换面板。')
  },argv.includes('--debug'))
  clearTimeout(timer)
  if (!ready && !warned) {
    warn('未连接到新窗口。若已有桌面端在运行，请正常退出后再使用增强入口启动。')
    process.exitCode=1
  }
}
