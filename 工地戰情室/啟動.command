#!/bin/bash
# 貝克室內裝修｜工地戰情室 — 雙擊這個檔案就會啟動
cd "$(dirname "$0")" || exit 1

if ! command -v python3 >/dev/null 2>&1; then
  echo "這台 Mac 還沒有 Python 3。"
  echo "等一下會跳出視窗要你安裝「指令列開發者工具」，請按「安裝」，裝好後再雙擊一次「啟動.command」。"
  xcode-select --install 2>/dev/null
  read -n 1 -s -r -p "按任意鍵關閉這個視窗…"
  exit 1
fi

# 啟動期間不要讓 Mac 進入睡眠（關掉視窗就恢復）
if command -v caffeinate >/dev/null 2>&1; then
  caffeinate -dimsu -w $$ &
fi

python3 server.py
echo
read -n 1 -s -r -p "程式已停止，按任意鍵關閉這個視窗…"
