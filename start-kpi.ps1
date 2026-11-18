# Starts the KPI Management System for local development:
#   1. the project's PostgreSQL database (port 5433)
#   2. the API            (http://localhost:3006)
#   3. the web app        (http://localhost:3005)
# Anything already running is left alone. Run it with:  .\start-kpi.cmd
param([switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$dataDir = Join-Path $root '.pgdata'

function Test-Port([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $client.Connect('127.0.0.1', $Port)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Wait-Port([int]$Port, [string]$Name, [int]$Seconds) {
    for ($i = 0; $i -lt $Seconds; $i++) {
        if (Test-Port $Port) { return $true }
        Start-Sleep -Seconds 1
    }
    Write-Host "  $Name did not start within $Seconds seconds." -ForegroundColor Red
    return $false
}

# ---- 1. Database -----------------------------------------------------------
if (Test-Port 5433) {
    Write-Host '[1/3] Database is already running (port 5433).' -ForegroundColor Green
} else {
    Write-Host '[1/3] Starting the database (port 5433)...'
    if (-not (Test-Path (Join-Path $pgBin 'pg_ctl.exe'))) {
        throw "PostgreSQL was not found in $pgBin. Edit `$pgBin at the top of start-kpi.ps1."
    }
    if (-not (Test-Path $dataDir)) {
        throw "The development database folder $dataDir is missing."
    }
    Start-Process -FilePath (Join-Path $pgBin 'pg_ctl.exe') -WindowStyle Hidden -ArgumentList @(
        '-D', "`"$dataDir`"", '-o', '"-p 5433"', '-l', "`"$dataDir\server.log`"", 'start'
    )
    if (-not (Wait-Port 5433 'The database' 40)) {
        throw "See $dataDir\server.log for the reason."
    }
    # After an unclean stop PostgreSQL accepts the port a moment before it accepts logins.
    for ($i = 0; $i -lt 30; $i++) {
        & (Join-Path $pgBin 'pg_isready.exe') -h localhost -p 5433 -q
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Seconds 1
    }
    Write-Host '      Database started.' -ForegroundColor Green
}

# ---- 2. API ----------------------------------------------------------------
if (Test-Port 3006) {
    Write-Host '[2/3] API is already running (port 3006).' -ForegroundColor Green
} else {
    Write-Host '[2/3] Starting the API (port 3006) in a new window...'
    Start-Process -FilePath 'cmd.exe' -WorkingDirectory (Join-Path $root 'backend') `
        -ArgumentList '/k', 'title KPI API (port 3006) && npm run start:dev'
    if (Wait-Port 3006 'The API' 90) { Write-Host '      API started.' -ForegroundColor Green }
}

# ---- 3. Web app ------------------------------------------------------------
if (Test-Port 3005) {
    Write-Host '[3/3] Web app is already running (port 3005).' -ForegroundColor Green
} else {
    Write-Host '[3/3] Starting the web app (port 3005) in a new window...'
    Start-Process -FilePath 'cmd.exe' -WorkingDirectory (Join-Path $root 'frontend') `
        -ArgumentList '/k', 'title KPI Web (port 3005) && npm run dev'
    if (Wait-Port 3005 'The web app' 90) { Write-Host '      Web app started.' -ForegroundColor Green }
}

Write-Host ''
Write-Host 'KPI Management System:  http://localhost:3005' -ForegroundColor Cyan
Write-Host 'API documentation:      http://localhost:3006/api/docs'
Write-Host 'To stop everything:     .\stop-kpi.cmd'
if (-not $NoBrowser -and (Test-Port 3005)) { Start-Process 'http://localhost:3005' }
