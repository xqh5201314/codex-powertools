import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync,appendFileSync,statSync,renameSync,existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {zstdCompressSync} from 'node:zlib'
import {record,ingest,points,windows,chooseWindows,aggregate,readLog} from '../lib/metrics.mjs'
import {LocalStore,markdown,exportThread} from '../lib/store.mjs'
import {appPage} from '../lib/pipe.mjs'
import {forkThread,prefs} from '../lib/actions.mjs'
import {fixture,id,turn1,turn2} from './fixture.mjs'

function temp(t) {
  const root=mkdtempSync(join(tmpdir(),'cpt-unit-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}))
  return root
}
test('new and repeated old counters, totals, task status, and cache',async t=>{
  const root=temp(t);fixture(root,Date.now(),false)
  const store=new LocalStore(root)
  await store.refresh()
  const data=store.view({id,open:true,tab:'usage',days:0})
  assert.deepEqual([data.count,data.stats.requests,data.stats.total,data.stats.cached],[1,2,30000,22800])
  assert.equal(data.stats.models.length,2)
  assert.equal(data.cache,.8)
  assert.equal(data.context.tokens,20000)
  assert.equal(data.status,'inProgress')
  const item=store.view({id,open:true,tab:'thread'}).thread
  assert.equal(item.tools,2)
  assert.equal(item.plan[1].status,'in_progress')
  assert.equal(item.count,2)
  await store.refresh()
  assert.equal(store.revision,1)
  assert.throws(()=>store.get('../not-allowed'))
})
test('preview retains the latest samples during sends, large attachments and partial writes',async t=>{
  const root=temp(t),{file}=fixture(root)
  const s=new LocalStore(root)
  const row=payload=>JSON.stringify({type:'event_msg',timestamp:new Date().toISOString(),payload})+'\n'
  const append=payload=>appendFileSync(file,row(payload))
  async function preview(store=s) {
    await store.refresh(id,{focused:true,preview:true})
    assert.equal(store.state.errors,0)
    return store.view({id})
  }
  const before=await preview()
  assert.equal(before.context.tokens,20000)
  assert.equal(before.live.speed,1000/3)
  const unchanged=data=>{
    assert.equal(data.status,'inProgress')
    assert.deepEqual(data.context,before.context)
    assert.equal(data.live.speed,before.live.speed)
    assert.equal(data.live.requests,2)
  }
  append({type:'task_started',turn_id:'0198f904-6012-7111-b111-eeeeeeeeeeee',model_context_window:200000})
  append({type:'user_message',message:'next'})
  append({type:'token_count',info:null})
  unchanged(await preview())
  append({type:'user_message',message:'image',images:['x'.repeat(3*1024*1024)]})
  unchanged(await preview())
  unchanged(await preview(new LocalStore(root)))
  append({type:'context_compacted'})
  const reset=await preview()
  assert.equal(reset.contextReset,true)
  assert.equal(reset.context,null)
  assert.equal(reset.live.speed,before.live.speed)
  const next=row({type:'token_count',info:{last_token_usage:{total_tokens:24000},model_context_window:200000}})
  appendFileSync(file,next.slice(0,-2))
  assert.equal((await preview()).context,null)
  appendFileSync(file,next.slice(-2))
  const updated=await preview()
  assert.ok(!updated.contextReset)
  assert.equal(updated.context.tokens,24000)
})
test('legacy counters, compaction and replays do not double-count', t=>{
  const {lines}=fixture(temp(t))
  const entry=record(id)
  for (const l of lines) if (l.type!=='token_usage_record') ingest(entry,l)
  assert.equal(points(entry).length,2)
  assert.equal(aggregate([entry],0).total,30000)
  ingest(entry,{type:'compacted',payload:{}})
  assert.equal(entry.context,null)
  assert.equal(entry.compactions,1)
  const modern=record(id)
  for (const l of lines) {ingest(modern,l);if(l.type==='token_usage_record') ingest(modern,l)}
  assert.equal(aggregate([modern,modern],0).requests,2)
})
test('foreign quota buckets, reversed windows, stale readings and unavailable values',()=>{
  const time=Date.now()
  const fresh={limitId:'codex',primary:{windowDurationMins:10080,usedPercent:0,resetsAt:time/1000+250}}
  assert.equal(windows({...fresh,limitId:'non-codex'},time).length,0)
  const a=windows(fresh,time)
  const b=windows({primary:{used_percent:100,window_minutes:300,resets_at:time/1000-100}},time)
  assert.deepEqual(chooseWindows([...a,...b],time).map(w=>[w.mins,w.expired,w.used]),[[300,true,100],[10080,false,0]])
})
test('searches commands and code, excludes outputs, exports only visible Markdown to a private file',async t=>{
  const root=temp(t);fixture(root)
  const s=new LocalStore(root);await s.refresh()
  const search=query=>s.view({id,open:true,tab:'sessions',query})
  for(const q of ['读取逻辑','回归','CheckCount','PYTEST']) assert.equal(search(q).total,1)
  assert.equal(search('HIDDEN_RESULT').total,0)
  const exported=await exportThread(s.get(id),join(root,'exports'))
  assert.equal(statSync(exported).mode & 0o777,0o600)
  const md=readFileSync(exported,'utf8')
  assert.match(md,/const checkCount/)
  assert.doesNotMatch(md,/pytest|HIDDEN_RESULT|base_instructions/)
  assert.equal(md,markdown(s.get(id)))
})
test('zstd session, duplicate file and partially written UTF-8 row',async t=>{
  const root=temp(t),{file}=fixture(root)
  const original=readFileSync(file)
  writeFileSync(file+'.zst',zstdCompressSync(original))
  const s=new LocalStore(root);await s.refresh()
  assert.equal(s.entries.size,1)
  const extra=Buffer.from(JSON.stringify({type:'event_msg',payload:{type:'agent_message',message:'测试追加文本'}})+'\n')
  appendFileSync(file,extra.subarray(0,extra.length-9))
  await s.refresh()
  assert.doesNotMatch(markdown(s.get(id)),/测试追加/)
  appendFileSync(file,extra.subarray(extra.length-9))
  await s.refresh()
  assert.match(markdown(s.get(id)),/测试追加文本/)
  renameSync(file,file+'.disabled')
  await s.refresh()
  assert.equal(points(s.get(id)).length,2)
  assert.doesNotMatch(markdown(s.get(id)),/测试追加/)
})
test('skips binary payloads while recording large compaction events',async t=>{
  const dir=temp(t)
  const file=join(dir,'large.jsonl')
  writeFileSync(file,JSON.stringify({type:'compacted',payload:{replacement_history:'X'.repeat(9*1024*1024)}})+'\n')
  const entry=record(id)
  await readLog(entry,file,statSync(file).size)
  assert.equal(entry.compactions,1)
  assert.equal(entry.skipped,0)
})
test('read-only SQLite projections when the source log has migrated',async t=>{
  const root=temp(t)
  const db=new DatabaseSync(join(root,'state_5.sqlite'))
  db.exec(`CREATE TABLE threads (id TEXT,title TEXT,updated_at INTEGER); INSERT INTO threads VALUES ('${id}','存档',1);`)
  db.close()
  const history=new DatabaseSync(join(root,'thread_history_1.sqlite'))
  history.exec(`CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,status TEXT,started_at INTEGER,completed_at INTEGER,rollout_ordinal INTEGER);
    INSERT INTO thread_turns VALUES ('${id}','${turn1}','completed',1,2,0);
    CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_json TEXT,created_at_ms INTEGER,item_type TEXT,rollout_ordinal INTEGER);
    INSERT INTO thread_items VALUES ('${id}','${turn1}','{"type":"agentMessage","text":"历史补全"}',1,'agentMessage',1);`)
  history.close()
  const s=new LocalStore(root);await s.refresh()
  assert.match(markdown(s.get(id)),/历史补全/)
})
test('fork allows only a completed turn of the selected conversation',async t=>{
  const root=temp(t);fixture(root,Date.now(),false)
  const store=new LocalStore(root);await store.refresh()
  const thread=store.get(id)
  let calls=0
  const mock=async(method,params)=>{
    calls++;assert.equal(method,'thread/fork')
    assert.deepEqual(params,{threadId:id,lastTurnId:turn1,excludeTurns:true})
    return {thread:{id:turn2}}
  }
  await assert.rejects(forkThread(thread,turn2,mock))
  await assert.rejects(forkThread(thread,'../../bad',mock))
  assert.equal(await forkThread(thread,turn1,mock),turn2)
  assert.equal(calls,1)
})
test('restricts accepted windows and settings',()=>{
  for(const u of ['app://-/index.html#/local/'+id,'app://-/local/'+id,'app://-/']) assert.ok(appPage(u))
  for(const u of ['file:///tmp/page','https://example.org','app://evil/index.html','app://-/other','app://trusted@-/index.html']) assert.ok(!appPage(u))
  assert.deepEqual(prefs({theme:'fake',compact:true,bubbles:3,bar:'OFF'}),{theme:'system',compact:true,bubbles:true,bar:true})
})

test('Linux desktop icon opt-in, link forwarding, conflict handling and exact restore',
  {skip:!existsSync(new URL('../install.sh',import.meta.url))}, t=>{
  const home=temp(t),data=join(home,'.local/share'),dir=join(data,'codex-powertools')
  const entry=join(data,'applications/chatgpt.desktop')
  const backup=join(dir,'chatgpt.desktop.original')
  mkdirSync(join(data,'applications'),{recursive:true})
  const original=`[Desktop Entry]\nName=ChatGPT\nType=Application\nExec=${home}/.local/bin/chatgpt %U\nMimeType=x-scheme-handler/codex;\n`
  writeFileSync(entry,original)
  const env={HOME:home,PATH:'/usr/bin:/bin',CPT_APP:'/usr/bin/echo',CPT_CLI:'/usr/bin/true',CPT_NODE:'/usr/bin/echo'}
  function invoke(command,args=[],ok=true) {
    const result=spawnSync(command,args,{env,cwd:new URL('../',import.meta.url),encoding:'utf8'})
    assert.equal(result.status===0,ok,result.stderr || result.error?.message)
    return result.stdout.trim()
  }
  invoke('./install.sh')
  assert.equal(readFileSync(entry,'utf8'),original)
  invoke('./install.sh',['--chatgpt-icon'])
  const modified=readFileSync(entry,'utf8')
  assert.equal(modified,original.replace(`${home}/.local/bin/chatgpt`,`"${dir}/run" --desktop`))
  invoke('./install.sh',['--chatgpt-icon'])
  assert.equal(readFileSync(backup,'utf8'),original)
  const uri='codex://threads/'+id
  const launcher=join(dir,'run')
  assert.ok(invoke(launcher,['--desktop',uri]).endsWith('--desktop '+uri))
  invoke(launcher,['--desktop','--check'],false)
  const helperLock=join(dir,'.powertools-install')
  const updater=join(home,'.local/opt/.chatgpt-updater')
  mkdirSync(updater,{recursive:true})
  const appLock=join(updater,'in-use.lock')
  assert.equal(invoke('/usr/bin/flock',[helperLock,'/usr/bin/flock','-s',appLock,launcher,'--desktop',uri]),uri)
  const restart=invoke('/bin/bash',['-c',
    'exec 8<"$1"; flock 8; (sleep 0.25; flock -u 8) & "$2" --desktop "$3"', 'test',helperLock,launcher,uri])
  assert.ok(restart.endsWith('--desktop '+uri),'wait for a closing helper and relaunch enhanced')
  appendFileSync(entry,'# edited externally\n')
  invoke('./uninstall.sh',[],false)
  assert.equal(readFileSync(entry,'utf8'),modified+'# edited externally\n')
  writeFileSync(entry,modified)
  invoke('./uninstall.sh')
  assert.equal(readFileSync(entry,'utf8'),original)
  assert.equal(existsSync(launcher),false)
})

test('real desktop CLI forks a temporary history only through the chosen turn', {skip:!process.env.CPT_CLI}, async t=>{
  const {request}=await import('../lib/actions.mjs')
  const dir=temp(t)
  const {file}=fixture(dir)
  const initial=readFileSync(file,'utf8')
  const env={HOME:dir,CODEX_HOME:dir,LANG:'C.UTF-8',PATH:'/usr/bin:/bin'}
  const res=await request(process.env.CPT_CLI,'thread/fork',{threadId:id,lastTurnId:turn1,excludeTurns:true},env)
  assert.equal(res.thread.forkedFromId,id)
  const store=new LocalStore(dir);await store.refresh()
  const fork=store.get(res.thread.id)
  assert.equal(fork.turns.length,1)
  assert.equal(fork.turns[0].id,turn1)
  assert.doesNotMatch(markdown(fork),/第二轮结果/)
  assert.equal(readFileSync(file,'utf8'),initial)
  assert.equal(aggregate([...store.entries.values()],0).total,30000)
})

test('resolves an active UI identifier and avoids guesses for shared fork turns',async t=>{
  const dir=temp(t);fixture(dir)
  const store=new LocalStore(dir);await store.refresh()
  assert.equal(store.resolve({candidates:[id]}),id)
  assert.equal(store.resolve({candidates:[turn1]}),id)
  const forkId='0198f904-60aa-7111-b111-dddddddddddd'
  store.entries.set(forkId,{...store.get(id),id:forkId,turns:[store.get(id).turns[0]]})
  assert.equal(store.resolve({candidates:[turn1]}),undefined)
  assert.equal(store.resolve({candidates:[turn2]}),id)
  assert.equal(store.resolve({id:forkId,fixed:true,candidates:[id]}),forkId)
})

test('toolbar telemetry uses cached input, per-step rates and real time-to-first-token only',async t=>{
  const root=temp(t);const {file,lines}=fixture(root)
  lines.at(-1).payload.time_to_first_token_ms=1780
  writeFileSync(file,lines.map(r=>JSON.stringify(r)+'\n').join(''))
  const store=new LocalStore(root)
  await store.refresh()
  const {live,context}=store.view({id,open:false})
  assert.equal(live.turns,2)
  assert.equal(live.requests,2)
  assert.equal(live.firstToken,1780)
  assert.equal(live.toolMs,2000)
  assert.equal(live.modelMs,6000)
  assert.equal(live.mean,250)
  assert.equal(live.series.length,2)
  assert.equal(live.speed,1000/3)
  assert.equal(context.input-context.cached,3800)
  assert.equal(live.cache,0.8)
})
