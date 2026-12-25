// VS Code renders the composer before its controls reach the bottom of the
// webview. Measure the actual button row without writing into the native layout.
function createToolbarDock(rail,onHide,onPlace) {
  let scope,field,thread,frame=0,retry=0,deadline=0,last=null,ready=false
  let since=0,frames=0,reading='',suspended=false
  const query='button,[role="button"],[role="combobox"],[aria-haspopup],select,[data-composer-model-picker],[data-dictation-button]'
  rail.hidden=true

  function slot() {
    if (field.closest('[data-composer-placement="home"],[data-composer-placement="new"]')) return
    // Sending can refresh the model picker without moving the row. Once
    // mounted, use the actual gap between the controls during that refresh.
    if (!ready && field.closest('[data-model-picker-pending="true"]')) return
    const area=scope.getBoundingClientRect()
    const input=field.getBoundingClientRect()
    const floor=innerHeight-Math.min(175,Math.max(86,innerHeight*.22))
    if (area.width<100 || area.bottom<floor || area.top>=innerHeight) return
    const buttons=[]
    const grouped=scope.querySelector('[data-composer-leading-controls],[data-composer-trailing-controls]')
    for (const node of scope.querySelectorAll(query)) {
      if (field.contains(node) || node.closest('[hidden],[inert],[aria-hidden="true"],[data-composer-utility-rail],[data-composer-attachments]')) continue
      const b=node.getBoundingClientRect()
      const y=b.top+b.height/2
      if (b.height<12 || b.height>58 || b.width<8 || y<Math.max(floor,input.top) ||
          b.bottom>innerHeight+1 || b.left<area.left-3 || b.right>area.right+3) continue
      if (!node.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue
      buttons.push({node,y,left:b.left,right:b.right})
    }
    // Limit the search to a gap BETWEEN controls on the lowest row. A lone
    // button or a transient partial toolbar must never create an edge slot.
    if (buttons.length<2) return
    const y=Math.max(...buttons.map(b=>b.y))
    const row=buttons.filter(b=>Math.abs(b.y-y)<11).sort((a,b)=>a.left-b.left)
    const center=area.left+area.width/2
    let before=row[0],best
    for (const after of row.slice(1)) {
      const start=before.right+4
      const width=after.left-4-start
      const score=width-.5*Math.abs(start+width/2-center)
      const between=!grouped || (before.node.closest('[data-composer-leading-controls]') &&
        after.node.closest('[data-composer-trailing-controls],[data-composer-model-picker]'))
      if (between && width>=55 && after.left>area.left+.33*area.width && start<area.left+.67*area.width &&
          (!best || score>best.score)) {
        best={start,width,y,center,score,left:before.node,right:after.node}
      }
      if (after.right>before.right) before=after
    }
    if (!best) return
    // In a real single-line composer the empty-looking gap is the text field.
    if (field.closest('[data-composer-rows="single-line"]') && input.top<y && input.bottom>y &&
        input.left<best.start+best.width && input.right>best.start) return
    return best
  }
  function hide() {
    if (!rail.hidden) {rail.hidden=true;onHide()}
  }
  // A preview covers the same composer. Keep its measurements and the
  // completed entry check, but never paint or accept clicks over the image.
  function suspend() {
    cancel()
    suspended=true
    hide()
  }
  function conceal() {
    hide()
    rail.removeAttribute('data-position')
    ready=false
  }
  function cancel() {
    cancelAnimationFrame(frame);clearTimeout(retry)
    frame=retry=0
  }
  function reset() {
    cancel()
    changes.disconnect()
    edges.disconnect()
    scope=field=thread=last=null
    suspended=false
    conceal()
  }
  function schedule() {
    if (!frame && scope && !document.hidden) frame=requestAnimationFrame(inspect)
  }
  const changes=new MutationObserver(records=>{
    if (records.some(r=>!field?.contains(r.target))) schedule()
  })
  // React to late styles/fonts before the changed buttons are painted. We
  // only write to our separate shadow tree, never to an observed control.
  const edges=new ResizeObserver(()=>{if (ready) inspect();else schedule()})
  function draw(s,stable) {
    // Only expose the controls after sizing and positioning, in the same
    // frame. Their vertical origin is always the bottom edge of the webview.
    const text=rail.textContent
    const fits=r=>r.left>=s.start-1 && r.right<=s.start+s.width+1 && Math.abs(r.top+r.height/2-s.y)<1
    if (ready && stable && reading===text && fits(rail.getBoundingClientRect())) {
      onPlace()
      return
    }
    rail.hidden=false
    const style=rail.style
    let width=0
    for (const cls of ['rail','rail narrow','rail narrow digits','rail narrow icons']) {
      if (rail.className!==cls) rail.className=cls
      width=rail.getBoundingClientRect().width
      if (width<=s.width) break
    }
    if (width>s.width) {conceal();return}
    const x=Math.min(s.start+s.width-width,Math.max(s.start,s.center-width/2))
    style.left=Math.round(x)+'px'
    style.bottom=Math.round(innerHeight-s.y-rail.offsetHeight/2)+'px'
    if (!fits(rail.getBoundingClientRect())) {conceal();return}
    rail.dataset.position='toolbar'
    reading=text
    ready=true
    onPlace()
  }
  function inspect() {
    cancel()
    if (!scope || suspended) return
    if (document.hidden || !field.isConnected || !scope.isConnected || !field.getClientRects().length ||
        field.closest('[inert],[aria-hidden="true"]')) {suspend();return}
    const now=performance.now()
    const s=slot()
    if (!s) {
      conceal()
      last=null
      if (now<deadline) retry=setTimeout(schedule,70)
      return
    }
    const stable=last && s.left===last.left && s.right===last.right &&
      last.viewport===innerWidth && last.height===innerHeight &&
      Math.abs(last.y-s.y)<1 && Math.abs(last.start-s.start)<1 &&
      Math.abs(last.width-s.width)<1 && Math.abs(last.center-s.center)<1
    if (!stable) {
      // Only wait on entry. During a resize, move an already visible rail
      // directly between the new button bounds without hiding its popup.
      since=now;frames=0
      if (s.left!==last?.left || s.right!==last?.right) {
        edges.disconnect()
        edges.observe(scope,{box:'border-box'})
        edges.observe(s.left,{box:'border-box'});edges.observe(s.right,{box:'border-box'})
      }
      last={...s,viewport:innerWidth,height:innerHeight}
    }
    if (!ready && (++frames<3 || now-since<110)) {schedule();return}
    draw(s,stable)
  }
  function update(editor,box,id) {
    const parent=editor?.closest('[data-composer-rows],form,[data-codex-composer-root],[data-testid="composer"],[data-composer-container]') ||
      editor?.closest('[data-composer-body]') || box
    if (!parent || parent===document.body || !id) {reset();return}
    if (thread!==id) reset()
    suspended=false
    if (scope!==parent || field!==editor) {
      // A responsive breakpoint can remount controls in the same thread.
      changes.disconnect()
      edges.disconnect()
      last=null
      scope=parent;field=editor;thread=id
      deadline=performance.now()+1400
      changes.observe(scope,{subtree:true,childList:true,attributes:true,
        attributeFilter:['hidden','inert','aria-hidden','style','class','data-composer-rows','data-composer-layout','data-model-picker-pending']})
      const root=scope.closest('[data-codex-composer-root]')
      if (root && root!==scope) changes.observe(root,{attributes:true,attributeFilter:['data-model-picker-pending']})
    }
    inspect()
  }
  return {update,reset,suspend}
}
