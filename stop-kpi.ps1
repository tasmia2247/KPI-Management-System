# Stops the KPI web app, the API and the project's PostgreSQL database.
# Run it with:  .\stop-kpi.cmd
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$dataDir = Join-Path $root '.pgdata'

foreach ($target in @(@{ Port = 3005; Name = 'Web app' }, @{ Port = 3006; Name = 'API' })) {
    $owners = Get-NetTCPConnection -LocalPort $target.Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
    if (-not $owners) {
        Write-Host "$($target.Name) is not running."
        continue
    }
    foreach ($processId in $owners) {
        # /T also ends the npm and cmd processes that launched it.
        & taskkill.exe /PID $processId /T /F | Out-Null
    }
    Write-Host "$($target.Name) stopped." -ForegroundColor Green
}

& (Join-Path $pgBin 'pg_isready.exe') -h localhost -p 5433 -q
if ($LASTEXITCODE -eq 0) {
    # A clean shutdown, so the database does not need recovery on the next start.
    & (Join-Path $pgBin 'pg_ctl.exe') -D $dataDir -m fast -w stop | Out-Null
    Write-Host 'Database stopped.' -ForegroundColor Green
} else {
    Write-Host 'Database is not running.'
}
