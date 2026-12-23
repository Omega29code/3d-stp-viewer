@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ========================================================
echo   3D STEP CAD 檢視器 啟動腳本
echo ========================================================
echo.

if exist ".venv\Scripts\python.exe" goto venv_ok
echo [1/4] 未偵測到虛擬環境 .venv，正在建立並安裝相依套件...
python -m venv .venv
if errorlevel 1 goto venv_err
".\.venv\Scripts\pip.exe" install -r requirements.txt
if errorlevel 1 goto pip_err
goto check_sample

:venv_err
echo [錯誤] 建立虛擬環境失敗，請確認已安裝 Python 3.11+ 並加入 PATH。
pause
exit /b 1

:pip_err
echo [錯誤] 安裝相依套件失敗，請檢查網路或 requirements.txt。
pause
exit /b 1

:venv_ok
echo [1/4] 已偵測到虛擬環境 .venv。

:check_sample
if exist "sample_assembly.stp" goto sample_ok
echo [2/4] 未偵測到 sample_assembly.stp，正在產生範例裝配檔...
".\.venv\Scripts\python.exe" scripts\generate_sample_stp.py
if errorlevel 1 goto sample_err
goto start_server

:sample_err
echo [錯誤] 產生 sample_assembly.stp 失敗。
pause
exit /b 1

:sample_ok
echo [2/4] 已偵測到 sample_assembly.stp。

:start_server
echo [3/4] 將於 2 秒後自動開啟瀏覽器：http://127.0.0.1:8000
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:8000"

echo [4/4] 正在啟動 FastAPI 伺服器（按 Ctrl+C 可停止）...
".\.venv\Scripts\uvicorn.exe" backend.main:app --host 127.0.0.1 --port 8000
endlocal
