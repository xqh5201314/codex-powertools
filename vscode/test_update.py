#!/usr/bin/env python3
"""Exercise the packaged watcher with a temporary registry and a simulated VS Code API."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile
from build import OUT
from install import VSC, HOST, MARK, MODULE, extension_info
from test_install import sample

NODE=Path.home()/'.local/opt/chatgpt/usr/lib/chatgpt/resources/node'
SIMULATE=r"""
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path')
const home=require('node:os').homedir(), dir=path.join(home,'.vscode/extensions')
const versions=JSON.parse(fs.readFileSync(path.join(home,'versions.json')))
let enabled=true
const command={}, subscriptions=[], messages=[], errors=[], events=[]
const dummy={dispose(){}}
const vscode={
  workspace:{isTrusted:true,getConfiguration:()=>({get:()=>enabled,update:async(k,v)=>{enabled=v}}),
    onDidChangeConfiguration:()=>dummy},
  ConfigurationTarget:{Global:1},
  window:{
    createOutputChannel:()=>({...dummy,appendLine:s=>console.log(s)}),
    showInformationMessage:async s=>{messages.push(s)},
    showWarningMessage:async s=>{errors.push(s)}
  },
  extensions:{onDidChange:f=>{events.push(f);return dummy}},
  commands:{registerCommand:(k,f)=>{command[k]=f;return dummy},executeCommand:()=>assert.fail('automatic reload')}
}
require.cache[require.resolve('vscode')].exports=vscode
const adapter=require('./extension/extension.cjs')
const register=i=>{
  fs.writeFileSync(path.join(dir,'tmp.json'),JSON.stringify([versions[i]]))
  fs.renameSync(path.join(dir,'tmp.json'),path.join(dir,'extensions.json'))
}
const patched=i=>fs.readFileSync(path.join(dir,versions[i].relativeLocation,'out/extension.js'),'utf8')
  .includes('/* codex-powertools-local-v1 */')
const pause=ms=>new Promise(res=>setTimeout(res,ms))
async function waitFor(fn) {
  for(let i=0;i<90;i++) {if(fn())return;await pause(100)}
  throw Error('watcher timeout '+JSON.stringify(errors))
}
async function main() {
  register(0)
  for(let n=0;n<2;n++)adapter.activate({extensionPath:path.join(home,'extension'),subscriptions})
  await waitFor(()=>patched(0) && messages.length===1)
  register(1)
  // Only the registry changes. VS Code has not yet announced the upgrade.
  await waitFor(()=>patched(1) && messages.length===2)
  assert(patched(0))
  register(2)
  events.forEach(fn=>fn())
  await waitFor(()=>errors.length>0)
  assert(!patched(2))
  register(1)
  await command['codexPowertools.restore']()
  assert(!enabled && !patched(1))
  events.forEach(fn=>fn())
  await pause(2000)
  assert(!patched(1))
  console.log('PASS startup, concurrent windows, registry-only upgrade, incompatible version, restore, auto-off.')
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>subscriptions.forEach(s=>s.dispose()))
"""
if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='codex-vsc-update-') as tmp:
        home=Path(tmp)
        with ZipFile(OUT) as vsix:
            vsix.extractall(home)
        code=home/'node_modules/vscode'
        code.mkdir(parents=True)
        (code/'index.js').write_text('module.exports={}')
        registry=home/'.vscode/extensions'
        registry.mkdir(parents=True)
        examples=sorted(VSC.glob('openai.chatgpt-*-linux-x64'))
        entries=[]
        originals=[]
        for i,source in enumerate([examples[0],examples[-1],examples[-1]]):
            version=extension_info(source) if i<2 else '99.0.1'
            # VS Code can remove older installations on restart. Simulate
            # the old registration in the temporary profile in that case.
            if i==0 and len(examples)==1:
                version='0.0.1'
            folder=registry/('openai.chatgpt-'+version+'-linux-x64')
            bundle=sample(folder,source)
            if version!=extension_info(source):
                pkg=folder/'package.json'
                pkg.write_text(json.dumps(dict(json.loads(pkg.read_text()),version=version)))
            if i==2:
                host=folder/HOST
                host.write_bytes(host.read_bytes().replace(b'async initializeWebview(',b'async unknownInitializer('))
            originals.append({name:(folder/name).read_bytes() for name in [HOST,bundle]})
            entries.append(dict(identifier=dict(id='openai.chatgpt'),version=version,relativeLocation=folder.name))
        (home/'versions.json').write_text(json.dumps(entries))
        (home/'test.cjs').write_text(SIMULATE.replace("require.cache[","require('vscode'); require.cache["))
        env={'HOME':str(home),'XDG_DATA_HOME':str(home/'.local/share'),'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'}
        subprocess.run([NODE,home/'test.cjs'],cwd=home,env=env,check=True,timeout=40)
        for i,e in enumerate(entries):
            backup=home/'.local/share/codex-powertools-vscode/backups'/('openai.chatgpt-'+e['version'])
            folder=registry/e['relativeLocation']
            assert backup.exists()==(i!=2)
            if i<2:
                for name,data in originals[i].items():
                    assert (backup/name).read_bytes()==data
            if i>0:
                assert not (folder/MODULE).exists()
                for name,data in originals[i].items():
                    assert (folder/name).read_bytes()==data
        print('Backups isolated by version and identical to original files.')
