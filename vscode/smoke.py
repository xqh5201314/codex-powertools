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
    preview.setAttribute('data-codex-composer-root','')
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
    let checks={}, narrowOK=false,narrowInline=false,narrowGeometry
    const shown=n=>n.getClientRects().length>0 && getComputedStyle(n).visibility==='visible' && getComputedStyle(n).opacity!=='0'
    const shot=()=>new Promise(resolve=>requestAnimationFrame(resolve))
    const smoke=setInterval(async ()=>{
      const root=document.getElementById('codex-powertools')?.shadowRoot
      if (!root) return
      checks={width:innerWidth,height:innerHeight,field:field.getBoundingClientRect().width,top:form.getBoundingClientRect().top,
          editor:field.hasAttribute('data-cpt-editor'),position:root.querySelector('.rail')?.dataset.position,
          occupancy:root.querySelector('.ctx')?.textContent, rate:root.querySelector('.rate')?.textContent}
      if (!checks.occupancy?.includes('10.0%')) return
      const indicator=root.querySelector('.rail')
      // Allow the webview to paint after applying late-loading native CSS.
      if (!narrowOK) {await shot();await shot()}
      const rail=indicator.getBoundingClientRect()
      if (!narrowOK) {
        narrowGeometry=[innerWidth,tools.firstElementChild.getBoundingClientRect().right,rail.left,rail.right,
            tools.lastElementChild.getBoundingClientRect().left,indicator.className,checks.position]
        narrowInline=!shown(indicator) || (indicator.dataset.position==='toolbar' &&
          rail.left>tools.firstElementChild.getBoundingClientRect().right && rail.right<tools.lastElementChild.getBoundingClientRect().left)
        narrowOK=true
        preview.style.width='min(400px,100%)'
        return
      }
      if (!shown(indicator)) return
      const left=root.querySelector('.ctx')
      const right=root.querySelector('.rate')
      const position=root.querySelector('.rail').dataset.position
      const measured=right.textContent.includes('333.3')
      const centered=Math.abs(rail.left+rail.width/2-innerWidth/2)<2
      const clear=rail.left>tools.firstElementChild.getBoundingClientRect().right && rail.right<tools.lastElementChild.getBoundingClientRect().left
      if (measured && position==='toolbar' && centered && clear) {
        clearInterval(smoke)
        const pop=root.querySelector('.peek')
        // Call the button handler in this isolated fixture. The desktop
        // integration test drives physical mouse events through Chromium.
        const press=node=>node.onclick({isTrusted:true,stopPropagation(){}})
        left.dispatchEvent(new MouseEvent('pointerenter'))
        right.focus({preventScroll:true})
        const quiet=pop.hidden && !surface.poll().view.detail
        press(left)
        right.dispatchEvent(new MouseEvent('pointerenter'))
        checks.context=shown(pop) && pop.textContent.includes('缓存复用上下文')
        press(right)
        checks.chart=shown(pop) && pop.textContent.includes('最近速度') && !!root.querySelector('.curves')
        press(right)
        checks.clickOnly=quiet && pop.hidden && !surface.poll().view.detail
        press(right)
        checks.measured=measured
        // Simulate live updates while the user reads the middle and bottom
        // of a long panel. Keep the real Codex message path for the diff test.
        clearTimeout(timer)
        closed=true
        pending=0
        const wait=ms=>new Promise(r=>setTimeout(r,ms))
        const deliver=payload=>surface.update({settings:{theme:'system',bar:true,bubbles:true},
          state:{scanning:false},count:25,active:'THREAD_ID',...payload},surface.poll().view.token)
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
        // Drag both ways across compact/full breakpoints. No extra poll
        // between resize frames, and the open card must stay anchored.
        let dropped=0
        const widths=[400,360,318,275,238,213,191,174,191,213,238,275,318,360,400]
        for (const width of widths) {
          preview.style.width=width+'px'
          window.dispatchEvent(new Event('resize'))
          if (!shown(indicator)) dropped++
          await shot()
          const bounds=indicator.getBoundingClientRect()
          if (!shown(indicator) || indicator.dataset.position!=='toolbar' || !shown(pop) ||
              pop.scrollTop!==py || bounds.left<=tools.firstElementChild.getBoundingClientRect().right ||
              bounds.right>=tools.lastElementChild.getBoundingClientRect().left ||
              Math.abs(bounds.top+bounds.height/2-tools.getBoundingClientRect().top-tools.offsetHeight/2)>2) dropped++
        }
        checks.resizeDrops=dropped
        checks.resized=dropped===0 && Math.abs(indicator.getBoundingClientRect().left+
          indicator.getBoundingClientRect().width/2-innerWidth/2)<2 && shown(right.querySelector('.unit'))
        // The send action can replace the rightmost control and leave both
        // readings temporarily absent, even with the same route and editor.
        const contextSample={tokens:473,capacity:1000,input:470,cached:440}
        const statsFor=id=>deliver({active:id,context:contextSample,live:{...live,speed:12.6}})
        statsFor('THREAD_ID')
        await shot()
        preview.dataset.modelPickerPending='true'
        tools.lastElementChild.replaceWith(tools.lastElementChild.cloneNode(true))
        checks.sendStable=true
        for (const update of [{live:{...live,speed:null},context:null},{active:null},{live:null}]) {
          deliver({...update,status:'inProgress'})
          await shot();await shot()
          if (!shown(indicator) || !left.textContent.includes('47.3%') || !right.textContent.includes('12.6') ||
              !shown(left.querySelector('.reading')) || !shown(right.querySelector('.reading'))) checks.sendStable=false
        }
        preview.dataset.modelPickerPending='false'
        deliver({context:{...contextSample,tokens:481},live:null})
        checks.independent=left.textContent.includes('48.1%') && right.textContent.includes('12.6')
        deliver({live:{...live,speed:17.2}})
        checks.independent=checks.independent && left.textContent.includes('48.1%') && right.textContent.includes('17.2')
        deliver({contextReset:true,live:null})
        checks.reset=left.textContent.includes('待统计') && right.textContent.includes('17.2')
        statsFor('THREAD_ID')
        await shot()
        // Opening a picture makes the transcript inaccessible. Returning via
        // Escape need not produce a click, a new measurement or a worker reply.
        const stillHere=()=>shown(indicator) && indicator.dataset.position==='toolbar' &&
          left.textContent.includes('47.3%') && right.textContent.includes('12.6') &&
          Math.abs(indicator.getBoundingClientRect().bottom-tools.getBoundingClientRect().bottom)<6
        const picture=document.createElement('div')
        picture.setAttribute('role','dialog')
        picture.setAttribute('aria-modal','true')
        picture.style.cssText='position:fixed;inset:0;z-index:3000;background:#222'
        picture.innerHTML='<div data-image-viewer-canvas><img alt="test"></div><div data-image-preview-composer><textarea role="textbox"></textarea></div>'
        const prior=surface.poll().view
        checks.imageDrops=0
        checks.imageFrames=[]
        checks.imageCovered=true
        for(const attr of ['aria-hidden','inert','unmount']) {
          document.body.append(picture)
          if(attr==='unmount') preview.remove()
          else preview.setAttribute(attr,'true')
          if(attr==='inert') preview.style.display='none'
          await wait(120)
          const covered=surface.poll()
          statsFor('THREAD_ID')
          if (shown(indicator) || !pop.hidden || covered.view.id!==prior.id || covered.view.token!==prior.token ||
              covered.health.home || !left.textContent.includes('47.3%')) checks.imageCovered=false
          picture.remove()
          if(attr==='unmount') document.documentElement.append(preview)
          preview.style.display='block'
          preview.removeAttribute(attr)
          await Promise.resolve()
          let frames=0
          for(let i=0;i<5;i++){
            await shot()
            if(stillHere()) frames++
            else checks.imageDrops++
          }
          checks.imageFrames.push(frames)
          statsFor('THREAD_ID')
          await wait(180)
        }
        checks.imageReturn=checks.imageDrops===0
        // An image editor tab can also hide and reveal the entire webview.
        Object.defineProperty(document,'hidden',{configurable:true,value:true})
        document.dispatchEvent(new Event('visibilitychange'))
        delete document.hidden
        document.dispatchEvent(new Event('visibilitychange'))
        await shot()
        checks.tabReturn=stillHere() && surface.poll().view.token===prior.token
        await wait(180)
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
        const gap=()=>body.scrollHeight-body.clientHeight-body.scrollTop
        checks.endGap=[gap()]
        models.push({name:'More',total:99,requests:1,input:99,cached:10})
        await wait(40)
        apply(58)
        // Painting waits for scrolling to settle. Measure the first frame
        // with the new row rather than guessing when the timer will run.
        const deadline=performance.now()+1200
        while(!body.textContent.includes('More') && performance.now()<deadline) await shot()
        checks.endGap.push(gap())
        checks.bottom=body.scrollTop>400 && checks.endGap.every(n=>Math.abs(n)<2) && body.textContent.includes('More')
        window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
        await wait(210)
        const beforeSwitch=surface.poll().view.token
        document.body.append(picture)
        preview.inert=true
        await wait(100)
        const other='0198f904-6080-7111-b111-aaaaaaaaaaaa'
        portal.dataset.aboveComposerConversationId=other
        picture.remove()
        preview.inert=false
        await Promise.resolve()
        await shot()
        checks.imageSwitch=!left.textContent.includes('47.3%') && !right.textContent.includes('12.6') &&
          surface.poll().view.id===other && !surface.update({active:'THREAD_ID',live,settings:{bar:true,theme:'system'}},beforeSwitch)
        const old=surface.poll().view.token
        form.setAttribute('data-composer-placement','home')
        await wait(100)
        const stale=surface.update({active:'THREAD_ID',live,settings:{bar:true,theme:'system'}},old)
        const landing=surface.poll()
        checks.home=!stale && landing.health.home && !landing.view.id && !landing.view.candidates.length &&
          root.querySelector('.rail').hidden && pop.hidden && !root.querySelector('.ctx').textContent
        form.setAttribute('data-composer-placement','thread')
        portal.setAttribute('data-above-composer-conversation-id','TURN_ID')
        await wait(250)
        const changed=surface.poll()
        checks.switched=changed.view.id==='TURN_ID' && shown(indicator) &&
          left.textContent.includes('待统计') && right.textContent.includes('待测速') &&
          !surface.update({active:'THREAD_ID',live,settings:{bar:true,theme:'system'}},old)
        // A size observer cannot see the translation of a constant-sized form.
        checks.narrowInline=narrowInline
        checks.narrow=narrowGeometry
        const settledY=tools.getBoundingClientRect().top+tools.offsetHeight/2
        const samples=[]
        const measure=()=>{
          if (shown(indicator)) {
            const r=indicator.getBoundingClientRect()
            samples.push(Math.round(r.top+r.height/2))
          }
        }
        for (const id of ['TURN_ID','THREAD_ID']) {
          portal.setAttribute('data-above-composer-conversation-id',id)
          const distance=settledY-68
          preview.style.transform='translateY(-'+distance+'px)'
          statsFor(id)
          for (let n=0;n<14;n++) {
            preview.style.transform='translateY(-'+(distance*(1-n/14))+'px)'
            if (id==='THREAD_ID') surface.poll()
            await shot()
            measure()
          }
          preview.style.transform=''
          // Model picker is still loading, and the toolbar is incomplete.
          tools.lastElementChild.style.display='none'
          surface.poll()
          await wait(170)
          measure()
          tools.lastElementChild.style.display=''
          tools.firstElementChild.setAttribute('data-composer-leading-controls','true')
          tools.lastElementChild.setAttribute('data-composer-trailing-controls','true')
          const model=document.createElement('button')
          model.style.cssText='height:25px;width:110px;margin-left:auto'
          model.setAttribute('data-composer-model-picker','')
          model.textContent='GPT · Test'
          tools.insertBefore(model,tools.lastElementChild)
          field.style.transform='translateY(30px)'
          surface.poll()
          await wait(400)
          measure()
          const r=indicator.getBoundingClientRect()
          checks.inline=shown(indicator) && indicator.dataset.position==='toolbar' &&
            r.left>tools.firstElementChild.getBoundingClientRect().right && r.right<model.getBoundingClientRect().left &&
            left.textContent.includes('47.3%') && right.textContent.includes('12.6')
          if (!checks.inline) break
          model.remove()
          field.style.transform=''
        }
        checks.positions=samples
        checks.stableEntry=samples.length===2 && samples.every(y=>Math.abs(y-settledY)<2)
        // Late changes to button widths do not resize the form or the editor.
        preview.style.width='159px'
        tools.firstElementChild.style.flex='0 0 49px'
        tools.lastElementChild.style.flex='0 0 22px'
        await wait(300)
        const icons=indicator.getBoundingClientRect()
        checks.compact=shown(indicator) && indicator.classList.contains('icons') &&
          icons.left>tools.firstElementChild.getBoundingClientRect().right &&
          icons.right<tools.lastElementChild.getBoundingClientRect().left
        tools.lastElementChild.style.flex='0 0 60px'
        await shot();await shot()
        checks.tooSmall=!shown(indicator) && !indicator.dataset.position
        // Stacked layout with two left controls and a late model selector,
        // microphone and send button on the right. No polling after mount.
        preview.style.width='414px'
        preview.dataset.modelPickerPending='true'
        const footer=document.createElement('div')
        footer.dataset.composerRows='stacked'
        form.append(footer)
        footer.append(field,tools)
        const controls=(side,items)=>{
          const group=document.createElement('div')
          group.setAttribute('data-composer-'+side+'-controls','true')
          group.style.display='flex'
          for(const [text,width] of items) {
            const button=document.createElement('button')
            button.style.cssText='height:28px;width:'+width+'px'
            button.textContent=text
            group.append(button)
          }
          return group
        }
        const leading=controls('leading',[['+',28],['A',28]])
        const trailing=controls('trailing',[['Test model',130],['M',28],['↑',28]])
        trailing.firstElementChild.dataset.composerModelPicker=''
        tools.replaceChildren(leading,trailing)
        surface.poll()
        await wait(230)
        const waiting=!shown(indicator)
        const rect=field.getBoundingClientRect()
        preview.dataset.modelPickerPending='false'
        await wait(350)
        const final=indicator.getBoundingClientRect()
        checks.stacked=waiting && shown(indicator) && indicator.dataset.position==='toolbar' &&
          Math.abs(final.top+final.height/2-settledY)<2 && final.left>leading.getBoundingClientRect().right &&
          final.right<trailing.getBoundingClientRect().left && field.getBoundingClientRect().top===rect.top &&
          field.getBoundingClientRect().height===rect.height && shown(left.querySelector('.reading')) && shown(right.querySelector('.reading'))
        if (!checks.clickOnly || !checks.context || !checks.chart || !checks.resized ||
            !checks.imageCovered || !checks.imageReturn || !checks.tabReturn || !checks.imageSwitch ||
            !checks.sendStable || !checks.independent || !checks.reset ||
            !checks.popupStable || !checks.middle || !checks.bottom || !checks.home || !checks.switched ||
            !checks.inline || !checks.stableEntry || !checks.narrowInline || !checks.compact || !checks.tooSmall || !checks.stacked) {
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
    const status=fs.readFileSync(process.env.CPT_RESULT,'utf8')
    if (/client 9999999 .*"(clickOnly|context|chart|resized|imageCovered|imageReturn|tabReturn|imageSwitch|sendStable|independent|reset|stableEntry|narrowInline|compact|tooSmall|stacked|inline|popupStable|middle|bottom|home|switched)":false/.test(status))
      throw Error('Failed sidebar assertions')
    const doc=vscode.window.activeTextEditor?.document
    if (doc?.languageId==='diff' && doc.getText().includes('CPT_SAMPLE_ADDED')) {
      note('PASS toolbar, image preview, tab return, pending send, independent readings, compaction, click-only cards, continuous resize, narrow composer, context, chart, stable popup + middle + bottom scrolling, home, stale reply, two animated switches, turn lookup and diff editor')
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
