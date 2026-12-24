#!/usr/bin/env python3
"""Install or restore the inline adapter for a recognized local OpenAI Codex extension."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile

HERE = Path(__file__).resolve().parent
BASE = HERE.parent
VSC = Path.home() / '.vscode/extensions'
DATA = Path(os.environ.get('XDG_DATA_HOME', Path.home() / '.local/share')) / 'codex-powertools-vscode'
HOST = 'out/extension.js'
MODULE = 'webview/assets/codex-powertools-local.js'
BACKEND = 'out/codex-powertools'
MARK = '/* codex-powertools-local-v1 */'


def check(ok, text):
    if not ok:
        raise ValueError(text)


def checksum(data):
    return hashlib.sha256(data).hexdigest()


def active(optional=False):
    registry = VSC / 'extensions.json'
    entries = json.loads(registry.read_text()) if registry.exists() else []
    matches = [e for e in entries if e['identifier']['id'].lower() == 'openai.chatgpt']
    if not matches and optional:
        return None
    check(len(matches) == 1, '未能确定当前启用的 OpenAI Codex 扩展。')
    name = matches[0].get('relativeLocation', '')
    check(re.fullmatch(r'openai\.chatgpt-\d+\.\d+\.\d+-linux-x64',name),
          '仅支持本机 VS Code Linux x64 版 Codex。')
    path = VSC / name
    check(not path.is_symlink() and path.resolve().parent == VSC.resolve(), '扩展目录异常。')
    version = extension_info(path)
    check(name == 'openai.chatgpt-'+version+'-linux-x64' and matches[0]['version']==version,
          'Codex 更新尚未完成，版本不一致。')
    return path


def replace_file(path, data):
    check(not path.is_symlink(), '拒绝写入链接文件 '+str(path))
    path.parent.mkdir(exist_ok=True, parents=True)
    mode = stat.S_IMODE(path.stat().st_mode) if path.exists() else 0o600
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    tmp = Path(out.name)
    try:
        tmp.chmod(mode)
        tmp.replace(path)
    finally:
        if tmp.exists():
            tmp.unlink()


def extension_info(folder):
    info = json.loads((folder / 'package.json').read_text())
    check((info.get('publisher'), info.get('name'), info.get('main')) ==
          ('openai', 'chatgpt', './out/extension.js'), '只支持 OpenAI 官方 Codex VS Code 扩展。')
    check(re.fullmatch(r'\d+\.\d+\.\d+', info['version']), '未知的扩展版本。')
    return info['version']


def assets():
    panel = (BASE/'ui/panel.js').read_text()
    css = (BASE/'ui/panel.css').read_text() + '\n' + (HERE/'sidebar.css').read_text()
    native = (BASE/'ui/native.css').read_text()
    bundle = '\n'.join([MARK, 'const panelStyle='+json.dumps(css), 'const nativeStyle='+json.dumps(native),
                        panel, (HERE/'dock.js').read_text(), (HERE/'client.js').read_text()])
    files = {MODULE:bundle.encode()}
    for name in ['vscode/host.cjs','vscode/worker.mjs','vscode/service.mjs',
                 'lib/store.mjs','lib/actions.mjs','lib/metrics.mjs']:
        files[BACKEND+'/'+name]=(BASE/name).read_bytes()
    return files


def locate_bundle(folder):
    index = (folder / 'webview/index.html').read_text()
    modules = re.findall(r"""src=["']\./assets/([a-zA-Z0-9_.-]+\.js)["']""",index)
    result=[]
    for filename in modules:
        rel = 'webview/assets/'+filename
        if b'acquireVsCodeApi()' in (folder/rel).read_bytes():
            result.append(rel)
    check(len(result)==1, '当前版本的 Webview 结构未适配，未修改文件。')
    return result[0]


def patch(host, client):
    check(MARK not in host and MARK not in client, '存在旧适配，请使用原备份还原。')
    # Only handle our separate message type in the local webview initializer.
    # Existing message dispatch, API acquisition, CSP and resource roots are retained.
    # Minified names and bundle hashes vary by release. Accept exactly one matching
    # initializer, with an acknowledgement handler on that same webview.
    ident = r'[a-zA-Z_$][a-zA-Z0-9_$]*'
    init = (r'async initializeWebview\(('+ident+r')\)\{(?:let|const|var)\{webview:('+ident+
            r'),onDidDispose:'+ident+r'\}=\1(?=[,;])')
    matches = list(re.finditer(init,host))
    check(len(matches)==1,'当前版本的 Webview 初始化结构未适配，未修改文件。')
    owner,webview = matches[0].groups()
    hook = (r'(?:let|const|var) '+ident+'='+re.escape(webview)+r'\.onDidReceiveMessage\(('+ident+
            r')=>\{(?=if\('+ident+r'''\.markMessageReceived\(\),\1\.type===["']chunked-message-ack["']\))''')
    start = matches[0].end()
    receivers = list(re.finditer(hook,host[start:start+4096]))
    check(len(receivers)==1,'当前版本的消息入口未适配，未修改文件。')
    message = receivers[0].group(1)
    check(len({owner,webview,message})==3,'Webview 变量作用域不明确，未修改文件。')
    pos = start+receivers[0].end()
    handler=MARK+'''if(%(msg)s?.type==="local-powertools/request-v1"){
      try{require("./codex-powertools/vscode/host.cjs").receive(%(owner)s,%(msg)s)}
      catch{void %(webview)s.postMessage({type:"local-powertools/response-v1",seq:%(msg)s.seq,bridge:%(msg)s.bridge,failed:true})}
      return
    }''' % {'msg':message,'owner':owner,'webview':webview}
    host=host[:pos]+handler+host[pos:]
    matches=list(re.finditer(r'(?:let|const|var) ('+ident+r')=acquireVsCodeApi\(\);',client))
    check(len(matches)==1, '当前版本的 Webview 接口未适配，未修改文件。')
    # Only pass an outgoing callback scoped to Powertools. Never call acquireVsCodeApi twice.
    pos=matches[0].end()
    start=MARK+'''((api)=>{void import("./codex-powertools-local.js").then(({start})=>{
      const mount=()=>start(({seq,scene,bridge})=>api.postMessage({type:"local-powertools/request-v1",seq,scene,bridge}));
      if(document.body)mount();else document.addEventListener("DOMContentLoaded",mount,{once:true})
    }).catch(()=>console.warn("Codex Powertools UI unavailable"))})(%s);''' % matches[0].group(1)
    return host,client[:pos]+start+client[pos:]


def maintain(folder, backups, operation):
    folder=folder.resolve()
    version=extension_info(folder)
    ui=locate_bundle(folder)
    backup=backups/('openai.chatgpt-'+version)
    meta=backup/'manifest.json'
    targets=[HOST,ui]
    for rel in targets+[MODULE,BACKEND]:
        file=folder/rel
        check(file.resolve()==file, '安装目标不能是链接 '+rel)
    current={name:(folder/name).read_bytes() for name in targets}
    manifest=json.loads(meta.read_text()) if meta.is_file() else None
    if manifest:
        check(manifest['bundle']==ui and manifest['version']==version,'扩展与备份版本不对应。')
        original={name:(backup/name).read_bytes() for name in targets}
        for name in targets:
            check(checksum(original[name])==manifest['original'][name],'备份不完整，已停止。')
            check(checksum(current[name]) in [manifest['installed'][name],manifest['original'][name]],
                  '文件已被其他程序更改，保留现状 '+name)
    else:
        original=current
    if operation=='restore':
        check(manifest,'此扩展版本没有可用的备份。')
        for name in targets:
            if current[name]!=original[name]:
                replace_file(folder/name,original[name])
        for name,digest in manifest['extras'].items():
            check(name in assets(),'备份中包含其他文件。')
            file=folder/name
            if file.is_file() and file.resolve()==file and checksum(file.read_bytes())==digest:
                file.unlink()
        for sub in ['lib','vscode','']:
            path=folder/BACKEND/sub
            if path.is_dir() and not any(path.iterdir()):
                path.rmdir()
        return '已还原原版 Codex 扩展 '+version
    newhost,newclient=patch(*(original[n].decode() for n in targets))
    updated={HOST:newhost.encode(),ui:newclient.encode()}
    additions=assets()
    for name,data in additions.items():
        f=folder/name
        check(f.resolve()==f,'模块目标不能是链接。')
        check(not f.exists() or (manifest and checksum(f.read_bytes()) in
              [manifest['extras'].get(name),checksum(data)]),'存在其他同名模块 '+name)
    complete=current==updated and all((folder/n).is_file() and (folder/n).read_bytes()==d for n,d in additions.items())
    if operation=='check' or complete:
        return 'Codex '+version+(' 内嵌版已安装，文件校验通过。' if complete else ' 可适配，未写入。')
    if not manifest:
        backup.mkdir(parents=True,exist_ok=True,mode=0o700)
        for name,data in original.items():
            target=backup/name
            check(not target.exists() or target.read_bytes()==data,'发现不同的旧备份，请先核对。')
            if not target.exists():
                replace_file(target,data)
    hashes=lambda files:{k:checksum(v) for k,v in files.items()}
    report={'version':version,'bundle':ui,'original':hashes(original),
            'installed':hashes(updated),'extras':hashes(additions)}
    # Write the recovery manifest before touching the extension. An interrupted
    # first install can resume if all files match either side of the manifest.
    files={meta:json.dumps(report,indent=2).encode()}
    files.update({folder/n:d for n,d in {**additions,**updated}.items()})
    saved={}
    try:
        for path,data in files.items():
            prior=path.read_bytes() if path.exists() else None
            if data!=prior:
                saved[path]=prior
                replace_file(path,data)
        check(all(p.read_bytes()==d for p,d in files.items()),'写入校验失败。')
    except Exception:
        for path,data in reversed(list(saved.items())):
            if data is not None:
                replace_file(path,data)
            elif path.exists():
                path.unlink()
        raise
    return '已适配 Codex '+version+'，备份目录 '+str(backup)


def execute(action):
    if action=='check':
        return maintain(active(),DATA/'backups',action)
    DATA.mkdir(mode=0o700,parents=True,exist_ok=True)
    # Several VS Code windows may notice the same update.
    with (DATA/'adapter.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        folder=active(optional=action=='auto')
        if not folder:
            return ''
        return maintain(folder,DATA/'backups','install' if action=='auto' else action)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description='VS Code Codex 内嵌指标')
    parser.add_argument('action',choices=['check','install','restore','auto'],nargs='?',default='check')
    args=parser.parse_args()
    try:
        print(execute(args.action))
    except (OSError,KeyError,TypeError,ValueError) as err:
        raise SystemExit(str(err))
