import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {fixture,id,turn1,turn2} from '../tests/fixture.mjs'
import {parseView,resolveView,service,turnPatch} from './service.mjs'

function temp(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cpt-vscode-backend-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}))
  fixture(root)
  return root
}
const selected={id,open:true,tab:'thread',token:3}
const settings={theme:'system',bar:true,compact:false,bubbles:true}
function addPatch(root) {
  const db=new DatabaseSync(path.join(root,'thread_history_1.sqlite'))
  db.exec('CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,item_type TEXT,item_json TEXT)')
  const put=db.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)')
  for (const [turn, status, diff] of [[turn1,'completed','@@ -1 +1 @@\n-return 1\n+return 2'],
    [turn1,'failed','failed'],[turn2,'completed','different']]) {
    put.run(id,turn,0,'fileChange',JSON.stringify({status,changes:[{path:'calc.py',kind:{type:'update'},diff}]}))
  }
  db.close()
}
test('imports only completed patch content from the exact thread and turn',t=>{
  const root=temp(t);addPatch(root)
  assert.equal(turnPatch(root,id,turn1),'--- calc.py\n+++ calc.py\n@@ -1 +1 @@\n-return 1\n+return 2')
  assert.equal(turnPatch(root,turn2,turn1),'')
  assert.throws(()=>turnPatch(root,'../other',turn1))
})
test('never falls back to a live or sole workspace thread on the home page', async t=>{
  const root=temp(t)
  const s=service({root,settings,roots:[root]});await s.refresh()
  const view=parseView({})
  assert.equal(resolveView(s.store,view,[root]).id,null)
  assert.equal(resolveView(s.store,view,[root+'-else']).id,null)
  s.store.entries.set(turn1,{...s.store.get(id),id:turn1,turns:[]})
  assert.equal(resolveView(s.store,view,[root]).id,null)
  assert.equal(resolveView(s.store,parseView({candidates:[turn2]}),[root]).id,id)
  assert.equal(resolveView(s.store,parseView({id:turn1,fixed:true}),[root]).id,turn1)
  assert.equal(resolveView(s.store,parseView({id:turn2}),[root]).id,turn2)
})
test('route UI actions only for selected thread; no patch data in webview statistics',async t=>{
  const root=temp(t);addPatch(root)
  const s=service({root,settings});await s.refresh()
  const {data,action}=await s.answer(1,{view:selected,command:{type:'changes',id,turnId:turn1}})
  assert.equal(data.thread.count,2)
  assert.equal(data.live.requests,2)
  assert.equal(action.editor,'patch')
  assert.ok(!JSON.stringify(data).includes('return 2'))
  const wrong=await s.answer(1,{view:selected,command:{type:'changes',id:turn2,turnId:turn1}})
  assert.ok(wrong.data.notice.error)
  const result=await s.answer(1,{view:selected,command:{type:'open',id}})
  assert.deepEqual(result.action,{editor:'thread',id})
  const query=await s.answer(1,{view:{...selected,tab:'sessions',query:'pytest'}})
  assert.equal(query.data.total,1)
  assert.equal((await s.answer(2,{view:{id,open:false}})).data.thread,undefined)
})
test('worker replies with stats, then sends only deltas to the correct VS Code view',async t=>{
  const root=temp(t)
  const worker=new Worker(new URL('./worker.mjs',import.meta.url),{workerData:{root,settings,roots:[root]}})
  t.after(()=>worker.terminate())
  async function send(key,seq) {
    const next=once(worker,'message')
    worker.postMessage({key,seq,scene:{view:selected}})
    return (await next)[0]
  }
  let msg=await send(8,1)
  for (let n=0;n<10 && !msg.data?.live;n++) {
    await new Promise(r=>setTimeout(r,50))
    msg=await send(8,n+2)
  }
  assert.equal(msg.data.live.requests,2)
  assert.equal(msg.data.active,id)
  assert.equal(msg.data.context.tokens,20000)
  assert.equal((await send(8,20)).unchanged,true)
  assert.equal((await send(9,1)).data.active,id)
})

test('inline metrics read a bounded tail of only the active thread; opening details loads its full totals',async t=>{
  const root=temp(t),{file}=fixture(root)
  const text=fs.readFileSync(file,'utf8')
  const big=JSON.stringify({type:'irrelevant',payload:{text:'*'.repeat(3*1024*1024)}})+'\n'
  fs.writeFileSync(file,JSON.stringify({type:'compacted',payload:{}})+'\n'+big+text)
  const unrelated=file.replace(id,turn2)
  fs.writeFileSync(unrelated,text.replaceAll(id,turn2))
  const s=service({root,settings})
  const first=await s.answer(1,{view:{id,open:false}})
  assert.equal(first.data.partial,true)
  assert.equal(first.data.live.compactions,0)
  assert.equal(first.data.context.tokens,20000)
  assert.equal(first.data.live.requests,2)
  assert.equal(s.store.entries.size,1)
  await s.answer(1,{view:{id,open:false,detail:true}})
  if (s.store.live) await s.store.live
  const full=await s.answer(1,{view:{id,open:false,detail:true}})
  assert.equal(full.data.live.compactions,1)
  assert.ok(!full.data.partial)
  assert.equal(s.store.entries.size,1)
  const home=await s.answer(1,{view:{open:false}})
  assert.ok(!home.data.active && !home.data.live && !home.data.context)
  assert.equal(s.store.entries.size,1)
  await s.refresh()
  assert.equal(s.store.entries.size,2)
})
test('can cold-start on transcript turn IDs without workspace inference',async t=>{
  const root=temp(t)
  const db=new DatabaseSync(path.join(root,'thread_history_1.sqlite'))
  db.exec('CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT)')
  db.prepare('INSERT INTO thread_turns VALUES (?,?)').run(id,turn1)
  db.close()
  const s=service({root,settings})
  const first=await s.answer(1,{view:{candidates:[turn1],open:false}})
  assert.equal(first.data.active,id)
  assert.equal(first.data.context.tokens,20000)
})
