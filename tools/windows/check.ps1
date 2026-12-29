# Run by GitHub Actions on Windows: update from 0.1.0 data, restart, reset a password, uninstall.
param([string]$Package)
$ErrorActionPreference = 'Stop'
$data = Join-Path $env:LOCALAPPDATA 'Genesis'
$app = Join-Path $env:LOCALAPPDATA 'Programs\Genesis'
$web = New-Object Microsoft.PowerShell.Commands.WebRequestSession
function Post($path, $body) {
  $r = Invoke-RestMethod "http://localhost:4144$path" -Method Post -ContentType application/json -Headers @{ 'X-Genesis' = '1' } -WebSession $web -Body ($body | ConvertTo-Json -Depth 8)
  if (-not $r.ok) { throw $r.error.message }
  $r.result
}
function Wait-Up { foreach ($i in 1..30) { try { return Invoke-RestMethod http://localhost:4144/api/health } catch { Start-Sleep 1 } }; throw 'Genesis did not start' }
function Stop-It { Get-NetTCPConnection -LocalPort 4144 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }; Start-Sleep 2 }

New-Item $data -ItemType Directory -Force | Out-Null
Copy-Item packages/host/test/fixtures/0.1.0/*.sqlite $data
& cmd /c "`"$Package\Install Genesis.cmd`""
if ($LASTEXITCODE) { throw 'The installer failed' }
Wait-Up
$null = Post '/api/auth' @{ action = 'setup'; name = 'Nia'; password = 'correct horse battery' }
$ws = @(Post '/api/call' @{ name = 'workspaces.list'; args = @{} })[0].id
$list = @(Post '/api/call' @{ workspace = $ws; name = 'projects.list'; args = @{} })
if ($list.Count -ne 1 -or $list[0].title -ne 'Kept from 0.1.0') { throw 'The 0.1.0 project was not kept' }
$null = Post '/api/call' @{ workspace = $ws; name = 'task.add'; args = @{ projectId = $list[0].id; title = 'From Windows' } }
$null = Post '/api/call' @{ workspace = $ws; name = 'backups.make'; args = @{} }

# Installing again is an update: it stops the running copy, replaces it and starts it.
& cmd /c "`"$Package\Install Genesis.cmd`""
if ($LASTEXITCODE) { throw 'The update failed' }
Wait-Up
$p = Post '/api/call' @{ workspace = $ws; name = 'project.open'; args = @{ projectId = $list[0].id } }
if ($p.tasks.Count -ne 3) { throw 'Work was lost in the update' }

$out = & "$app\node.exe" --disable-warning=ExperimentalWarning "$app\genesis.mjs" --reset-password Nia
$code = ([regex]'(\w{5}-){3}\w{5}').Match("$out").Value
if (-not $code) { throw "No recovery code in: $out" }
$null = Post '/api/auth' @{ action = 'recover'; code = $code; password = 'a new long phrase' }

if (-not (Test-Path (Join-Path ([Environment]::GetFolderPath('Programs')) 'Genesis.lnk'))) { throw 'No Start menu entry' }
& powershell -NoProfile -ExecutionPolicy Bypass -File "$app\uninstall.ps1"
if (Test-Path $app) { throw 'The program was not removed' }
if (-not (Test-Path "$data\profiles.sqlite")) { throw 'Uninstalling removed the work' }
Write-Host 'Install, update, recovery and uninstall work'
