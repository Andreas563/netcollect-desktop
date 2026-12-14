<#
  Gathers the Tauri build output into dist\ with stable names:
    NETCOLLECT-Desktop-Setup-<v>.exe   per-user installer (no administrator rights)
    NETCOLLECT-Desktop-Setup-<v>.zip   the same installer inside a zip (for networks that block .exe downloads)
    NETCOLLECT-Desktop-<v>.msi         MSI for managed installs
    NETCOLLECT-Desktop-<v>-portable.zip  the program alone (needs the WebView2 runtime, part of Windows 10/11)
    SHA256SUMS.txt
#>
param([Parameter(Mandatory)] [string]$Version)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$rel = Join-Path $Root 'src-tauri\target\release'
$dist = Join-Path $Root 'dist'
Remove-Item -Recurse -Force $dist -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $dist | Out-Null

$nsis = Get-ChildItem "$rel\bundle\nsis\*.exe" | Select-Object -First 1
$msi = Get-ChildItem "$rel\bundle\msi\*.msi" | Select-Object -First 1
if (-not $nsis) { throw 'NSIS installer not found' }
Copy-Item $nsis.FullName "$dist\NETCOLLECT-Desktop-Setup-$Version.exe"
Compress-Archive -Path "$dist\NETCOLLECT-Desktop-Setup-$Version.exe" -DestinationPath "$dist\NETCOLLECT-Desktop-Setup-$Version.zip" -Force
if ($msi) { Copy-Item $msi.FullName "$dist\NETCOLLECT-Desktop-$Version.msi" }

# the public code-signing certificate, so it can be added to Trusted Publishers on the PCs that run NETCOLLECT
$cer = Join-Path $Root 'signing\NETCOLLECT-codesign.cer'
if (Test-Path $cer) { Copy-Item $cer "$dist\NETCOLLECT-codesign.cer" }
$trust = Join-Path $Root 'tools\trust-netcollect-cert.ps1'
if (Test-Path $trust) { Copy-Item $trust "$dist\trust-netcollect-cert.ps1" }

$exe = Get-ChildItem "$rel\*.exe" | Where-Object { $_.Name -like 'NETCOLLECT*' -or $_.Name -like 'netcollect-desktop*' } | Select-Object -First 1
if (-not $exe) { throw 'program exe not found' }
$pz = Join-Path $Root 'build\portable\NETCOLLECT-Desktop'
Remove-Item -Recurse -Force (Join-Path $Root 'build\portable') -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $pz | Out-Null
Copy-Item $exe.FullName "$pz\NETCOLLECT Desktop.exe"
Copy-Item "$Root\README.md" $pz
@"
NETCOLLECT Desktop $Version - portable

1. Unzip this folder anywhere you like (not into a OneDrive/SharePoint-synced folder, the data is sensitive).
2. Right-click the zip first > Properties > Unblock, or Windows may block the program.
3. Start "NETCOLLECT Desktop.exe". No installation or administrator rights are needed.
   It uses the Microsoft Edge WebView2 runtime, which is part of Windows 10 and 11.

Data (projects, collected output, scans, logs):  %USERPROFILE%\NETCOLLECT-Desktop
Vault key, saved logins, known_hosts:              %LOCALAPPDATA%\NETCOLLECT-Desktop
To remove: Exit NETCOLLECT Desktop from its tray icon and delete this folder (and the two folders above if you want the data gone).
"@ | Set-Content "$pz\README-portable.txt" -Encoding utf8
Compress-Archive -Path $pz -DestinationPath "$dist\NETCOLLECT-Desktop-$Version-portable.zip" -Force

Get-ChildItem $dist -File | Where-Object Name -ne 'SHA256SUMS.txt' | ForEach-Object {
  "{0}  {1}" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.Name
} | Set-Content "$dist\SHA256SUMS.txt" -Encoding ascii
Get-ChildItem $dist | Format-Table Name, Length -AutoSize
