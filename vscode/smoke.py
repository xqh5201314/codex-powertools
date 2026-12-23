#!/usr/bin/env python3
"""Test the current extension with isolated VS Code data, a disposable Codex home and a simulated turn."""
from pathlib import Path
import json
import os
import shutil
import signal
import sqlite3
import subprocess
import tempfile
from install import active, maintain, HOST, MODULE, BASE, BACKEND, DATA, MARK, extension_info, locate_bundle

THREAD='0198f904-6060-7111-b111-dddddddddddd'
TURN='0198f904-6070-7111-b111-dddddddddddd'
NODE=Path.home()/'.local/opt/chatgpt/usr/lib/chatgpt/resources/node'
TEST_UI="""
    // The HTML, code and messages used for these assertions are synthetic.
    const preview=document.createElement('main')
    preview.style.cssText='display:block;position:fixed;inset:auto 0 8px 0;width:min(159px,100%);margin:auto;z-index:2000;background:#141414;'
    const portal=document.createElement('div')
    portal.style.display='none'
    portal.setAttribute('data-above-composer-conversation-id','THREAD_ID')
    const form=document.createElement('form')
    form.setAttribute('data-thread-find-composer','true')
    form.style.cssText='margin:0 4px;padding:6px;display:flex;flex-direction:column;height:94px'
    const field=document.createElement('div')
    field.contentEditable=true
    field.className='ProseMirror'
    field.style.cssText='display:block;height:40px'
    const tools=document.createElement('div')
    tools.style.cssText='display:flex;align-items:center;justify-content:space-between;width:100%;height:32px;margin-top:4px'
    for (const x of ['+ Test','↑']) {
      const b=document.createElement('button')
      b.style.cssText='height:25px'
      b.textContent=x
      tools.append(b)
    }
    form.append(field,tools);preview.append(portal,form);document.documentElement.append(preview)
    let checks={}, narrowOK=false
    const smoke=setInterval(async ()=>{
      const root=document.getElementById('codex-powertools')?.shadowRoot
      if (!root) return
      checks={width:innerWidth,height:innerHeight,field:field.getBoundingClientRect().width,top:form.getBoundingClientRect().top,
          editor:field.hasAttribute('data-cpt-editor'),position:root.querySelector('.rail')?.dataset.position,
          occupancy:root.querySelector('.ctx')?.textContent, rate:root.querySelector('.rate')?.textContent}
      if (!checks.occupancy?.includes('10.0%')) return
      const rail=root.querySelector('.rail').getBoundingClientRect()
      if (!narrowOK) {
        if (checks.position!=='above' || rail.bottom>form.getBoundingClientRect().top) return
        narrowOK=true
        preview.style.width='min(400px,100%)'
        return
      }
      const left=root.querySelector('.ctx')
      const right=root.querySelector('.rate')
      left.dispatchEvent(new MouseEvent('pointerenter'))
      const context=root.querySelector('.peek').textContent.includes('缓存复用上下文')
      right.dispatchEvent(new MouseEvent('pointerenter'))
      const rate=root.querySelector('.peek').textContent.includes('最近速度') && !!root.querySelector('.curves')
      const position=root.querySelector('.rail').dataset.position
      const measured=right.textContent.includes('333.3')
      checks.context=context; checks.chart=rate; checks.measured=measured
      const centered=Math.abs(rail.left+rail.width/2-innerWidth/2)<2
      const clear=rail.left>tools.firstElementChild.getBoundingClientRect().right && rail.right<tools.lastElementChild.getBoundingClientRect().left
      if (context && rate && measured && position==='toolbar' && centered && clear) {
        clearInterval(smoke)
        // Simulate live updates while the user reads the middle and bottom
        // of a long panel. Keep the real Codex message path for the diff test.
        clearTimeout(timer)
        closed=true
        pending=0
        const wait=ms=>new Promise(r=>setTimeout(r,ms))
        const deliver=payload=>surface.update({settings:{theme:'system',bar:true,bubbles:true},
          state:{scanning:false},count:25,active:'THREAD_ID',...payload},surface.poll().view.token)
        const pop=root.querySelector('.peek')
        const constraint=new CSSStyleSheet()
        constraint.replaceSync('.peek{max-height:140px!important}')
        root.adoptedStyleSheets=[...root.adoptedStyleSheets,constraint]
        const live={model:'smoke',requests:15,turns:4,speed:22,total:2000,series:[{time:1000,speed:20,cache:.8,output:50}]}
        deliver({live})
        pop.scrollTop=68
        const chart=pop.querySelector('.spark')
        const py=pop.scrollTop
        await wait(40)
        deliver({live:{...live,speed:45}})
        await wait(290)
        checks.popupStable=py>0 && py===pop.scrollTop && chart && chart===pop.querySelector('.spark') && pop.textContent.includes('45.0')
        checks.popup=[py,pop.scrollTop,chart===pop.querySelector('.spark'),pop.textContent.includes('45.0')]
        window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP',altKey:true,shiftKey:true}))
        const body=root.querySelector('.body')
        const models=Array.from({length:50},(_,i)=>({name:'Test '+i,total:100,requests:1,input:100,cached:50}))
        const stats={models,series:[{time:10000,total:5000}],total:5000,requests:50,input:5000,cached:2500,output:0}
        const apply=n=>deliver({stats:{...stats,requests:n},recent:[]})
        apply(51)
        await wait(280)
        body.scrollTop=400
        const row=body.querySelectorAll('.model')[9]
        const y=body.scrollTop
        let min=y,observing=true
        function track(){min=Math.min(min,body.scrollTop);if(observing) requestAnimationFrame(track)}
        track()
        for(let j=0;j<6;j++){apply(52+j);await wait(70)}
        await wait(250)
        observing=false
        checks.middle=y>0 && min===y && body.scrollTop===y && row===body.querySelectorAll('.model')[9] && body.textContent.includes('57')
        body.scrollTop=body.scrollHeight
        models.push({name:'More',total:99,requests:1,input:99,cached:10})
        await wait(40)
        apply(58)
        await wait(300)
        checks.bottom=body.scrollTop>400 && body.scrollHeight-body.clientHeight-body.scrollTop<2 && body.textContent.includes('More')
        window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
        const old=surface.poll().view.token
        form.setAttribute('data-composer-placement','home')
        await wait(100)
        const stale=surface.update({active:'THREAD_ID',live,settings:{bar:true,theme:'system'}},old)
        const landing=surface.poll()
        checks.home=!stale && landing.health.home && !landing.view.id && !landing.view.candidates.length &&
          root.querySelector('.rail').hidden && pop.hidden && !root.querySelector('.ctx').textContent
        form.setAttribute('data-composer-placement','thread')
        portal.setAttribute('data-above-composer-conversation-id','TURN_ID')
        await wait(100)
        const changed=surface.poll()
        checks.switched=changed.view.id==='TURN_ID' && root.querySelector('.rail').hidden &&
          !surface.update({active:'THREAD_ID',live,settings:{bar:true,theme:'system'}},old)
        if (!checks.popupStable || !checks.middle || !checks.bottom || !checks.home || !checks.switched) {
          send({seq:9999999,bridge,scene:{checks,view:{id:'THREAD_ID',open:false}}})
          return
        }
        send({seq:9999999,bridge,scene:{checks,view:{id:'THREAD_ID',token:0,tab:'thread',open:true},
          command:{type:'changes',id:'THREAD_ID',turnId:'TURN_ID'}}})
      }
    },450)
""".replace('THREAD_ID',THREAD).replace('TURN_ID',TURN)
TEST_RUNNER="""
const vscode=require('vscode')
const fs=require('node:fs')
const pause=ms=>new Promise(r=>setTimeout(r,ms))
exports.run=async function(){
  function note(s){fs.appendFileSync(process.env.CPT_RESULT,s+'\\n')}
  note('VS Code Extension Host started')
  const ext=vscode.extensions.getExtension('openai.chatgpt')
  if(!ext) throw Error('Codex not registered')
  await ext.activate()
  note('Official Codex activated')
  await vscode.commands.executeCommand('chatgpt.openSidebar')
  note('Opened Codex sidebar')
  await pause(1050)
  const cmds=await vscode.commands.getCommands(true)
  if(cmds.includes('workbench.action.toggleMaximizedAuxiliaryBar'))
    await vscode.commands.executeCommand('workbench.action.toggleMaximizedAuxiliaryBar')
  else if (cmds.includes('workbench.action.increaseViewWidth'))
    for (let i=0;i<6;i++) await vscode.commands.executeCommand('workbench.action.increaseViewWidth')
  for (let i=0;i<48;i++) {
    await pause(400)
    const doc=vscode.window.activeTextEditor?.document
    if (doc?.languageId==='diff' && doc.getText().includes('CPT_SAMPLE_ADDED')) {
      note('PASS toolbar, narrow composer, context, chart, stable popup + middle + bottom scrolling, home, stale reply, switch, turn lookup and diff editor')
      return
    }
  }
  throw Error('Timed out waiting for the simulated Codex patch')
}
"""
def smoke(temp):
    source=active()
    folder=temp/'dev'
    home=temp/'home'
    home.mkdir()
    (home/'.empty-codex').mkdir()
    root=home/'.codex'
    shutil.copytree(source,folder,ignore=shutil.ignore_patterns('bin','codex-powertools','codex-powertools-local.js'))
    if MARK.encode() in (folder/HOST).read_bytes():
        backup=DATA/'backups'/('openai.chatgpt-'+extension_info(source))
        for item in [HOST,locate_bundle(source)]:
            shutil.copy2(backup/item,folder/item)
    (folder/'bin').symlink_to(source/'bin',target_is_directory=True)
    print(maintain(folder,temp/'backup','install'),flush=True)
    subprocess.run([NODE,'--input-type=module','-e',
                    "import {fixture} from './tests/fixture.mjs';fixture(process.argv[1])",root],check=True,cwd=BASE)
    with sqlite3.connect(root/'thread_history_1.sqlite') as db:
        db.execute('CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,item_type TEXT,item_json TEXT)')
        db.execute('INSERT INTO thread_items VALUES(?,?,?,?,?)',(THREAD,TURN,0,'fileChange',json.dumps(
            dict(status='completed',changes=[dict(path='simulated.txt',kind={'type':'update'},diff='@@ -1 +1 @@\n-OLD\n+CPT_SAMPLE_ADDED')]))))
    client=folder/MODULE
    client.write_text(client.read_text().replace("send({seq,bridge,scene:{view,command}})", "send({seq,bridge,scene:{view,command,checks}})").replace("mode:'closed'","mode:'open'").replace(
        '  const surface=globalThis.__powertools','  const surface=globalThis.__powertools\n'+TEST_UI))
    host=folder/BACKEND/'vscode/host.cjs'
    host.write_text(host.read_text().replace('workerData:{cli}', 'workerData:{cli,root:process.env.CPT_TEST_ROOT}').replace("  if (!vscode.workspace.isTrusted", """  if(m.seq<=6 || m.seq===9999999) require('node:fs').appendFileSync(process.env.CPT_RESULT,'client '+m.seq+' '+JSON.stringify(m.scene?.checks)+' '+'\\\\n')
  if (!vscode.workspace.isTrusted""").replace("  const {key,seq,data,action,token,failed,bridge}=packet", """  const {key,seq,data,action,token,failed,bridge}=packet
  if (seq<=6 || data?.live || failed) require('node:fs').appendFileSync(process.env.CPT_RESULT,'worker '+seq+' count='+data?.count+' usage='+!!data?.live+' failed='+!!failed+'\\\\n')""").replace(
        "worker.on('error',()=>{","worker.on('error',e=>{require('node:fs').appendFileSync(process.env.CPT_RESULT,'worker error '+e.message+'\\\\n');"))
    runner=folder/'test-runner.cjs'
    runner.write_text(TEST_RUNNER)
    result=temp/'test.log'
    profile=temp/'profile'
    (profile/'User').mkdir(parents=True)
    (profile/'User/settings.json').write_text(json.dumps({'telemetry.telemetryLevel':'off','workbench.startupEditor':'none',
       'extensions.autoCheckUpdates':False,'extensions.autoUpdate':False,'update.mode':'none','window.restoreWindows':'none'}))
    env={'HOME':str(home),'CODEX_HOME':str(home/'.empty-codex'),'CPT_TEST_ROOT':str(root),'LANG':'en_US.UTF-8','XDG_CONFIG_HOME':str(home/'.config'),
         'XDG_DATA_HOME':str(home/'.local/share'),'XDG_CACHE_HOME':str(home/'.cache'),'PATH':'/usr/bin:/bin',
         'CPT_RESULT':str(result),'DISPLAY':os.environ.get('DISPLAY',''),'XAUTHORITY':os.environ.get('XAUTHORITY',str(Path.home()/'.Xauthority'))}
    cmd=['/usr/share/code/code','--user-data-dir='+str(profile),'--extensions-dir='+str(temp/'exts'),
         '--extensionDevelopmentPath='+str(folder),'--extensionTestsPath='+str(runner),
         '--skip-welcome','--skip-release-notes','--disable-telemetry','--ozone-platform=headless',
         '--ozone-override-screen-size=1400,960','--window-size=1350,920',
         '--disable-gpu','--use-inmemory-secretstorage','--new-window']
    with (temp/'code.log').open('wb') as log:
        p=subprocess.Popen(cmd,env=env,cwd=temp,stdout=log,stderr=log,start_new_session=True)
        try:
            p.wait(60)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid,signal.SIGTERM)
            p.wait(10)
    report=result.read_text() if result.exists() else ''
    print(report[:1800],flush=True)
    if 'PASS toolbar' not in report:
        print((temp/'code.log').read_text(errors='replace')[-1750:])
        for log in (profile/'logs').rglob('*.log'):
            lines=[s[:370] for s in log.read_text(errors='replace').splitlines() if ('powertools' in s.lower() or 'Error:' in s) and 'https' not in s]
            if lines: print(log.name,lines[-4:])
        raise SystemExit(1)

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='codex-vsc-smoke-') as work:
        smoke(Path(work))
