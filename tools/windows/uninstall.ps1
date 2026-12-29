# Removes the program for the current Windows account and leaves the work it saved.
$ErrorActionPreference = 'Stop'
$to = Join-Path $env:LOCALAPPDATA 'Programs\Genesis'
Set-Location $env:TEMP
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $to 'node.exe') } | ForEach-Object { Stop-Process -Id $_.Id -Force; $_.WaitForExit(5000) | Out-Null }
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Genesis.lnk'
if (Test-Path $link) { Remove-Item $link }
if (Test-Path $to) { Remove-Item $to -Recurse -Force }
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Genesis' -Recurse -ErrorAction SilentlyContinue
Write-Host "Genesis is removed. Your work is still in $(Join-Path $env:LOCALAPPDATA 'Genesis'). Delete that folder if you no longer want it."
