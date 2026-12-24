import {readFileSync} from 'node:fs'
import {act} from './actions.mjs'
import {appPage,attach} from './pipe.mjs'

const ui = name => readFileSync(new URL('../ui/'+name,import.meta.url),'utf8')
export function source() {
  return `(${ui('panel.js')})(${JSON.stringify(ui('panel.css'))},${JSON.stringify(ui('native.css'))})`
}
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms))
export async function tick(frame, context) {
  const scene=await frame.evaluate('globalThis.__powertools.poll()')
  if (!scene || typeof scene !== 'object') throw new Error('面板未挂载')
  if (scene.command && !frame.busy) {
    frame.busy=true
    act(context,scene.command)
      .then(notice=>{frame.notice=notice},e=>{frame.notice={message:String(e.message).slice(0,220),error:true}})
      .finally(()=>{frame.busy=false;frame.key=null})
  }
  const store=context.store
  const resolved = store.resolve(scene.view)
  if (context.debug && scene.health) {
    scene.health.matched=store.entries.has(resolved)
    scene.health.usage=!!store.entries.get(resolved)?.context
    const health=JSON.stringify(scene.health)
    if (health!==frame.health) {frame.health=health;console.log('UI',health)}
  }
  const key=JSON.stringify([scene.view,store.revision,store.state,context.settings,
    store.manualLimits,frame.busy,Math.floor(Date.now()/30000)])
  if (frame.key===key) return
  const data=store.view({...scene.view,id:resolved})
  data.settings=context.settings
  data.busy=frame.busy
  data.notice=frame.notice
  const applied=await frame.evaluate('globalThis.__powertools.update('+JSON.stringify(data)+','+scene.view.token+')')
  if (applied) {frame.key=key;frame.notice=null}
}

export async function enhance(pipe,context,onReady,debug=false) {
  const frames=new Map()
  let code=source()
  let nextCheck=0, ready=false, nextRefresh=0
  pipe.on('detach',sessionId=>{
    for (const [key,f] of frames) if (f.sessionId===sessionId) frames.delete(key)
  })
  while (!pipe.closed) {
    try {
      if (Date.now()>=nextCheck) {
        nextCheck=Date.now()+2400
        const {targetInfos}=await pipe.send('Target.getTargets')
        const pages=targetInfos.filter(t=>t.type==='page' && appPage(t.url))
        if (debug) {
          const latest=source()
          if (latest!==code) {
            for (const frame of frames.values()) {
              await frame.evaluate(latest)
              frame.key=null
            }
            code=latest
          }
        }
        for (const [id,f] of frames) if (!pages.some(p=>p.targetId===id)) {
          frames.delete(id)
          // A same-document navigation can leave the previous overlay alive.
          await f.evaluate('globalThis.__powertools?.destroy()').catch(()=>{})
          await pipe.send('Target.detachFromTarget',{sessionId:f.sessionId}).catch(()=>{})
        }
        for (const p of pages) if (!frames.has(p.targetId)) {
          const frame=await attach(pipe,p.targetId,code)
          frames.set(p.targetId,frame)
        }
      }
      if (frames.size && Date.now()>=nextRefresh) {
        nextRefresh=Date.now()+3000
        context.store.refresh().catch(()=>{context.store.state.errors++})
      }
      for (const [id,frame] of frames) {
        try {
          await tick(frame,context)
          if (!ready) {ready=true;onReady()}
        } catch (e) {
          if(debug) console.error(e.message)
          frames.delete(id)
          await pipe.send('Target.detachFromTarget',{sessionId:frame.sessionId}).catch(()=>{})
        }
      }
    } catch (e) {if (debug && !pipe.closed) console.error(e.message)}
    if (!pipe.closed) await wait(375)
  }
  return ready
}
