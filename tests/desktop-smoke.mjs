// Runs only against a newly started logged-out desktop in a disposable home.
// The messages and composer below are synthetic. No real account or work is needed.
import {mkdtempSync,writeFileSync,existsSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {homedir,tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {fixture,id} from './fixture.mjs'
import {LocalStore} from '../lib/store.mjs'
import {Pipe,attach,appPage} from '../lib/pipe.mjs'
import {source,tick} from '../lib/bridge.mjs'
import {prefs} from '../lib/actions.mjs'

const install=join(homedir(),'.local/opt/chatgpt/usr/bin/chatgpt')
const dir=mkdtempSync(join(tmpdir(),'powertools-ui-'))
const home=join(dir,'test-home')
const env={HOME:home,XDG_CONFIG_HOME:home+'/config',XDG_CACHE_HOME:home+'/cache',XDG_DATA_HOME:home+'/data',
  CODEX_HOME:home+'/.codex', LANG:'en_US.UTF-8',PATH:'/usr/bin:/bin',DISPLAY:process.env.DISPLAY,
  XAUTHORITY:process.env.XAUTHORITY || join(homedir(),'.Xauthority'),USER:process.env.USER}
fixture(env.CODEX_HOME,Date.now(),false)
const store=new LocalStore(env.CODEX_HOME)
await store.refresh()
const context={store,settings:prefs()}
const out=process.argv[2]
const pipe=new Pipe('/usr/bin/flock',['--no-fork','--shared',dir+'/lock',install,'--user-data-dir='+dir+'/blank',
  '--no-first-run','--ozone-platform=headless','--headless=new','--disable-background-networking'],{cwd:dir,env})
try {
  let target
  for (let trial=0;trial<30 && !pipe.closed;trial++) {
    await wait(350)
    const pages=(await pipe.send('Target.getTargets')).targetInfos
    target=pages.find(t=>t.type==='page' && appPage(t.url))
    if (target) break
  }
  assert.ok(target,'cannot find temporary main window')
  await wait(4800)
  const frame=await attach(pipe,target.targetId,source().replace("mode:'closed'","mode:'open'"))
  const run=frame.evaluate
  const send=(method,params)=>pipe.send(method,params,frame.sessionId)
  const shadow=`document.getElementById('codex-powertools').shadowRoot`
  // Electron subtracts no-drag rectangles even with pointer-events: none.
  // A full-window host must leave the native title bar alone in every mode.
  const assertDragRegions=async()=>{
    const regions=await run(`(()=>{
      const root=${shadow}
      return [root.host,...root.querySelectorAll('.rail,.peek,.drawer')].map(node=>getComputedStyle(node).webkitAppRegion)
    })()`)
    assert.equal(regions[0],'none','the overlay must preserve the desktop drag region')
    assert.deepEqual(regions.slice(1),['no-drag','no-drag','no-drag'],'only the indicators, popup and drawer exclude drags')
  }
  const assertHidden=async label=>{
    assert.ok(await run(`(()=>{
      const root=${shadow}
      return !root.querySelector('.rail').getClientRects().length &&
        !root.querySelector('.peek').getClientRects().length &&
        !document.documentElement.hasAttribute('data-cpt-bar')
    })()`),label)
  }
  await assertHidden('never paint a placeholder before the first poll')
  await tick(frame,context)
  await assertHidden('no badges on signed-out screen')
  await assertDragRegions()
  console.log('Attached to signed-out desktop without showing a badge')
  await send('Emulation.setDeviceMetricsOverride',{width:1240,height:820,deviceScaleFactor:1,mobile:false})
  await run(`(()=>{
    const surface=document.createElement('main')
    surface.setAttribute('data-thread-id','${id}')
    surface.style.cssText='display:flex;flex-direction:column;justify-content:space-between;position:fixed;inset:0;z-index:2147483500;background:#f7f9f9;color:#21342f;padding:48px 58px 60px;font:15px/1.75 system-ui;width:820px'
    function create(parent,name,text,css=''){
      const child=document.createElement(name)
      child.textContent=text;child.style.cssText=css;parent.append(child);return child
    }
    create(surface,'h2','桌面端适配测试  /  模拟会话','font-size:15px;font-weight:550;color:#6b807b')
    const conversation=create(surface,'div','','flex:1;padding:42px 0')
    create(conversation,'div','检查数据读取逻辑','width:max-content;margin-left:auto').dataset.messageAuthorRole='user'
    const reply=create(conversation,'div','','margin:28px 0')
    reply.className='markdown';reply.dataset.messageAuthorRole='assistant'
    create(reply,'p','已检查输入。')
    create(reply,'pre','const checkCount = 12','padding:16px;background:#16262012;border-radius:10px')
    create(conversation,'div','运行回归测试','width:max-content;margin-left:auto').dataset.messageAuthorRole='user'
    create(conversation,'p','正在运行第二轮测试…','margin-top:24px')
    const form=create(surface,'form','','background:white;border:1px solid #cddbd6;box-shadow:0 3px 14px #03060309;border-radius:18px;padding:16px;height:108px')
    const field=create(form,'div','输入新指令…','opacity:.65')
    field.contentEditable=true;field.className='ProseMirror'
    const toolbar=create(form,'div','','display:flex;justify-content:space-between;margin-top:17px;height:28px;align-items:center')
    const left=create(toolbar,'div','','display:flex;gap:12px')
    create(left,'button','＋');create(left,'button','gpt-test   ⌄')
    const right=create(toolbar,'div','','display:flex;gap:14px')
    create(right,'button','请求审查  ⌄');create(right,'button','↑')
    const cover=document.createElement('div')
    cover.style.cssText='position:fixed;inset:0;z-index:2147483400;background:#f6f7f7'
    document.documentElement.append(cover,surface)
    return true
  })()`)
  await tick(frame,context); await wait(800)
  const click=async selector=>{
    const loc=await run(`(()=>{const n=${shadow}.querySelector(${JSON.stringify(selector)}); if(!n)return null;
      n.scrollIntoView({block:'nearest'}); const r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`)
    assert.ok(loc,'missing '+selector)
    for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,x:loc[0],y:loc[1]})
    await wait(80)
    await tick(frame,context)
    await wait(100)
  }
  const shot=async name=>{
    if (!out || !existsSync(out)) return
    const res=await send('Page.captureScreenshot',{format:'png',fromSurface:true})
    writeFileSync(join(out,name+'.png'),Buffer.from(res.data,'base64'))
  }
  const has=async phrase=>assert.ok(await run(shadow+`.querySelector('.body').textContent.includes(${JSON.stringify(phrase)})`),'missing '+phrase)
  assert.equal(await run(shadow+`.querySelector('.rail').dataset.position`),'toolbar')
  const geometry=await run(`(()=>{
    const a=${shadow}.querySelector('.rail').getBoundingClientRect()
    const b=document.querySelector('main[data-thread-id] form').getBoundingClientRect()
    const c=document.querySelector('main[data-thread-id] form button').getBoundingClientRect()
    return [Math.abs(a.left+a.width/2-b.left-b.width/2),Math.abs(a.top+a.height/2-c.top-c.height/2)]
  })()`)
  assert.ok(geometry.every(n=>n<2),'centered on composer toolbar')
  assert.ok(await run(`(()=>{
    const api=globalThis.__powertools
    const rail=${shadow}.querySelector('.rail')
    const field=document.querySelector('main[data-thread-id] .ProseMirror')
    const token=api.poll().view.token
    const stable=()=>rail.offsetWidth>0 && rail.textContent.includes('10.0%') && rail.textContent.includes('333.3')
    if (!stable()) return false
    field.replaceWith(field.cloneNode(true))
    for (const active of ['${id}',null]) {
      if (!api.update({active,status:'inProgress',context:null,live:null,settings:{bar:true,theme:'system'}},token) || !stable()) return false
    }
    return true
  })()`),'retains both samples across composer replacement and missing send-time data')
  frame.key=null
  await tick(frame,context)
  const hover=async selector=>{
    const [x,y]=await run(`(()=>{const r=${shadow}.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`)
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
    await wait(240)
    await tick(frame,context)
  }
  await hover('.ctx')
  await run(shadow+`.querySelector('.ctx').focus({preventScroll:true})`)
  assert.ok(await run(shadow+`.querySelector('.peek').hidden`),'hover and focus must not open context')
  assert.equal(await run('globalThis.__powertools.poll().view.detail'),false)
  await click('.ctx')
  assert.ok(await run(shadow+`.querySelector('.peek').textContent.includes('缓存复用上下文')`))
  await assertDragRegions()
  await shot('context')
  await hover('.rate')
  assert.equal(await run('globalThis.__powertools.poll().health.peek'),'window','hover must not switch the card')
  await click('.rate')
  assert.ok(await run(shadow+`.querySelector('.peek').textContent.includes('最近速度')`))
  await shot('speed')
  await click('.rate')
  assert.ok(await run(shadow+`.querySelector('.peek').hidden`),'repeat click closes')
  await hover('.rate')
  assert.ok(await run(shadow+`.querySelector('.peek').hidden`),'hover must not open speed')
  await click('.rate')
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  assert.ok(await run(shadow+`.querySelector('.peek').hidden`),'Escape closes')
  await click('.ctx')
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:48,y:48})
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:48,y:48})
  assert.ok(await run(shadow+`.querySelector('.peek').hidden`),'outside click closes')
  await click('.rate')
  await click('.peek .more')
  await has('模型分布')
  await assertDragRegions()
  await shot('usage')
  await click('[data-tab="thread"]')
  await has('运行回归测试')
  await has('工具 2 次')
  await shot('thread')
  await click('[data-tab="sessions"]')
  await click('.find input')
  await send('Input.insertText',{text:'pytest'})
  await tick(frame,context)
  await has('pytest')
  await shot('sessions')
  await click('.body .item')
  await has('从这里分支')
  await click('.turn button')
  await has('确认创建')
  await click('[data-tab="style"]')
  await has('紧凑排版')
  await shot('style')
  // Inspect the requested preference without persisting settings to the real user profile.
  context.settings=prefs({theme:'night',compact:true})
  await tick(frame,context)
  assert.ok(await run(`document.documentElement.hasAttribute('data-cpt-compact') && document.documentElement.dataset.cptTheme==='night'`))
  await wait(250)
  await shot('night')
  await send('Input.dispatchKeyEvent',{type:'keyDown',modifiers:9,key:'P',code:'KeyP',windowsVirtualKeyCode:80})
  await tick(frame,context)
  assert.ok(await run(shadow+`.querySelector('.drawer').hidden`))
  await click('.ctx')
  await shot('context-night')
  await click('.rate')
  await shot('speed-night')
  // A shared composer can switch modes in place. Even a selected Codex
  // thread, an open tooltip and a late response must not leak into chat.
  const form=`document.querySelector('main[data-thread-id] form')`
  const toolbar=`${form}.querySelector('.ProseMirror').nextElementSibling`
  await run(`${toolbar}.style.display='none'`)
  await tick(frame,context)
  assert.equal(await run(shadow+`.querySelector('.rail').dataset.position`),'above')
  assert.ok(await run(`document.documentElement.hasAttribute('data-cpt-bar')`))
  await click('.ctx')
  const old=await run('globalThis.__powertools.poll().view.token')
  assert.ok(await run(shadow+`.querySelector('.peek').getClientRects().length>0`))
  await run(`${form}.setAttribute('data-chatgpt-composer','')`)
  await wait(120)
  await assertHidden('hide metrics and dismiss the popup before next poll')
  assert.equal(await run(`globalThis.__powertools.update({active:'${id}',settings:{bar:true}},${old})`),false)
  await tick(frame,context)
  await assertHidden('ChatGPT with previous Codex thread ID still present')
  await run(`${form}.removeAttribute('data-chatgpt-composer');${form}.dataset.composerPlacement='home'`)
  await tick(frame,context)
  await assertHidden('home screen')
  await run(`${form}.dataset.composerPlacement='new'`)
  await tick(frame,context)
  await assertHidden('new conversation')
  await run(`${form}.dataset.composerPlacement='main';location.hash='#/c/${id}'`)
  await tick(frame,context)
  await assertHidden('ChatGPT URL without composer marker')
  await run(`location.hash='';${form}.closest('main').dataset.threadId='0198f904-6060-7111-b111-aaaaaaaaaaaa'`)
  await tick(frame,context)
  await assertHidden('missing local session')
  await run(`${form}.setAttribute('data-codex-composer-root','');${toolbar}.style.display='flex'`)
  await tick(frame,context)
  assert.ok(await run(shadow+`.querySelector('.rail').offsetWidth>0`),'Codex composer can be used before the first local sample')
  assert.ok(await run(shadow+`.querySelector('.ctx').textContent.includes('待统计')`))
  assert.ok(await run(shadow+`.querySelector('.rate').textContent.includes('待测速')`))
  await run(`${form}.setAttribute('data-chatgpt-composer','')`)
  await tick(frame,context)
  await assertHidden('ordinary chat takes precedence over stale Codex marker')
  await run(`${form}.removeAttribute('data-chatgpt-composer');${form}.closest('main').dataset.threadId='${id}'`)
  await tick(frame,context)
  assert.ok(await run(shadow+`.querySelector('.rail').offsetWidth>0`))
  assert.ok(await run(shadow+`.querySelector('.peek').hidden`))
  console.log('Passed pending sends, ChatGPT, stale replies, home, new, first readings and return to Codex')
  console.log('Passed click-only cards, outside click, Escape, toolbar, usage, task progress, command search, fork confirmation, theme and hotkey')
} finally {
  const done=new Promise(resolve=>pipe.process.once('exit',resolve))
  if (!pipe.closed) await pipe.send('Browser.close').catch(()=>{})
  if (pipe.process.exitCode===null && !pipe.process.signalCode) {
    pipe.process.kill()
    await Promise.race([done,wait(1500)])
  }
  if (pipe.process.exitCode!==null || pipe.process.signalCode) rmSync(dir,{recursive:true,force:true,maxRetries:3})
  else console.error('Check temporary profile '+dir)
}
