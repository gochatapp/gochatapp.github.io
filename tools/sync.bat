@echo off
REM Pull site assets from pychat INTO this Pages repo.
REM Source : ..\..\pychat\web\static\   (app.js, styles.css)
REM Source : ..\..\pychat\web\           (browser.html, browser_static.html)
REM Source : ..\..\pychat\web\           (persona_maker.html, story_creator.html, story_creator.js) -> chat\
REM Dest   : repo root (..\)           -- existing files are OVERWRITTEN
REM Usage  : tools\sync.bat  (works from any cwd / double-click)
REM Note   : files that are already identical are reported as SAME and left alone.
REM Note   : after copying, fix_pages_paths.ps1 rewrites the server-only paths
REM          ("/static/app.js", "/browser.html", ...) into relative ones. This repo
REM          is served from the Pages root and has no /static/ folder, so those
REM          absolute paths 404 and the asset browser renders an empty grid.
setlocal enabledelayedexpansion

set  STATIC_FILES=app.js styles.css
set WEB_FILES=browser.html browser_static.html
set CHAT_FILES=persona_maker.html story_creator.html story_creator.js
for %%I in (%~dp0..) do set ROOT=%%~fI
for %%I in (%~dp0..\..\pychat\web\static) do set SRC=%%~fI
for %%I in (%~dp0..\..\pychat\web) do set WEBSRC=%%~fI
set DST=%ROOT%
set CHATDST=%ROOT%\chat
set FAILED=0
set PULLED=0
set SAME=0

if not exist %SRC%\ (
  echo [ERROR] Source not found: %SRC%
  goto :fail
)
if not exist %WEBSRC%\ (
  echo [ERROR] Web source not found: %WEBSRC%
  goto :fail
)
if not exist %DST%\ (
  echo [ERROR] Destination not found: %DST%
  goto :fail
)
if not exist %CHATDST%\ mkdir %CHATDST%

echo --- Static files ^(%SRC% -^> %DST%^) ---
for %%F in (%STATIC_FILES%) do (
  if not exist %SRC%\%%F (
    echo [MISSING] %%F  ^(not in %SRC%^)
    set FAILED=1
  ) else (
    fc /b %SRC%\%%F %DST%\%%F >nul 2>&1
    if not errorlevel 1 (
      echo [SAME   ] %%F
      set /a SAME+=1
    ) else (
      copy /Y %SRC%\%%F %DST%\%%F >nul
      if errorlevel 1 ( echo [FAILED ] %%F & set FAILED=1 ) else ( echo [PULLED ] %%F & set /a PULLED+=1 )
    )
  )
)

echo.
echo --- Web files ^(%WEBSRC% -^> %DST%^) ---
for %%F in (%WEB_FILES%) do (
  if not exist %WEBSRC%\%%F (
    echo [MISSING] %%F  ^(not in %WEBSRC%^)
    set FAILED=1
  ) else (
    fc /b %WEBSRC%\%%F %DST%\%%F >nul 2>&1
    if not errorlevel 1 (
      echo [SAME   ] %%F
      set /a SAME+=1
    ) else (
      copy /Y %WEBSRC%\%%F %DST%\%%F >nul
      if errorlevel 1 ( echo [FAILED ] %%F & set FAILED=1 ) else ( echo [PULLED ] %%F & set /a PULLED+=1 )
    )
  )
)

echo.
echo --- Chat files ^(%WEBSRC% -^> %CHATDST%^) ---
for %%F in (%CHAT_FILES%) do (
  if not exist %WEBSRC%\%%F (
    echo [MISSING] %%F  ^(not in %WEBSRC%^)
    set FAILED=1
  ) else (
    fc /b %WEBSRC%\%%F %CHATDST%\%%F >nul 2>&1
    if not errorlevel 1 (
      echo [SAME   ] %%F
      set /a SAME+=1
    ) else (
      copy /Y %WEBSRC%\%%F %CHATDST%\%%F >nul
      if errorlevel 1 ( echo [FAILED ] %%F & set FAILED=1 ) else ( echo [PULLED ] %%F & set /a PULLED+=1 )
    )
  )
)

echo.
echo --- Pages path rewrite ^(/static/ -^> relative^) ---
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0fix_pages_paths.ps1" -Root "%ROOT%"
if errorlevel 1 (
  echo [FAILED ] fix_pages_paths.ps1
  set FAILED=1
)

if !FAILED!==1 goto :fail
echo.
echo Done: !PULLED! file^(s^) pulled, !SAME! unchanged -- into %ROOT%\ and %CHATDST%\
echo Tip  : commit + push when the site should go live.
endlocal & exit /b 0

:fail
echo.
echo Finished with errors.
endlocal & exit /b 1