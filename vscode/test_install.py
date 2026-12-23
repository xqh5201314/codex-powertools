#!/usr/bin/env python3
import tempfile
from pathlib import Path
from install import active, locate_bundle, maintain, HOST, MODULE, MARK, DATA, VSC, extension_info, patch
import shutil
import subprocess

def sample(folder,source=None):
    source=source or active()
    backup=DATA/'backups'/('openai.chatgpt-'+extension_info(source))
    bundle=locate_bundle(source)
    folder.mkdir()
    for item in ['package.json','webview/index.html',HOST,bundle]:
        target=folder/item
        target.parent.mkdir(parents=True,exist_ok=True)
        file=source/item
        if item in [HOST,bundle] and MARK.encode() in file.read_bytes():
            file=backup/item
        shutil.copy2(file,target)
    for path in (source/'webview/assets').glob('*.js'):
        target=folder/'webview/assets'/path.name
        if not target.exists() and path.name!=Path(MODULE).name:
            shutil.copy2(path,target)
    return bundle

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='codex-vsc-restore-') as temp:
        root=Path(temp);folder=root/'plugin'
        bundle=sample(folder)
        before={k:(folder/k).read_bytes() for k in [HOST,bundle]}
        change=lambda mode:maintain(folder,root/'backup',mode)
        print(change('check'))
        assert not (root/'backup').exists()
        print(change('install'))
        node=Path.home()/'.local/opt/chatgpt/usr/lib/chatgpt/resources/node'
        for f in [HOST,bundle,MODULE]:
            text=(folder/f).read_bytes()
            assert text.count(MARK.encode())==1
            subprocess.run([node,'--input-type=commonjs' if f==HOST else '--input-type=module','--check'],input=text,check=True)
        assert (folder/bundle).read_bytes().count(b'acquireVsCodeApi()')==1
        print(change('install'))
        installed=(folder/HOST).read_bytes()
        (folder/HOST).write_bytes(installed+b'\n// user edit')
        try:
            change('restore')
            raise AssertionError('modified file was overwritten')
        except ValueError:
            pass
        (folder/HOST).write_bytes(installed)
        print(change('restore'))
        assert before=={k:(folder/k).read_bytes() for k in before}
        assert not (folder/MODULE).exists()
        print('Original host and renderer restored byte for byte.')
        for source in sorted(VSC.glob('openai.chatgpt-*-linux-x64')):
            folder=root/source.name
            bundle=sample(folder,source)
            original=[(folder/n).read_bytes() for n in [HOST,bundle]]
            print(change('install'))
            print(change('restore'))
            assert original==[(folder/n).read_bytes() for n in [HOST,bundle]]
        renamed='async initializeWebview($own){const{webview:chan,onDidDispose:d}=$own;let a=chan.onDidReceiveMessage(msg=>{if(x.markMessageReceived(),msg.type==="chunked-message-ack")'
        host,client=patch(renamed,'const $api=acquireVsCodeApi();')
        assert 'receive($own,msg)' in host and '})($api);' in client
        for bad in [renamed+renamed, renamed.replace('chunked-message-ack','unknown'),renamed.replace('chan.on','other.on')]:
            try:
                patch(bad,'let a=acquireVsCodeApi();')
                raise AssertionError('unexpected structure accepted')
            except ValueError:
                pass
        print('Minified names accepted. Unknown or ambiguous layouts rejected.')
