import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
export const id='0198f904-6060-7111-b111-dddddddddddd'
export const turn1='0198f904-6070-7111-b111-dddddddddddd'
export const turn2='0198f904-6090-7111-b111-dddddddddddd'
export function fixture(dir,now=Date.now(),finished=true) {
  const date=new Date(now-240000)
  const start=date.toISOString()
  const path=join(dir,'sessions',...start.slice(0,10).split('-'))
  mkdirSync(path,{recursive:true})
  const file=join(path,'rollout-'+start.slice(0,19).replaceAll(':','-')+'-'+id+'.jsonl')
  const lines=[]
  const add=(type,payload)=>lines.push({timestamp:new Date(date.getTime()+lines.length*1000).toISOString(),type,payload})
  add('session_meta',{id,timestamp:start,cwd:dir,originator:'codex_cli_rs',cli_version:'0.177.4',source:'cli',
    model_provider:'openai',base_instructions:{text:'Test'}})
  function turn(turn_id,text,answer,n) {
    add('event_msg',{type:'task_started',turn_id,model_context_window:200000})
    add('response_item',{type:'message',role:'user',content:[{type:'input_text',text}]})
    add('event_msg',{type:'user_message',message:text,images:[],text_elements:[]})
    add('turn_context',{turn_id,cwd:dir,model:'gpt-test',approval_policy:'on-request',sandbox_policy:{type:'read-only'},summary:'auto'})
    add('response_item',{type:'function_call',name:'update_plan',call_id:'plan'+n,arguments:JSON.stringify({plan:[
      {step:'检查日志和数据范围',status:'completed'},{step:'运行回归测试',status:n===1||finished?'completed':'in_progress'}]})})
    add('response_item',{type:'function_call',name:'exec_command',call_id:'cmd'+n,arguments:'{"cmd":"pytest -q --disable-warnings"}'})
    add('response_item',{type:'function_call_output',call_id:'cmd'+n,output:'HIDDEN_RESULT'})
    add('event_msg',{type:'agent_message',message:answer,phase:'final_answer'})
    add('response_item',{type:'message',role:'assistant',content:[{type:'output_text',text:answer}]})
    const usage={input_tokens:9500*n,cached_input_tokens:7600*n,output_tokens:500*n,reasoning_output_tokens:0,total_tokens:10000*n}
    add('token_usage_record',{thread_id:id,turn_id,response_id:'resp'+n,model:n===1?'gpt-test':'gpt-test-mini',usage})
    const token={type:'token_count',info:{model_context_window:200000,last_token_usage:usage,total_token_usage:{...usage,total_tokens:n===2?30000:10000}},
      rate_limits:{limit_id:'codex',primary:{window_minutes:300,used_percent:22,resets_at:Math.floor(now/1000)+3800},
        secondary:{window_minutes:10080,used_percent:43,resets_at:Math.floor(now/1000)+257000}}}
    add('event_msg',token);add('event_msg',token)
    if (n===1 || finished) add('event_msg',{type:'task_complete',turn_id,last_agent_message:answer})
  }
  turn(turn1,'检查数据读取逻辑','已检查输入。```js\nconst checkCount = 12\n```',1)
  turn(turn2,'运行回归测试','第二轮结果',2)
  writeFileSync(file,lines.map(x=>JSON.stringify(x)+'\n').join(''))
  return {file,lines}
}
