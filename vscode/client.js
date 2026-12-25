// Use only the host's typed postMessage callback. Do not acquire a second VS Code API object.
export function start(send) {
  if (globalThis.__powertools || !document.body) return
  let seq=0,pending=0,started=0,closed=false,timer,dirty=false,interval=3000
  const bridge=crypto.randomUUID()
  function schedule(ms) {
    clearTimeout(timer)
    if (!closed && !document.hidden) timer=setTimeout(step,ms)
  }
  function wake() {dirty=true;if (!pending) schedule(65)}
  mount(panelStyle,nativeStyle,{vscode:true,wake,dock:createToolbarDock})
  const surface=globalThis.__powertools
  const receive=event=>{
    if (event.data?.type!=='local-powertools/response-v1' || event.data.bridge!==bridge) return
    event.stopImmediatePropagation()
    const packet=event.data
    if (packet.seq!==pending) return
    pending=0
    if (packet.data) {
      const data=packet.data
      if (!surface.update(data,packet.token)) dirty=true
      interval=data.state?.scanning ? 600 : data.status==='inProgress' || data.thread ? 2200 : 4200
    }
    schedule(dirty?65:packet.failed?6000:interval)
  }
  window.addEventListener('message',receive,true)
  function step() {
    if (closed || document.hidden) return
    if (pending && Date.now()-started<56000) {schedule(1000);return}
    pending=0
    const {view,command,health}=surface.poll()
    dirty=false
    if (!command && !view.open && (health.home || !health.editor)) {schedule(2000);return}
    started=Date.now()
    pending=++seq
    send({seq,bridge,scene:{view,command}})
    schedule(command?56000:7500)
  }
  function visible() {schedule(50)}
  function navigated(e) {
    if (e.composedPath().includes(document.getElementById('codex-powertools'))) return
    if (pending) dirty=true
    else schedule(360)
  }
  function onEnter(e) {
    if (e.key==='Enter' && !e.shiftKey && !e.isComposing && e.target.closest?.('[data-cpt-editor]')) navigated(e)
  }
  document.addEventListener('visibilitychange',visible)
  document.addEventListener('click',navigated,true)
  document.addEventListener('keydown',onEnter,true)
  window.addEventListener('pagehide',()=>{
    closed=true
    clearTimeout(timer)
    window.removeEventListener('message',receive,true)
    document.removeEventListener('visibilitychange',visible)
    document.removeEventListener('click',navigated,true)
    document.removeEventListener('keydown',onEnter,true)
    surface.destroy()
  },{once:true})
  step()
}
