#!/usr/bin/env bash
set -euo pipefail
base="$(cd -- "$(dirname -- "$0")" && pwd)"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
dest="$data/codex-powertools"
entry="$data/applications/codex-powertools.desktop"
if [[ $# -gt 1 || ( $# == 1 && $1 != --chatgpt-icon ) ]]; then
  echo '用法  ./install.sh [--chatgpt-icon]' >&2
  exit 1
fi
if [[ "$data" != /* || "$data" == *['"%\`$']* ]]; then
  echo '不支持此桌面安装路径。可直接执行 ./run。' >&2
  exit 1
fi
if [[ -L "$dest" || -L "$entry" || ( -e "$dest" && ! -f "$dest/.powertools-install" ) ]] ||
   { [[ -f "$entry" ]] && ! grep -qFx 'X-Codex-Powertools=true' "$entry"; }; then
  echo '已有同名目录或启动器，为避免覆盖已取消。' >&2
  exit 1
fi
if [[ ! -x "${CPT_APP:-$HOME/.local/bin/chatgpt}" || ! -x "${CPT_CLI:-$HOME/.local/opt/chatgpt/usr/lib/chatgpt/resources/codex}" ]]; then
  echo '找不到本机桌面端或 Codex CLI。' >&2
  exit 1
fi
install -d -m 700 "$dest" "$dest/lib" "$dest/ui" "$dest/tests" "$dest/previews"
mkdir -p "$data/applications"
printf '%s\n' 'codex-powertools' > "$dest/.powertools-install"
install -m 700 "$base/run" "$base/uninstall.sh" "$dest/"
install -m 600 "$base/main.mjs" "$base/README.md" "$dest/"
install -m 600 "$base"/lib/*.mjs "$base/lib/desktop-entry.sh" "$dest/lib/"
install -m 600 "$base"/ui/* "$dest/ui/"
install -m 600 "$base"/tests/*.mjs "$dest/tests/"
install -m 600 "$base"/previews/*.png "$dest/previews/"
cat > "$entry" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Codex Powertools
Comment=Launch ChatGPT Desktop with local Codex usage and conversation tools
Comment[zh_CN]=启动带用量统计和会话管理面板的 ChatGPT 桌面端
Exec="$dest/run" --desktop
Icon=$dest/ui/icon.svg
Terminal=false
Categories=Development;
Keywords=Codex;ChatGPT;Powertools;
X-Codex-Powertools=true
DESKTOP
chmod 644 "$entry"
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$entry"; fi
printf '已安装 %s\n' "$entry"
if [[ ${1:-} == --chatgpt-icon ]]; then
  bash "$dest/lib/desktop-entry.sh" install
fi
