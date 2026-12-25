#!/usr/bin/env bash
# Opt-in integration for the per-user Linux ChatGPT launcher. Never edit the
# application, the updater, or a desktop entry we cannot restore exactly.
set -euo pipefail
data="${XDG_DATA_HOME:-$HOME/.local/share}"
dest="$data/codex-powertools"
icon="$data/applications/chatgpt.desktop"
backup="$dest/chatgpt.desktop.original"
mode="${1:-}"
fail() { echo "$1" >&2; exit 1; }
[[ $mode == install || $mode == restore ]] || fail '需要指定 install 或 restore。'
[[ ! -L $icon && ! -L $backup && -f $icon && ! -L $dest ]] || fail '未找到可安全修改的用户 ChatGPT 桌面入口。'
[[ -f $dest/.powertools-install && -x $dest/run ]] || fail '请先安装 Codex Powertools。'
if [[ ! -f $backup ]]; then
  [[ $mode == install ]] || fail '未找到桌面入口备份。'
  [[ $(grep -c '^Exec=' "$icon") == 1 ]] && grep -Fqx "Exec=$HOME/.local/bin/chatgpt %U" "$icon" ||
    fail '当前 ChatGPT 启动命令与支持的本机入口不同，未修改。'
  cp -pn -- "$icon" "$backup"
fi
tmp="$(mktemp "$data/applications/.powertools-XXXXXX.desktop")"
trap 'unlink "$tmp" 2>/dev/null || true' EXIT
awk -v cmd="Exec=\"$dest/run\" --desktop %U" '/^Exec=/{print cmd; next} {print}' "$backup" >"$tmp"
chmod --reference="$backup" "$tmp"
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$tmp"; fi
if [[ $mode == install ]]; then
  cmp -s "$icon" "$tmp" && exit 0
  cmp -s "$icon" "$backup" || fail '桌面入口已由其他程序更改，未覆盖。'
  mv -- "$tmp" "$icon"
  printf 'ChatGPT 图标已启用增强版，原入口备份在 %s\n' "$backup"
else
  if ! cmp -s "$icon" "$backup"; then
    cmp -s "$icon" "$tmp" || fail '桌面入口已由其他程序更改，保留当前入口和原备份。'
    cp -p -- "$backup" "$tmp"
    mv -- "$tmp" "$icon"
  fi
  cmp -s "$icon" "$backup" && unlink "$backup"
  echo '已还原 ChatGPT 原入口。'
fi
