# Installs or updates Genesis for the current Windows account. Work in %LOCALAPPDATA%\Genesis is not touched.
param([switch]$NoStart)
$ErrorActionPreference = 'Stop'
$from = $PSScriptRoot
$to = Join-Path $env:LOCALAPPDATA 'Programs\Genesis'
if ((Resolve-Path $from).Path -eq $to) { Write-Host 'Genesis is already installed here. Run this from a new download to update.'; exit 1 }
if (-not (Test-Path (Join-Path $from 'node.exe'))) { Write-Host 'Unzip the whole folder first, then run this again.'; exit 1 }

# Stop only the installed copy, found by its own path.
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $to 'node.exe') } | ForEach-Object { Stop-Process -Id $_.Id -Force; $_.WaitForExit(5000) | Out-Null }

# Copy beside the old version first, so a failed copy leaves it working.
$new = "$to.new"
if (Test-Path $new) { Remove-Item $new -Recurse -Force }
New-Item $new -ItemType Directory -Force | Out-Null
Get-ChildItem $from -File | Copy-Item -Destination $new
Get-ChildItem $new -File | Unblock-File
if (Test-Path $to) { Remove-Item $to -Recurse -Force }
Move-Item $new $to

$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'Genesis.lnk'))
$link.TargetPath = Join-Path $to 'Start Genesis.cmd'
$link.WorkingDirectory = $to
$link.WindowStyle = 7
$link.Description = 'Genesis'
$link.Save()

$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Genesis'
New-Item $key -Force | Out-Null
Set-ItemProperty $key DisplayName 'Genesis'
Set-ItemProperty $key DisplayVersion '__VERSION__'
Set-ItemProperty $key InstallLocation $to
Set-ItemProperty $key UninstallString "powershell -NoProfile -ExecutionPolicy Bypass -File `"$to\uninstall.ps1`""
Set-ItemProperty $key NoModify 1 -Type DWord
Set-ItemProperty $key NoRepair 1 -Type DWord

Write-Host 'Genesis __VERSION__ is installed. Find it in the Start menu.'
if (-not $NoStart) { Start-Process (Join-Path $to 'Start Genesis.cmd') -WorkingDirectory $to -WindowStyle Minimized }
