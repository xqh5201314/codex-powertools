#!/usr/bin/env python3
"""Run the shipped installer against isolated target registrations on the build host."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile
from build import OUT
from install import active, extension_info, HOST, MODULE, maintain
from test_install import sample
from test_update import NODE

CHECK=r"""
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {run}=require('./extension/installer.cjs')
const [dir,platform,arch]=process.argv.slice(2)
const data=path.join(path.dirname(dir),'backups 测试')
const doIt=mode=>run({dir,data,mode,platform,arch})
assert.equal(doIt('check').changed,false)
assert.equal(doIt('install').changed,true)
assert.equal(doIt('auto').changed,false)
assert.match(doIt('check').text,/文件校验通过/)
const reg=JSON.parse(fs.readFileSync(path.join(dir,'extensions.json')))
const f=path.join(dir,reg[0].relativeLocation,'out/extension.js')
const orig=fs.readFileSync(f)
fs.appendFileSync(f,'// custom edit')
assert.throws(()=>doIt('auto'),/其他程序修改/)
assert.throws(()=>doIt('restore'),/其他程序修改/)
fs.writeFileSync(f,orig)
assert.equal(doIt('restore').changed,true)
"""
if __name__=='__main__':
    source=active()
    version=extension_info(source)
    with tempfile.TemporaryDirectory(prefix='powertools-path-') as tmp:
        home=Path(tmp)
        with ZipFile(OUT) as archive:
            for member in archive.namelist():
                assert b'/home/' not in archive.read(member),member
            archive.extractall(home)
        (home/'check.cjs').write_text(CHECK)
        for system in ['win32','darwin','linux']:
            for arch in ['x64','arm64']:
                name='openai.chatgpt-'+version+'-'+system+'-'+arch
                plugins=home/('test 用户 '+system+arch)/'extensions'
                plugins.mkdir(parents=True)
                folder=plugins/name
                ui=sample(folder,source)
                original={n:(folder/n).read_bytes() for n in [HOST,ui]}
                reg=[dict(identifier=dict(id='openai.chatgpt'),version=version,relativeLocation=name)]
                (plugins/'extensions.json').write_text(json.dumps(reg))
                subprocess.run([NODE,'--disable-warning=ExperimentalWarning','check.cjs',plugins,system,arch],
                               check=True,cwd=home,env={'HOME':str(home),'PATH':'/usr/bin:/bin'})
                assert not (folder/MODULE).exists()
                assert all((folder/n).read_bytes()==v for n,v in original.items())
                print('PASS registration, install, conflict, restore:',system,arch)
        # Compare the assembled modules and injection against our Linux integration test.
        maintain(folder,home/'linux-fixture','install')
        payload=home/'extension/payload'
        for f in payload.rglob('*'):
            if f.is_file():
                assert f.read_bytes()==(folder/f.relative_to(payload)).read_bytes()
        stable=home/'linux-fixture'/('openai.chatgpt-'+version)
        check="""const {inject}=require('./extension/installer.cjs'),fs=require('node:fs')
const [dir,backup,ui]=process.argv.slice(1)
const files=['out/extension.js',ui]
const text=inject(...files.map(n=>fs.readFileSync(backup+'/'+n,'utf8')))
for (const i of [0,1]) if(text[i]!==fs.readFileSync(dir+'/'+files[i],'utf8'))throw Error('hook mismatch')"""
        subprocess.run([NODE,'-e',check,folder,stable,ui],cwd=home,check=True)
        print('PASS VSIX modules and entry points match the VS Code fixture.')
