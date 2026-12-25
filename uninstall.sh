#!/usr/bin/env bash
set -euo pipefail
data="${XDG_DATA_HOME:-$HOME/.local/share}"
dest="$data/codex-powertools"
entry="$data/applications/codex-powertools.desktop"
if [[ -L "$dest" || ! -f "$dest/.powertools-install" ]] || ! grep -qFx codex-powertools "$dest/.powertools-install"; then
  echo '未发现由本安装程序创建的目录。' >&2
  exit 1
fi
if [[ -e "$dest/chatgpt.desktop.original" ]]; then
  bash "$dest/lib/desktop-entry.sh" restore
fi
if [[ -f "$entry" ]] && grep -qFx 'X-Codex-Powertools=true' "$entry"; then unlink "$entry"; fi
for f in lib/{actions,bridge,metrics,pipe,store}.mjs lib/desktop-entry.sh ui/{icon.svg,native.css,panel.css,panel.js} \
  tests/{core.test,desktop-smoke,fixture}.mjs previews/{context,context-night,speed,speed-night,usage,thread,sessions,style,night}.png README.md run main.mjs .powertools-install uninstall.sh; do
  if [[ -f "$dest/$f" ]]; then unlink "$dest/$f"; fi
done
rmdir "$dest/lib" "$dest/ui" "$dest/tests" "$dest/previews" "$dest" 2>/dev/null || true
echo '增强入口已移除。原应用、会话、已导出的文件和外观偏好均保留。'
