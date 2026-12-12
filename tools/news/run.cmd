@echo off
rem Nurture Desk - maternal news collector (see README.md for details).
rem Usage: run.cmd            collect + push
rem        run.cmd --dry      collect only, do not push
rem        run.cmd --push-only  push existing out/news.json
rem ASCII only on purpose: cmd.exe parses .cmd as ANSI, non-ASCII breaks it.
setlocal
cd /d "%~dp0"

set "PY="
where python >nul 2>nul
if not errorlevel 1 set "PY=python"
if not defined PY (
  where py >nul 2>nul
  if not errorlevel 1 set "PY=py -3"
)
rem 解释器不在 PATH 里时，打开下面一行并改成你自己的路径：
rem if not defined PY set "PY=C:\Python313\python.exe"
if not defined PY (
  echo [news] python not found. Install Python 3.8+ or edit the PY path in run.cmd
  exit /b 2
)

"%PY%" run.py %*
set "RC=%ERRORLEVEL%"
endlocal & exit /b %RC%
