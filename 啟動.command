#!/bin/bash
# 主日彌撒歌曲播放程式 — macOS 一鍵啟動
cd "$(dirname "$0")"

# ---- 尋找 Python 3 ----
PY=""
if command -v python3 >/dev/null 2>&1; then
  PY="python3"
elif command -v python >/dev/null 2>&1; then
  PY="python"
fi
if [ -z "$PY" ]; then
  echo ""
  echo "[錯誤] 找不到 Python 3。"
  echo "請安裝：xcode-select --install（或 https://www.python.org/downloads/）"
  echo ""
  read -p "按 Enter 結束..." _
  exit 1
fi

# ---- 若 8000 埠已在監聽，直接開瀏覽器 ----
if lsof -nP -iTCP:8000 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "[提示] 伺服器似乎已在執行，直接開啟瀏覽器..."
  open "http://127.0.0.1:8000/"
  exit 0
fi

echo "正在啟動伺服器： http://127.0.0.1:8000/"
echo "關閉此視窗即停止伺服器。"
( sleep 1 && open "http://127.0.0.1:8000/" ) &
"$PY" serve.py 8000
echo ""
echo "伺服器已停止。"
read -p "按 Enter 結束..." _
