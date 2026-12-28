# Installs VictorFlow on Windows. Safe to run again: it never overwrites .env or the database.
#   powershell -ExecutionPolicy Bypass -File setup.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
function Invoke-Step([string]$Name, [scriptblock]$Action) {
    Write-Host "`n$Name" -ForegroundColor Yellow
    & $Action
    if ($LASTEXITCODE) { throw "$Name failed. Read the message above, fix it and run setup.ps1 again." }
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is missing. Install the LTS version from https://nodejs.org and run setup.ps1 again." }
$uv = Get-Command uv -ErrorAction SilentlyContinue
$py = Get-Command py -ErrorAction SilentlyContinue
$python = Join-Path $PSScriptRoot "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    Invoke-Step "Creating the Python 3.12 environment" {
        if ($uv) { uv venv --python 3.12 backend\.venv }
        elseif ($py) { py -3.12 -m venv backend\.venv }
        else { throw "Python 3.12 is missing. Install it from https://www.python.org/downloads/ and run setup.ps1 again." }
    }
}
Invoke-Step "Installing the server" {
    if ($uv) { uv pip install --python $python -r backend\requirements-dev.txt }
    else { & $python -m pip install --disable-pip-version-check -r backend\requirements-dev.txt }
}
Push-Location frontend
try {
    Invoke-Step "Installing the dashboard" { npm.cmd ci --no-audit --no-fund }
    Invoke-Step "Building the dashboard" { npm.cmd run build }
} finally { Pop-Location }
Invoke-Step "Creating .env" { & $python scripts\generate_secrets.py }
Invoke-Step "Starting the database" { & $python scripts\local_db.py start }
Push-Location backend
try { Invoke-Step "Preparing the database" { & $python -m alembic upgrade head } } finally { Pop-Location }
Write-Host "`nVictorFlow is installed. Start it with start.bat" -ForegroundColor Green
Write-Host "The first page asks for a setup token. It is the SETUP_TOKEN line in the .env file."
