# Start Nautilus Web Interface locally (two windows: API + Vite).
# Prereqs (once):
#   pip install -r backend\requirements.txt  (from repo .venv)
#   cd frontend && npm install   (.npmrc sets legacy-peer-deps)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$venv = Join-Path $root "..\.venv\Scripts\Activate.ps1"

if (-not (Test-Path $venv)) {
    Write-Error "Expected venv at $venv — create d:\cursor\1\.venv first."
}

$py = Join-Path $root "..\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) { Write-Error "python.exe not found in .venv" }

Write-Host "Starting FastAPI on http://127.0.0.1:8000 (docs: /docs) ..."
Start-Process powershell -WorkingDirectory (Join-Path $root "backend") -ArgumentList @(
    "-NoExit", "-Command",
    "& '$venv'; python -m uvicorn nautilus_fastapi:app --host 127.0.0.1 --port 8000 --reload"
)

Start-Sleep -Seconds 2

Write-Host "Starting Vite (package.json already uses vite --host) ..."
Start-Process powershell -WorkingDirectory (Join-Path $root "frontend") -ArgumentList @(
    "-NoExit", "-Command", "npm run dev"
)

Write-Host ""
Write-Host "Open in browser: http://127.0.0.1:5173"
Write-Host "API docs:        http://127.0.0.1:8000/docs"
Write-Host "Set BINANCE_NAUTILUS_ENVIRONMENT=DEMO in backend\.env for Binance Demo spot keys."
Write-Host "Enter API key/secret in the UI: Admin -> Adapters -> Binance (not in .env)."
