$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
function Test-SalonReady {
    try {
        $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 5 -ErrorAction Stop
        $dashboard = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/admin' -TimeoutSec 5 -ErrorAction Stop
        return $health.status -eq 'ready' -and $dashboard.Content -match '<title>Salon Desk'
    } catch {
        return $false
    }
}

# Serialize launches from different terminals before Next.js can clean its build directory.
$salonLocal = New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot '.local') -Force
$salonLockPath = Join-Path $salonLocal.FullName 'start-local.lock'
try {
    $salonLaunchLock = [IO.File]::Open($salonLockPath, 'OpenOrCreate', 'ReadWrite', 'None')
} catch [IO.IOException] {
    if ((Test-SalonReady)) {
        Write-Host 'Salon Desk is already running at http://localhost:3000/admin'
        return
    }
    throw "Could not acquire the Salon Desk startup lock at $salonLockPath. Check the original launcher terminal for startup progress or errors."
}

try {
    # Also recognize instances started directly with run_local.py or an earlier launcher.
    $salonListeners = Get-NetTCPConnection -State Listen -LocalPort 3000,8000 -ErrorAction SilentlyContinue
    if ($salonListeners) {
        if ((Test-SalonReady)) {
            Write-Host 'Salon Desk is already running at http://localhost:3000/admin'
            return
        }
        $salonUsedPorts = ($salonListeners.LocalPort | Sort-Object -Unique) -join ', '
        throw "Local port(s) $salonUsedPorts are in use and the Salon Desk dashboard is unavailable. Stop the existing launcher or service using those ports, then run .\start-local.ps1 again."
    }
    $salonPython = Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
    if (-not (Test-Path -LiteralPath $salonPython)) {
        py -3.12 -m venv .venv
        if ($LASTEXITCODE -ne 0) { throw "Python 3.12 is required." }
    }
    & $salonPython -m pip install --disable-pip-version-check -r api/requirements.txt
    if ($LASTEXITCODE -ne 0) { throw "Python dependency installation failed." }
    $salonExternalDatabase = & $salonPython -c "import os; from dotenv import dotenv_values; print(int(bool(dotenv_values('.env').get('DATABASE_URL') or os.getenv('DATABASE_URL'))))"
    if ($salonExternalDatabase -eq '0' -and -not (Test-Path -LiteralPath '.local/verification/node_modules/embedded-postgres')) {
        npm.cmd install --prefix .local/verification embedded-postgres@19.0.0-beta.20 --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "PostgreSQL installation failed." }
    }
    Push-Location web
    try {
        if (-not (Test-Path -LiteralPath 'node_modules/next')) {
            npm.cmd ci
            if ($LASTEXITCODE -ne 0) { throw "Web dependency installation failed." }
        }
        npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw "Web build failed." }
    } finally { Pop-Location }
    & $salonPython scripts/run_local.py
    exit $LASTEXITCODE
} finally {
    $salonLaunchLock.Dispose()
}
