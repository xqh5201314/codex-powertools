function mount(panelCSS,nativeCSS,options={}) {
  if (!document.body) throw Error('页面尚未就绪')
  globalThis.__powertools?.destroy()
  const doc=document.documentElement
  const host=document.createElement('div')
  host.id='codex-powertools'
  const root=host.attachShadow({mode:'closed'})
  const sheet=new CSSStyleSheet()
  const native=new CSSStyleSheet()
  sheet.replaceSync(panelCSS)
  native.replaceSync(nativeCSS)
  root.adoptedStyleSheets=[sheet]
  document.adoptedStyleSheets=[...document.adoptedStyleSheets,native]
  doc.append(host)
  let open=false, tab='usage', days=7, picked=null, tracking=null, query='', archived=false, offset=0, page=0
  let token=0, command=null, data={}, route=null, confirming=null, noticeTimer, editor, box, area, focusTurn
  let hints=[],nextHintsAt=0,slotInfo=null
  let home=true,observedPortal=null,codexComposer=false
  // Keep just the last two readings per thread in this window. A pending
  // response is not a new sample, and compaction invalidates the old ratio.
  const readings=new Map()
  const requestedId=()=> (open && tab==='thread' && picked) || tracking || route
  const railId=()=>requestedId() || data.active
  let settings={bar:true,theme:'system',compact:false,bubbles:true}
  const ids=/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i
  const labels={completed:'已完成',inProgress:'进行中',interrupted:'已中断',failed:'失败'}
  const status=s=>labels[s]||'无状态'
  const countText=n=>Number(n||0).toLocaleString('zh-CN')
  const num=n=>n>=1e9?(n/1e9).toFixed(2)+'B':n>=1e6?(n/1e6).toFixed(2)+'M':n>=1000?(n/1000).toFixed(1)+'K':countText(n)
  const pct=n=>n==null || !Number.isFinite(n)?'—':Math.round(n*100)+'%'
  const ratio=o=>o?.input?o.cached/o.input:null
  const occupancy=o=>o?.capacity>0 && Number.isFinite(o.tokens)?o.tokens/o.capacity:null
  const dt=(n,day=true)=>n?new Date(n).toLocaleString('zh-CN',{...(day?{month:'numeric',day:'numeric'}:{}),hour:'2-digit',minute:'2-digit',hour12:false}):'—'
  const short=n=>new Date(n).toLocaleString('zh-CN',{month:'numeric',day:'numeric'})
  const duration=ms=>ms>3600000?Math.floor(ms/3600000)+' 小时 '+Math.floor(ms/60000%60)+' 分':ms>=60000?Math.floor(ms/60000)+' 分 '+Math.floor(ms/1000%60)+' 秒':Math.max(0,Math.floor(ms/1000))+' 秒'
  const shape={
    mark:'M3 16a9 9 0 1 1 18 0 M12 14l5-6 M6 18h12',
    close:'M6 6l12 12M18 6L6 18', down:'M5 9l7 7 7-7',
    sync:'M20 11a8 8 0 1 0-2 6 M20 5v6h-6',
    open:'M9 5H5v14h14v-4M13 5h6v6M10 14l9-9',
    fork:'M6 3v15M18 4v4a6 6 0 0 1-6 6H6 M4 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M16 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
    save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    back:'M19 12H5m6-6-6 6 6 6', next:'M5 12h14m-6-6 6 6-6 6',
    stats:'M5 20V10m7 10V4m7 16v-7', thread:'M3 5h18v12H9l-5 3v-3H3zM7 10h9',
    list:'M4 6h16M4 12h16M4 18h10', style:'M4 20L18 6M6 4v5M3.5 6.5h5M17 14v6M14 17h6M15 9l3 3'
  }
  function icon(key,size=15) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    for (const [k,v] of Object.entries({width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(k,v)
    const path=document.createElementNS(svg.namespaceURI,'path')
    path.setAttribute('d',shape[key])
    svg.append(path)
    return svg
  }
  function el(tag,cls,...children) {
    const node=document.createElement(tag)
    if (cls) node.className=cls
    for (const c of children) {
      if (c===false || c==null) continue
      if (cls?.split(' ').includes('spread') && typeof c==='string') node.append(el('span','',c))
      else node.append(c)
    }
    return node
  }
  const div=(cls,...children)=>el('div',cls,...children)
  const span=(cls,...children)=>el('span',cls,...children)
  const small=(...children)=>el('small','',...children)
  const bold=s=>el('b','',s)
  const txt=(s,cls='')=>el('p',cls,s)
  const row=(...x)=>div('row',...x)
  const between=(...x)=>div('spread',...x)
  const label=(s,...x)=>div('label',el('h3','',s),...x)
  const section=(...x)=>el('section','',...x)
  function btn(name,fn,cls='',symbol,tooltip) {
    const b=el('button',cls,symbol&&icon(symbol),name)
    b.type='button'
    if (tooltip) {b.title=tooltip;b.setAttribute('aria-label',tooltip)}
    b.onclick=e=>{if (e.isTrusted) {e.stopPropagation(); fn()}}
    return b
  }
  function track(r) {
    const fill=span('')
    fill.style.width=Math.min(100,Math.max(0,100*(r||0)))+'%'
    return div('track',fill)
  }
  function ring(r,alt=false,tiny=false) {
    const dot=span('ring',bold(tiny?'':pct(r)))
    dot.style.setProperty('--arc',Math.min(100,Math.max(0,(r||0)*100))+'%')
    if (r!=null && r<.15 && !tiny) dot.style.setProperty('--tone','var(--warn)')
    else if (alt) dot.style.setProperty('--tone','var(--alt)')
    return dot
  }
  function metric(name,value,tip) {
    const block=div('',small(name),span('value',value))
    if (tip) block.title=tip
    return block
  }
  function refresh() {token++;options.wake?.()}
  // Keep scroll containers, focused buttons and unchanged rows alive across
  // samples. Only buttons in the generated subtrees have event handlers.
  function keyed(node,id) {node.dataset.key=id;return node}
  function sync(parent,nodes) {
    let current=parent.firstChild
    for (const next of nodes) {
      const key=next.dataset?.key
      if (key && current?.dataset?.key!==key) {
        const match=[...parent.children].find(n=>n.dataset.key===key)
        if (match) {parent.insertBefore(match,current);current=match}
      }
      if (!current || current.nodeName!==next.nodeName || current.dataset?.key!==key) {
        parent.insertBefore(next,current)
        if (current && !current.dataset?.key && !key) {
          const old=current
          current=old.nextSibling
          old.remove()
        }
        continue
      }
      if (current.nodeType===Node.TEXT_NODE) {
        if (current.data!==next.data) current.data=next.data
      } else {
        for (const {name} of [...current.attributes]) if (!next.hasAttribute(name)) current.removeAttribute(name)
        for (const {name,value} of next.attributes) if (current.getAttribute(name)!==value) current.setAttribute(name,value)
        if (current.localName==='button') current.onclick=next.onclick
        sync(current,[...next.childNodes])
      }
      current=current.nextSibling
    }
    while (current) {const old=current;current=old.nextSibling;old.remove()}
  }
  function updateList(parent,nodes) {
    const y=parent.scrollTop
    if (!y) {sync(parent,nodes);return}
    const bottom=parent.scrollHeight-y-parent.clientHeight<2
    const top=parent.getBoundingClientRect().top
    const row=!bottom && [...parent.querySelectorAll('[data-key]')].find(n=>n.getBoundingClientRect().bottom>top)
    const before=row && row.getBoundingClientRect().top
    sync(parent,nodes)
    const desired=bottom ? parent.scrollHeight-parent.clientHeight :
      row?.isConnected ? y+row.getBoundingClientRect().top-before : y
    if (Math.abs(parent.scrollTop-desired)>.75) parent.scrollTop=desired
  }
  let lastScroll=0,paintTimer,previousPanel='',previousPeek='',previousRail=''
  function scrolling() {lastScroll=performance.now()}
  function deferPaint() {
    clearTimeout(paintTimer)
    const delay=220-(performance.now()-lastScroll)
    if (lastScroll && delay>0 && (open ? previousPanel : previousPeek)) {
      paintTimer=setTimeout(deferPaint,delay+8)
      return
    }
    if (open) drawPanel()
    if (peek) drawPopup()
  }
  function switchTab(t,id=null,hit=null) {
    clearTimeout(paintTimer)
    previousPanel='';lastScroll=0
    tab=t; picked=id; confirming=null; page=hit?.page||0; focusTurn=hit?.turn
    content.scrollTop=0
    content.replaceChildren(div('empty','正在读取本地数据…'))
    refresh()
    show(true)
    if (tab==='sessions') search.focus({preventScroll:true})
  }
  function show(value) {
    clearTimeout(paintTimer)
    dismiss()
    open=value
    drawer.hidden=!value
    finder.hidden=tab!=='sessions'
    if (!value) {confirming=null;picked=null;focusTurn=null}
    if (tab!=='thread') focusTurn=null
    for (const b of tabs.children) b.classList.toggle('active',b.dataset.tab===tab)
    refresh()
    place()
  }
  function toast(message,error=false) {
    clearTimeout(noticeTimer)
    notice.textContent=message
    notice.className='notice '+(error?'warn':'green')
    notice.hidden=false
    noticeTimer=setTimeout(()=>notice.hidden=true,error?9500:6500)
  }
  function send(type,args={}) {
    if (data.busy || command) {toast('正在处理上一个操作');return}
    command={type,...args}
    confirming=null
    toast(type==='fork'?'正在通过 Codex 创建分支…':'正在处理…')
    refresh()
  }
  let peek=null
  const contextButton=btn('',()=>togglePopup('window'),'indicator ctx')
  const speedButton=btn('',()=>togglePopup('speed'),'indicator rate')
  const rail=div('rail',contextButton,speedButton)
  rail.hidden=true
  const popup=div('peek')
  popup.id='metric-details'
  popup.hidden=true
  const dock=options.dock?.(rail,()=>{if(peek)dismiss()},()=>{if(peek)placePopup()})
  for (const [node,name] of [[contextButton,'上下文窗口'],[speedButton,'会话速度与缓存']]) {
    node.setAttribute('aria-label',name)
    node.setAttribute('aria-controls',popup.id)
    node.setAttribute('aria-expanded','false')
  }
  const drawer=el('aside','drawer')
  drawer.hidden=true
  drawer.setAttribute('aria-label','Codex Powertools')
  const tabs=div('tabs')
  for (const [key,name,symbol] of [['usage','用量','stats'],['thread','进度','thread'],['sessions','会话','list'],['style','外观','style']]) {
    const b=btn(name,()=>switchTab(key),'',symbol)
    b.dataset.tab=key; tabs.append(b)
  }
  const search=el('input')
  search.type='search';search.placeholder='搜索标题、消息、代码或终端命令';search.maxLength=160
  search.setAttribute('aria-label','全文搜索')
  search.oninput=()=>{query=search.value;offset=0;content.scrollTop=0;refresh()}
  const finder=div('find',search)
  const content=div('body')
  for (const node of [content,popup]) for (const type of ['scroll','wheel']) node.addEventListener(type,scrolling,{passive:true})
  const footer=div('footer spread')
  const notice=div('notice')
  notice.hidden=true;notice.setAttribute('role','status')
  drawer.append(div('header spread',row(span('logo',icon('mark',19)),bold('Powertools')),
    btn('',()=>show(false),'iconbtn','close','关闭面板')),tabs,finder,notice,content,footer)
  root.append(rail,popup,drawer)
  for (const evt of ['click','mousedown','pointerdown','keyup','keydown','wheel']) root.addEventListener(evt,e=>e.stopPropagation())

  const landingSelector='[data-composer-placement="home"],[data-composer-placement="new"]'
  const inactiveSelector='[inert],[aria-hidden="true"]'
  const navigationAttrs=['data-composer-placement','data-conversation-id','aria-hidden','inert']
  if (!options.vscode) navigationAttrs.push('data-chatgpt-composer','data-codex-composer-root','data-thread-id','hidden')
  function identify() {
    if (options.vscode) {
      // The VS Code sidebar uses in-memory routing. Its empty portal may be
      // display:none even when the surrounding composer is visible.
      const local=editor?.closest('[data-conversation-id]')?.getAttribute('data-conversation-id')?.match(ids)?.[0]
      if (local) return local
      const portals=new Set()
      for (const p of document.querySelectorAll('[data-above-composer-conversation-id]')) {
        if (!p.parentElement?.getClientRects().length || p.closest('[inert],[aria-hidden="true"]')) continue
        if (observedPortal!==p) {
          observedPortal=p
          navigation?.observe(p,{attributes:true,attributeFilter:['data-above-composer-conversation-id']})
          // observe() replaces previous options when the portal parent
          // is also an editor ancestor. Keep the modal-close attributes.
          navigation?.observe(p.parentElement,{childList:true,attributeFilter:navigationAttrs})
        }
        const id=p.getAttribute('data-above-composer-conversation-id')?.match(ids)?.[0]
        if (id) portals.add(id)
      }
      if (portals.size===1) return portals.values().next().value
    } else {
      const root=editor.closest('[data-codex-composer-root]') || box
      const portal=root?.querySelector('[data-above-composer-conversation-id]')
      if (portal && portal!==observedPortal) {
        observedPortal=portal
        navigation.observe(portal,{attributes:true,attributeFilter:['data-above-composer-conversation-id']})
      }
      const local=portal?.dataset.aboveComposerConversationId?.match(ids)?.[0] ||
        editor.closest('[data-thread-id]')?.dataset.threadId?.match(ids)?.[0]
      if (local) return local
    }
    const url=location.pathname+location.hash
    const pathId=url.match(/(?:local|threads?|conversation|c)\/([0-9a-f-]{36})(?:[/?#]|$)/i)?.[1]
    if (pathId && ids.test(pathId)) return pathId
    const params=new URLSearchParams(location.search)
    const fromQuery=params.get('threadId') || params.get('conversationId')
    if (fromQuery && ids.test(fromQuery)) return fromQuery.match(ids)[0]
    return null
  }
  function activeIds() {
    // Some desktop builds use a memory router. Match only visible item identifiers,
    // never composer drafts, message text or private application state.
    const found=new Set()
    function read(node) {
      if (!node || !node.getClientRects().length) return
      for (const attr of node.attributes) {
        if (!/^(id|href|data-.*(?:thread|conversation|turn|session|testid|item|uuid)|data-id|aria-controls)/.test(attr.name)) continue
        const value = attr.value.match(ids)?.[0]
        if (value) found.add(value)
      }
    }
    if (options.vscode) {
      // The home page also lists recent thread IDs. Only transcript turns are
      // evidence of an open thread. Never use sidebar selection or workspace activity.
      const scope=area || document
      for (const node of [...scope.querySelectorAll('[data-turn-id],[data-turn-key],[data-chatgpt-conversation-turn-id],[data-testid^="turn-"],[id^="turn-"]')].slice(-16)) {
        if (!node.closest('[inert],[aria-hidden="true"]')) read(node)
      }
      return [...found]
    }
    const selected=document.querySelectorAll('[aria-current="page"],[aria-current="true"],[aria-selected="true"],[data-active="true"],[data-state="active"],[data-selected="true"],[data-sidebar-item-selected="true"],[class*="bg-token-sidebar-item-selected"]')
    for (const node of selected) {
      read(node);read(node.parentElement)
      read(node.querySelector('[data-thread-id],[data-conversation-id],a[href*="/local/"]'))
    }
    for (let n=editor;n && n!==document.body;n=n.parentElement) read(n)
    const scope=area || document.querySelector('main,[role="main"]')
    if (scope) {
      read(scope)
      for (const n of [...scope.querySelectorAll('[data-turn-id],[data-thread-id],[data-conversation-id],[data-turn-key],[data-chatgpt-conversation-turn-id],[data-testid^="turn-"],[id^="turn-"]')].slice(-20)) read(n)
    }
    return [...found].slice(0,32)
  }
  function updateTheme() {
    const theme=settings.theme
    if (doc.dataset.cptTheme!==theme) doc.dataset.cptTheme=theme
    // An undefined force toggles on each poll and can shrink a scrolled panel.
    doc.toggleAttribute('data-cpt-compact',!options.vscode && !!settings.compact)
    host.toggleAttribute('data-compact',!!settings.compact)
    doc.toggleAttribute('data-cpt-bubbles',!!settings.bubbles)
    if (host.dataset.ui!==theme) host.dataset.ui=theme
    const dark=doc.classList.contains('dark') || document.body?.classList.contains('vscode-dark') || doc.dataset.theme==='dark' || getComputedStyle(doc).colorScheme==='dark' ||
      (matchMedia('(prefers-color-scheme: dark)').matches && !doc.classList.contains('light') && doc.dataset.theme!=='light')
    host.toggleAttribute('data-dark',theme==='night' || theme==='system' && dark)
  }
  function checkPage() {
    // Both desktop modes use the same editor. A selected Codex sidebar row
    // or a pinned thread is not evidence that the active composer is Codex.
    const chatForm=!!editor?.closest('[data-chatgpt-composer],[hidden]')
    codexComposer=!options.vscode && !chatForm && !!editor?.closest('[data-codex-composer-root],[data-codex-composer]')
    const chat=!options.vscode && (chatForm || (!codexComposer && /\/c(?:\/|[?#]|$)/i.test(location.pathname+location.hash)))
    const landing=chat || !editor?.isConnected || !!editor.closest(landingSelector+','+inactiveSelector)
    const current=landing?null:identify()
    const prior=hints
    const unknown=!options.vscode && !landing && !current && !codexComposer &&
      !editor.closest('form[data-thread-find-composer]') &&
      !area?.querySelector('[data-turn-id],[data-turn-key],[data-chatgpt-conversation-turn-id]')
    if (landing || unknown || current) hints=[]
    else if (route || Date.now()>=nextHintsAt) {
      hints=activeIds()
      nextHintsAt=Date.now()+1500
    }
    const empty=landing || unknown || (options.vscode && !current && !hints.length)
    if (current===route && empty===home && !(prior.length && hints.length && !hints.some(id=>prior.includes(id)))) return
    dock?.reset()
    route=current;home=empty;confirming=null
    if (options.vscode) tracking=null
    if (!open || tab!=='thread' || !picked) {
      data={...data,active:null,live:null,context:null,contextReset:false,thread:null,inferred:false}
      if (open && tab==='thread') {previousPanel='';content.replaceChildren(div('empty',home?'请先选择会话':'正在读取本地数据…'))}
    }
    dismiss()
    previousRail=''
    if (home) {contextButton.replaceChildren();speedButton.replaceChildren()}
    refresh()
  }
  function needsEditor() {
    return !editor?.isConnected || !editor.getClientRects().length || !!editor.closest(inactiveSelector)
  }
  function coveredComposer() {
    const anchor=[editor,box,area].find(node=>node?.isConnected)
    if (anchor?.closest(landingSelector)) return false
    if (anchor && (anchor===editor || anchor.closest(inactiveSelector))) return true
    // Some preview layouts temporarily unmount the whole composer.
    const dialog=document.querySelector(':is(dialog[open],[role="dialog"]) :is([data-image-viewer-canvas],[data-image-preview-composer],[data-image-preview-toolbar])')?.closest('dialog,[role="dialog"]')
    if (!dialog?.getClientRects().length) return false
    navigation.observe(dialog.parentElement,{childList:true,attributeFilter:navigationAttrs})
    return true
  }
  function place() {
    if (!host.isConnected) doc.append(host)
    if (dock && document.hidden) {dock.suspend();return}
    if (!options.vscode) doc.toggleAttribute('data-cpt-drawer',open && innerWidth>1120 && !!document.querySelector('body > #root,body > #app'))
    if (needsEditor()) {
      const fields=[...document.querySelectorAll('.ProseMirror,[contenteditable="true"][role="textbox"],[data-testid="composer-input"],main textarea,main [contenteditable="plaintext-only"],[data-lexical-editor="true"],[class*="composer"] textarea,textarea[role="textbox"],[role="textbox"][contenteditable],[data-slate-editor="true"],[data-codex-composer],[data-composer-markdown],form[data-thread-find-composer] textarea')]
        .filter(e=>!e.closest(inactiveSelector) && (!dock || !e.closest('dialog,[role="dialog"],[data-image-preview-composer]')) && e.getBoundingClientRect().width>100)
      const next=options.vscode ? fields.findLast(e=>e.closest('form[data-thread-find-composer],[data-codex-composer-root]')) || fields.at(-1) : fields.at(-1)
      // Image dialogs make the transcript inert. Retain the original editor
      // and its observers so Escape restores the rail before the next paint.
      if (dock && !next && !home && coveredComposer()) {
        dock.suspend()
        return
      }
      editor?.removeAttribute('data-cpt-editor')
      box?.removeAttribute('data-cpt-composer')
      area?.removeAttribute('data-cpt-conversation')
      editor=next
      if (editor) nextHintsAt=0
      box=editor?.closest('form,[data-testid="composer"],[data-testid="composer-container"],[data-composer-container]') || editor?.parentElement
      if (box && box.getBoundingClientRect().height>innerHeight*.6) box=editor.parentElement
      area=editor?.closest('main,[role="main"],[data-testid="conversation"]') || document.querySelector('main')
      editor?.setAttribute('data-cpt-editor','')
      box?.setAttribute('data-cpt-composer','')
      area?.setAttribute('data-cpt-conversation','')
      observer?.disconnect()
      navigation?.disconnect()
      observedPortal=null
      for (let n=editor;n && n!==document.body;n=n.parentElement) {
        navigation.observe(n,{childList:n!==editor,attributeFilter:navigationAttrs})
      }
      if (box) observer?.observe(box)
      if (editor && editor!==box) observer?.observe(editor)
    }
    checkPage()
    // The desktop can mount an identified Codex composer before it writes
    // local usage. Keep the two controls usable without borrowing other data.
    const id=railId()
    const identified=codexComposer || (id && (options.vscode || readings.has(id)))
    const hide=!settings.bar || (open && (options.vscode || innerWidth<=1120)) || home || !identified
    if (!hide) renderRail()
    if (dock) {
      if (hide) dock.reset()
      else dock.update(editor,box,id)
      return
    }
    if (rail.hidden!==hide) rail.hidden=hide
    if (rail.hidden) {
      doc.removeAttribute('data-cpt-bar')
      rail.removeAttribute('data-position')
      slotInfo=null
      if (peek) dismiss()
      return
    }
    positionRail()
  }
  function quota(mins) {return data.limits?.find(w=>w.mins===mins)}
  function remaining(w) {return w && !w.expired ? (100-w.used)/100 : null}
  function findToolbar() {
    if (!editor || !editor.getClientRects().length) return null
    const r=editor.getBoundingClientRect()
    // Pick the row of real controls directly below the editable region. Measure gaps
    // every time so native buttons, approval menus and the send button stay clickable.
    for (let parent=editor.parentElement,depth=0;parent && depth<10;depth++,parent=parent.parentElement) {
      const rect=parent.getBoundingClientRect()
      if (rect.height>Math.max(420,r.height+250) || parent===document.body) break
      if (rect.width<175) continue
      const buttons=[...parent.querySelectorAll('button,[role="button"],[role="combobox"],[aria-haspopup],select')]
        .filter(n=>!editor.contains(n))
        .map(n=>n.getBoundingClientRect())
        .filter(b=>b.height>=12 && b.height<=58 && b.width>8 &&
          b.top+b.height/2>=r.bottom-6 && b.top<r.bottom+96 &&
          b.left>=rect.left-3 && b.right<=rect.right+3 && b.bottom<=innerHeight+4)
      if (!buttons.length) continue
      const base=buttons.sort((a,b)=>b.bottom-a.bottom)[0]
      const y=Math.round(base.top+base.height/2)
      const group=buttons.filter(b=>Math.abs(b.top+b.height/2-y)<12).sort((a,b)=>a.left-b.left)
      // A single icon is often one half of a split row. Look for the common parent.
      if (group.length<2 && parent!==box) continue
      const center=rect.left+rect.width/2
      let start=rect.left+10, best=null
      for (const b of [...group,{left:rect.right-10,right:rect.right}]) {
        const gap=b.left-start-12
        const score=gap-Math.abs(center-(start+b.left)/2)*.32
        if (gap>=72 && (!best || score>best.score)) best={start:start+6,width:gap,score,center,y}
        start=Math.max(start,b.right)
      }
      if (best) return best
    }
    return null
  }
  function positionRail() {
    const anchor=box?.getBoundingClientRect()
    const anchored=!!(anchor && anchor.width>100 && anchor.top>80 && anchor.top<innerHeight)
    const slot=findToolbar()
    slotInfo=slot ? {width:Math.round(slot.width),y:slot.y} : null
    const right=innerWidth-(open && innerWidth>1120?415:8)
    let center=anchored?anchor.left+anchor.width/2:(area?.getBoundingClientRect().left || 0)+
      (area?.getBoundingClientRect().width || right)/2
    const inline=slot && slot.start+70<=right && slot.y<innerHeight-8
    rail.classList.toggle('narrow',!!(inline && slot.width<184))
    rail.classList.toggle('icons',!!(inline && slot.width<130))
    rail.classList.toggle('floating',!inline)
    const position=inline?'toolbar':anchored?'above':'fallback'
    if (rail.dataset.position!==position) rail.dataset.position=position
    if (!options.vscode) doc.toggleAttribute('data-cpt-bar',!inline && anchored && settings.bar)
    if (inline) center=Math.min(slot.start+slot.width-rail.offsetWidth/2,Math.max(slot.start+rail.offsetWidth/2,slot.center))
    const top=inline?slot.y-rail.offsetHeight/2:anchored?anchor.top-rail.offsetHeight-4:innerHeight-rail.offsetHeight-14
    rail.style.left=Math.max(6,Math.round(Math.min(right-rail.offsetWidth,center-rail.offsetWidth/2)))+'px'
    rail.style.top=Math.max(8,Math.round(top))+'px'
    if (peek) placePopup()
  }
  function placePopup() {
    const trigger=(peek==='window'?contextButton:speedButton).getBoundingClientRect()
    const width=popup.offsetWidth
    const right=innerWidth-(open && innerWidth>1120?413:8)
    popup.style.left=Math.round(Math.max(8,Math.min(right-width,trigger.left+trigger.width/2-width/2)))+'px'
    const available=trigger.top-14
    const below=available<200 && innerHeight-trigger.bottom>available
    popup.style.maxHeight=Math.max(80,below?innerHeight-trigger.bottom-16:available)+'px'
    popup.style.top=Math.max(6,Math.round(below?trigger.bottom+6:trigger.top-popup.offsetHeight-6))+'px'
  }
  function dismiss() {
    peek=null;popup.hidden=true;previousPeek=''
    contextButton.setAttribute('aria-expanded','false')
    speedButton.setAttribute('aria-expanded','false')
  }
  function togglePopup(key) {
    if (peek===key || rail.hidden) {dismiss();return}
    peek=key
    contextButton.setAttribute('aria-expanded',String(key==='window'))
    speedButton.setAttribute('aria-expanded',String(key==='speed'))
    popup.scrollTop=0;previousPeek=''
    options.wake?.()
    drawPopup()
  }
  function drawPopup() {
    if (!peek || rail.hidden) {popup.hidden=true;return}
    const stamp=JSON.stringify([peek,data.active,data.context,data.live,data.inferred,data.contextReset])
    if (previousPeek===stamp && !popup.hidden) return
    previousPeek=stamp
    const views=peek==='window'?contextView():speedView()
    updateList(popup,views)
    popup.hidden=false
    placePopup()
  }
  function onOutside(e) {if (peek && !e.composedPath().includes(host)) dismiss()}
  window.addEventListener('pointerdown',onOutside,true)
  function rememberReadings({active,context,contextReset,live}) {
    if (!active || home) return
    const last=readings.get(active)
    const used=contextReset?null:occupancy(context) ?? last?.used ?? null
    const speed=Number.isFinite(live?.speed) && live.speed>0 ? live.speed : last?.speed ?? null
    readings.delete(active)
    readings.set(active,{used,speed})
    if (readings.size>16) readings.delete(readings.keys().next().value)
  }
  function renderRail() {
    if (home) return
    const id=railId()
    const {used,speed}=readings.get(id) || {}
    const stamp=JSON.stringify([id,used,speed,tracking,data.inferred])
    if (previousRail===stamp) return
    previousRail=stamp
    const color=used==null?'var(--muted)':used>=.93?'#ee7357':used>=.75?'var(--yellow)':'var(--blue)'
    const circle=ring(used,false,true)
    circle.style.setProperty('--tone',color)
    contextButton.style.color=color
    contextButton.replaceChildren(circle,span('reading',used==null?'待统计':percent(used)))
    speedButton.style.color=speed?'var(--green)':'var(--muted)'
    speedButton.replaceChildren(span('meter',icon('mark',14)),span('reading',speed?speed.toFixed(1):'待测速'))
    if (speed) speedButton.append(span('unit','tok/s'))
    if (tracking) contextButton.prepend(span('pulse'))
    if (options.vscode && data.inferred) contextButton.prepend(span('','≈'))
  }
  const percent=r=>r==null||!Number.isFinite(r)?'—':(100*r).toFixed(1)+'%'
  const tokens=n=>Number.isFinite(n)?(n>=1000?(n/1000).toFixed(1)+'k':String(n)):'—'
  const speedText=n=>Number.isFinite(n)?n.toFixed(1)+' tok/s':'—'
  const elapsed=ms=>ms?duration(ms):'—'
  const more=()=>btn('更多统计  ›',()=>{dismiss();switchTab('usage')},'more')
  const choose=()=>btn('选择会话  ›',()=>{dismiss();switchTab('sessions')},'more')
  const metricLine=(name,value)=>div('pair spread',span('muted',name),span('truncate',value))
  const legend=(name,n,r,color)=>div('legend',span('key',span('dot '+color),name),span('muted',tokens(n)),span('',percent(r)))
  function trackPart(r,cls='') {
    const bar=track(r)
    bar.className='measure '+cls
    return bar
  }
  function contextView() {
    const c=data.context,used=occupancy(c)
    const parts=[div('spread peektitle',span('muted','上下文窗口'),span('chip',data.partial?'正在读取完整记录…':'已压缩 '+(data.live?.compactions??'—')+' 次'))]
    if (used==null) {
      const note=data.contextReset?'上下文已压缩，等待新的用量记录。':readings.get(railId())?.used!=null?
        '正在等待新的用量记录，指标栏显示本会话上次的占用率。':'等待本会话的第一条用量记录。'
      return [...parts,txt(note,'sub'),choose()]
    }
    const free=Math.max(0,c.capacity-c.tokens), cache=c.input?c.cached/c.input:null
    parts.push(div('spread contextline',span('','已使用 '+percent(used)),span('muted',tokens(c.tokens)+' / '+tokens(c.capacity))),
      trackPart(used),legend('已用上下文',c.tokens,used,'blue'),legend('剩余空间',free,free/c.capacity,'free'),
      div('divider'),trackPart(cache,'splitbar'),legend('缓存复用上下文',c.cached,cache,'blue'),
      legend('本步新增输入',c.input-c.cached,cache==null?null:1-cache,'yellow'),
      div('spread',small(data.inferred?'按工作区匹配会话':'按最近一次请求估算'),more()))
    return parts
  }
  function curves(items) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 264 62')
    svg.setAttribute('aria-label','近期输出速度与缓存命中率')
    svg.setAttribute('class','curves')
    function add(kind,attrs) {
      const s=document.createElementNS(svg.namespaceURI,kind)
      for (const [k,v] of Object.entries(attrs)) s.setAttribute(k,v)
      svg.append(s)
      return s
    }
    add('path',{d:'M4 34 H260',stroke:'var(--muted)','stroke-opacity':.4,'stroke-dasharray':'3 3'})
    const high=Math.max(1,...items.map(p=>p.speed))
    const x=i=>items.length>1?5+254*i/(items.length-1):132
    for (const key of ['speed','cache']) {
      const color=key==='speed'?'var(--blue)':'var(--green)'
      const coords=items.map((p,i)=>p[key]==null?null:[x(i),56-49*p[key]/(key==='speed'?high:1)])
      let d='',last=null
      for (const pt of coords) {
        if (!pt) {last=null;continue}
        if (last) {
          const mid=(last[0]+pt[0])/2
          d+=' C '+mid+' '+last[1]+' '+mid+' '+pt[1]+' '+pt.join(' ')
        } else d+=' M '+pt.join(' ')
        last=pt
      }
      if (d) add('path',{d,stroke:color,fill:'none','stroke-width':1.9,'stroke-linecap':'round'})
      if (last) add('circle',{cx:last[0],cy:last[1],r:3,fill:color,stroke:'var(--bg)'})
    }
    for (const [i,p] of items.entries()) {
      const hit=add('rect',{x:x(i)-8,y:0,width:16,height:62,fill:'transparent'})
      const tip=document.createElementNS(svg.namespaceURI,'title')
      tip.textContent=dt(p.time)+'  ·  '+speedText(p.speed)+'  ·  命中 '+percent(p.cache)
      hit.append(tip)
    }
    return svg
  }
  function speedView() {
    const s=data.live
    const last=readings.get(railId())?.speed
    const recent=s?.speed>0?speedText(s.speed):last?speedText(last)+'（上次）':'待测速'
    if (!s) return [div('peektitle muted','会话统计'),metricLine('最近速度',recent),txt('等待本会话的输出计时记录。','sub'),choose()]
    const a=s.series || []
    const avg=a.length?a.reduce((n,p)=>n+p.speed,0)/a.length:null
    const charge=btn(typeof s.cost==='number'?'$'+s.cost.toFixed(3):s.cost===null?'暂不可用':'点击查询',()=>send('cost',{id:data.active}),'mini green',null,'通过 Codex 查询本会话参考费用')
    const chart=div('spark',div('spread sub',span('','近期吞吐与缓存'),span('','近 '+a.length+' 次均值 '+speedText(avg))),
      a.length?curves(a):div('empty','没有可用的计时记录'),
      div('row sub',span('key',span('dot blue'),'速度 (tok/s)'),span('key',span('dot green'),'缓存命中率 (%)')),
      div('divider'),div('spread sub','输出 '+tokens(a.at(-1)?.output),'最近首 Token '+(s.firstToken?(s.firstToken/1000).toFixed(1)+' 秒':'—')))
    if (data.partial) return [div('peektitle muted','正在读取本会话完整统计…'),metricLine('最近速度',recent),chart,more()]
    return [div('peektitle muted','会话统计'),metricLine('轮次 / 步数',s.turns+' / '+s.requests),
      metricLine('实际模型',s.model || '—'),metricLine('累计 Token',num(s.total)),metricLine('参考费用',charge),
      metricLine('平均速度',speedText(s.mean)),metricLine('峰值速度',speedText(s.peak)),
      metricLine('最近速度',recent),chart,metricLine('缓存命中',percent(s.cache)),
      div('spread',small('按日志时间估算吞吐'),more()),div('divider'),
      metricLine('模型用时',elapsed(s.modelMs)),metricLine('工具用时',elapsed(s.toolMs)),
      metricLine('首 Token 延迟',s.firstToken?(s.firstToken/1000).toFixed(1)+' 秒':'—')]
  }
  function quotaBlock() {
    const group=div('quotas')
    const windows=[...new Set([300,10080,...(data.limits||[]).map(w=>w.mins)])]
    for (const n of windows) {
      const w=quota(n)
      const caption=n===10080?'周额度':n===300?'5 小时':n+' 分钟'
      const left=remaining(w)
      const detail=left==null?w?.expired?'快照已过期':'暂无数据':w.reset?dt(w.reset):'重置时间未知'
      const item=div('quota',ring(left,n===10080),div('flex',bold(caption),div('sub',detail)))
      item.title=w?'采集于 '+dt(w.timestamp)+' · '+(w.reset?'重置时间 '+dt(w.reset):'未提供重置时间'):'当前没有该窗口的快照'
      group.append(item)
    }
    const sync=btn('刷新',()=>send('refresh'),'mini green','sync','通过 Codex 查询当前账号额度')
    sync.disabled=!!data.busy
    return section(label('剩余额度',sync),group,txt('卡片时间为本地重置时间，横线表示暂无有效快照。','sub'))
  }
  function usageView() {
    const s=data.stats
    if (!s) return []
    const periods=div('picker')
    for (const [n,title] of [[1,'今天'],[7,'7 天'],[30,'30 天'],[0,'全部']]) {
      periods.append(btn(title,()=>{days=n;refresh()},days===n?'active':''))
    }
    const totals=div('stats',metric('Token 合计',num(s.total),countText(s.total)),metric('请求数',countText(s.requests)),
      metric('缓存命中',pct(ratio(s)),'缓存输入 Token / 输入 Token'))
    const chart=div('chart')
    const peak=Math.max(...s.series.map(d=>d.total),1)
    for (const d of s.series) {
      const bar=div('bar')
      bar.style.height=100*d.total/peak+'%'
      const col=div('slot',bar)
      col.title=short(d.time)+' · '+countText(d.total)+' tokens'
      chart.append(col)
    }
    const axis=div('axis spread',short(s.series[0].time),days===0?'近 30 天走势':'每日 Token','今天')
    const stats=section(label('本机用量',periods),totals,days!==1&&chart,days!==1&&axis,
      txt('输入 '+num(s.input)+'  ·  含缓存 '+num(s.cached)+'  ·  输出 '+num(s.output),'sub'))
    const models=section(label('模型分布',small('按 Token 统计')))
    if (!s.models.length) models.append(div('empty','此时段暂无请求记录'))
    for (const m of s.models) {
      models.append(keyed(div('model',between(span('truncate',m.name),bold(num(m.total))),track(m.total/s.total),
        div('sub spread',m.requests+' 次请求 · 命中 '+pct(ratio(m)),pct(m.total/s.total))),'model-'+m.name))
    }
    const recent=section(label('最近请求',small('不受时段筛选影响')))
    const duplicates=new Map()
    for (const item of data.recent) {
      const base=item.id+'-'+item.time
      const index=duplicates.get(base)||0
      duplicates.set(base,index+1)
      recent.append(keyed(btn(div('',between(span('truncate',item.model||'未标注'),bold(num(item.total))),
        div('sub spread',dt(item.time),'缓存 '+pct(ratio(item)))),()=>switchTab('thread',item.id),'item'),base+'-'+index))
    }
    return [quotaBlock(),stats,models,recent]
  }
  function pagination(start,limit,total,change) {
    const prev=btn('上一页',()=>change(Math.max(0,start-limit)),'outline mini','back')
    const next=btn('下一页',()=>change(start+limit),'outline mini','next')
    prev.disabled=!start
    next.disabled=start+limit>=total
    return div('spread',prev,small(Math.floor(start/limit)+1+' / '+Math.ceil(total/limit)),next)
  }
  function toggle(name,on,fn) {
    const b=btn(span('flex',name),fn,'switchrow')
    b.firstChild.style.textAlign='left'
    b.append(span('toggle'))
    b.setAttribute('role','switch')
    b.setAttribute('aria-checked',String(on))
    return b
  }
  function sessionView() {
    const list=div('')
    const top=between(small((data.total||0)+' 个会话'),btn((archived?'✓ ':'')+'包括归档',()=>{archived=!archived;offset=0;refresh()},'mini '+(archived?'green':'')))
    top.style.marginTop='10px'
    if (!data.matches?.length) list.append(div('empty',data.state?.scanning?'正在建立会话索引…':'没有匹配的会话'))
    for (const t of data.matches||[]) {
      const m=t.match
      const info=div('',between(el('b','truncate',t.title),small(dt(t.updated))),
        div('sub spread',span('truncate',t.project || t.model || '本地'),span(t.status==='inProgress'?'green':'',t.archived?'已归档':status(t.status))))
      if (m?.text) info.append(txt(({command:'命令',user:'我',assistant:'Codex'}[m.kind]||'')+' · '+m.text,'small'))
      list.append(keyed(btn(info,()=>switchTab('thread',t.id,m),'item'),t.id))
    }
    if (data.total>24) list.append(section(pagination(offset,24,data.total,n=>{offset=n;content.scrollTop=0;refresh()})))
    return [top,list]
  }
  function threadView() {
    const t=data.thread
    if (!t) return [section(label('会话进度'),txt(data.state?.scanning?'正在加载本地历史…':'尚未识别当前会话。可以从列表中选择一条，固定到输入框上方。','muted'),
      btn('选择本地会话',()=>switchTab('sessions'),'outline','list'))]
    const selected=t.id===tracking
    const go=btn('打开',()=>{if (!route) tracking=t.id;send('open',{id:t.id})},'outline','open')
    const pin=btn(selected?'取消固定':'固定到指标栏',()=>{tracking=selected?null:t.id;refresh()},'outline '+(selected?'green':''))
    const save=btn('导出 MD',()=>send('export',{id:t.id}),'outline','save','只导出可见消息至下载目录')
    const intro=section(label(span('truncate',t.title),btn('列表',()=>switchTab('sessions'),'mini','list')),
      div('sub truncate',[t.project,t.model,dt(t.updated)].filter(Boolean).join('  ·  ')),txt('', 'sub'),row(go,pin,save))
    if (options.vscode) intro.append(btn('源代码管理',()=>send('scm'),'green mini','open'))
    const used=occupancy(t.context)
    const ctx=section(label('最近上下文估算',bold(pct(used))),track(used),
      div('sub spread',t.context?num(t.context.tokens)+' / '+(t.context.capacity?num(t.context.capacity):'—'):'暂无快照','压缩 '+t.compactions+' 次 · 累计 '+num(t.total)))
    const timing=t.start?duration((t.end||Date.now())-t.start):'—'
    const progress=section(label('最近一轮',span(t.status==='inProgress'?'green':'muted',status(t.status)+'  ·  '+timing)),
      div('sub','工具 '+t.tools+' 次  ·  子任务活动 '+t.agents+' 次'+(t.lastTool?'  ·  '+t.lastTool:'')))
    if (t.plan.length) {
      const n=t.plan.filter(p=>p.status==='completed').length
      progress.append(txt('步骤 '+n+' / '+t.plan.length,'small'),track(n/t.plan.length))
      for (const p of t.plan) {
        const done=p.status==='completed', running=['in_progress','inProgress'].includes(p.status)
        progress.append(div('activity row',span(done||running?'green':'muted',done?'✓':running?'◉':'○'),span('',p.step)))
      }
    }
    if (t.progress) progress.append(div('block small',t.progress))
    if (t.status==='inProgress') progress.append(txt('运行状态来自本地日志，最近更新于 '+dt(t.updated),'sub'))
    const turns=section(label('对话轮次',small(t.count+' 轮 · 从新到旧')))
    for (const clip of t.clips) {
      const box=div('turn'+(focusTurn===clip.id?' focus':''))
      const can=clip.status==='completed' && !!clip.id && !data.busy
      const fork=btn('从这里分支',()=>{confirming=clip.id;refresh()},'mini outline','fork')
      fork.disabled=!can
      const actions=div('btns',can?fork:small(status(clip.status)))
      if (options.vscode && clip.id) actions.prepend(btn('本轮补丁',()=>send('changes',{id:t.id,turnId:clip.id}),'mini outline','open'))
      box.append(between(small('第 '+clip.index+' 轮  ·  '+dt(clip.time)),actions),
        txt(clip.prompt || '未记录用户文本'),clip.reply&&txt(clip.reply,'muted') || '')
      if (confirming && confirming===clip.id) {
        box.append(div('block',txt('将复制到本轮结束为止的会话记录，原会话保留。'),
          row(btn('确认创建',()=>send('fork',{id:t.id,turnId:clip.id}),'primary mini'),btn('取消',()=>{confirming=null;refresh()},'mini'))))
      }
      turns.append(keyed(box,clip.id || 'turn-'+clip.index))
    }
    if (t.count>16) turns.append(pagination(t.page*16,16,t.count,n=>{page=n/16;refresh();content.scrollTop=0}))
    return [intro,ctx,progress,turns]
  }
  function styleView() {
    const palettes=div('palettes')
    function change(patch) {send('settings',{value:{...settings,...patch}})}
    for (const [theme,title,color] of [['system','跟随应用','#8f999f'],['spruce','松绿','#19836b'],['paper','暖纸','#ddbe8d'],['night','夜航','#20385b']]) {
      const swatch=span('swatch')
      swatch.style.background=color
      const choice=btn(title,()=>change({theme}),theme===settings.theme?'active':'')
      choice.prepend(swatch);palettes.append(choice)
    }
    const controls=section(label('聊天界面'))
    for (const [key,name] of [['bar','输入框底栏显示指标'],['compact',options.vscode?'统计面板紧凑排版':'紧凑排版'],['bubbles','用户消息气泡着色']]) {
      controls.append(toggle(name,settings[key],()=>change({[key]:!settings[key]})))
    }
    controls.append(txt('按 Alt + Shift + P 打开或关闭面板。关闭指标栏后仍可使用快捷键。','sub'))
    return [section(label('主题'),palettes,txt('主题作用于面板和可识别的聊天区域。','sub')),controls,
      section(label('统计口径'),txt('上下文按最近一次请求的 Token 总量估算。缓存为缓存输入占全部输入的比例。','muted'),
        txt('统计来自本机各项目、归档和子会话的记录，可能包含其他本地账号。额度使用最近的有效快照，可在用量页主动刷新。','muted')),
      section(label('本地数据'),txt('不记录搜索词，不保存会话副本。导出会将可见消息写入 ~/Downloads/Codex-Powertools/，分享前请检查敏感内容。','muted'),
        btn('恢复默认外观',()=>change({bar:true,theme:'system',bubbles:true,compact:false}),'outline'))]
  }
  function keyboard(event) {
    if (event.key==='Escape' && peek) {event.preventDefault();event.stopPropagation();dismiss();return}
    if (event.altKey && event.shiftKey && event.code==='KeyP') {
      event.preventDefault();event.stopPropagation();show(!open)
    } else if (open && event.key==='Escape') {
      event.preventDefault();event.stopPropagation();show(false)
    }
  }
  function drawPanel() {
    const s=data.state
    if (!s) return
    const stamp=JSON.stringify([tab,days,offset,query,archived,page,tracking,confirming,focusTurn,data.busy,
      tab==='usage' ? [data.stats,data.limits,data.recent] : tab==='sessions' ? [data.matches,data.total,s.scanning] :
      tab==='thread' ? [data.thread,s.scanning,data.thread?.status==='inProgress' && Math.floor(Date.now()/1000)] : settings])
    if (stamp!==previousPanel) {
      previousPanel=stamp
      updateList(content,({usage:usageView,sessions:sessionView,thread:threadView,style:styleView}[tab])())
      if (focusTurn && data.thread) {
        const hit=content.querySelector('.turn.focus')
        if (hit) content.scrollTop+=hit.getBoundingClientRect().top-content.getBoundingClientRect().top-(content.clientHeight-hit.offsetHeight)/2
        focusTurn=null
      }
    }
    sync(footer,[span('',s.scanning?'正在索引 '+s.done+' / '+s.total:s.errors?'部分日志读取失败':data.focused?'本地 · 当前会话':'本地 · '+data.count+' 个会话'),
      span('',tracking?'已固定会话':'Alt + Shift + P')])
  }
  let frame=0
  function reposition() {
    if (!frame) frame=requestAnimationFrame(()=>{frame=0;if(!document.hidden) place()})
  }
  function visibilityChanged() {
    if (document.hidden) dock.suspend()
    else place()
  }
  const observer=options.vscode ? new ResizeObserver(reposition) : null
  const navigation=new MutationObserver(records=>{
    if (!editor?.isConnected || (observedPortal && !observedPortal.isConnected) || records.some(r=>r.type==='attributes')) {
      nextHintsAt=0
      reposition()
    }
  })
  window.addEventListener('keydown',keyboard,true)
  window.addEventListener('resize',reposition)
  if (!options.vscode) {
    window.addEventListener('hashchange',reposition)
    window.addEventListener('popstate',reposition)
  }
  if (dock) document.addEventListener('visibilitychange',visibilityChanged)
  globalThis.__powertools={
    poll() {
      if (open && tab==='thread' && data.thread?.status==='inProgress') {
        const sec=Math.floor(Date.now()/1000)
        if (globalThis.__powertools.second!==sec) {globalThis.__powertools.second=sec; refresh()}
      }
      updateTheme()
      place()
      const id=requestedId()
      const fixed=!!(tracking || (open && tab==='thread' && picked))
      const view={id,fixed,candidates:fixed?[]:hints,open,detail:!!peek,tab,days,query:open&&tab==='sessions'?query:'',page,offset,archived,token}
      const outbound=command;command=null
      return {view,command:outbound,health:{rail:!rail.hidden,editor:!!editor?.isConnected,home,
        area:!!area?.isConnected,route:!!route,drawer:open,position:rail.dataset.position,peek,
        choices:hints.length,slot:slotInfo,fields:options.vscode?undefined:document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]').length}}
    },
    update(next,version) {
      if (!editor?.isConnected || (dock && (document.hidden || needsEditor()))) place()
      else checkPage()
      const id=requestedId()
      if (version!==token || (id && next.active && next.active!==id)) return false
      data=next
      rememberReadings(next)
      settings=next.settings
      updateTheme()
      renderRail()
      if (open || peek) deferPaint()
      if (next.notice) {
        toast(next.notice.message,next.notice.error)
        if (next.notice.forkId) switchTab('thread',next.notice.forkId)
      }
      if (options.vscode) reposition()
      else place()
      return true
    },
    destroy() {
      dock?.reset()
      host.remove()
      dismiss();window.removeEventListener('pointerdown',onOutside,true)
      window.removeEventListener('keydown',keyboard,true)
      window.removeEventListener('resize',reposition)
      window.removeEventListener('hashchange',reposition)
      window.removeEventListener('popstate',reposition)
      if (dock) document.removeEventListener('visibilitychange',visibilityChanged)
      clearTimeout(paintTimer)
      observer?.disconnect()
      navigation?.disconnect()
      cancelAnimationFrame(frame)
      document.adoptedStyleSheets=document.adoptedStyleSheets.filter(s=>s!==native)
      for (const k of ['bar','theme','compact','bubbles','drawer']) doc.removeAttribute('data-cpt-'+k)
      editor?.removeAttribute('data-cpt-editor');box?.removeAttribute('data-cpt-composer');area?.removeAttribute('data-cpt-conversation')
      clearTimeout(noticeTimer)
      delete globalThis.__powertools
    }
  }
}
