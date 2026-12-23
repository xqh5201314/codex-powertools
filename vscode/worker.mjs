import {parentPort,workerData} from 'node:worker_threads'
import {service} from './service.mjs'

const backend=service(workerData)
parentPort.on('message',async ({key,seq,bridge,scene,dispose})=>{
  if (dispose) {backend.dispose(key);return}
  try {parentPort.postMessage({key,seq,bridge,...await backend.answer(key,scene)})}
  catch {parentPort.postMessage({key,seq,bridge,failed:true})}
})

