@echo off
setlocal
set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

set "PY_EXE=%ROOT%\backend\.venv\Scripts\python.exe"
if not exist "%PY_EXE%" set "PY_EXE=python"

echo ==================================================
echo   Iniciando CleanSpace (Backend + Frontend)
echo ==================================================
echo.
echo [1/2] Levantando Backend FastAPI en http://0.0.0.0:8000 ...
start "CleanSpace Backend (8000)" cmd /k "cd /d "%ROOT%\backend" && "%PY_EXE%" -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload"

timeout /t 2 /nobreak >nul

echo [2/2] Levantando Frontend Next.js en http://0.0.0.0:3000 ...
start "CleanSpace Frontend (3000)" cmd /k "cd /d "%ROOT%" && node .\node_modules\next\dist\bin\next dev -H 0.0.0.0 -p 3000"

echo.
echo Listo. Se abrieron dos ventanas (Backend :8000 y Frontend :3000).
echo - Frontend web: http://localhost:3000  (o http://127.0.0.1:3000)
echo - API Backend:  http://127.0.0.1:8000/docs
echo.
pause
