@echo off
chcp 65001 >nul
title 主日彌撒歌曲播放程式
cd /d "%~dp0"

REM ---- 尋找 Python 3（優先 python，其次 py launcher） ----
set "PYCMD="
where python >nul 2>nul && set "PYCMD=python"
if not defined PYCMD (
  where py >nul 2>nul && set "PYCMD=py -3"
)
if not defined PYCMD (
  echo.
  echo [錯誤] 找不到 Python 3。
  echo 請到 https://www.python.org/downloads/ 安裝，安裝時勾選 "Add Python to PATH"。
  echo.
  pause
  exit /b 1
)

REM ---- 若 8000 埠已在監聽，代表伺服器可能已開啟，直接開瀏覽器 ----
netstat -ano | findstr /r ":8000 .*LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo [提示] 伺服器似乎已在執行，直接開啟瀏覽器...
  start "" http://127.0.0.1:8000/
  exit /b 0
)

echo 正在啟動伺服器： http://127.0.0.1:8000/
echo 關閉此視窗即停止伺服器。
echo 首次執行若跳出 Windows 防火牆提示，請選擇「允許」。
start "" cmd /c "timeout /t 1 /nobreak >nul & start http://127.0.0.1:8000/"
%PYCMD% serve.py 8000
echo.
echo 伺服器已停止。
pause
