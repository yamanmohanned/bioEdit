# Silent install, start, install again over it (upgrade), uninstall, with checks. Unsigned per-user installer; nothing is uploaded.
$ErrorActionPreference = 'Stop'
$setup = Get-ChildItem release -Filter '*-Setup.exe' | Select-Object -First 1
if (-not $setup) { throw 'no installer found in release' }
$portable = Get-ChildItem release -Directory | Select-Object -First 1
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Sequence Studio'
$userData = Join-Path $env:APPDATA 'Sequence Studio'
$regKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SequenceStudio'
$problems = @()
function Check([bool]$ok, [string]$what) { if ($ok) { "ok    $what" } else { "FAIL  $what"; $script:problems += $what } }

"installer: $($setup.Name), $([math]::Round($setup.Length / 1MB, 1)) MiB"
New-Item -ItemType Directory -Force $userData | Out-Null
'kept' | Out-File (Join-Path $userData 'marker.txt')

$p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
Check ($p.ExitCode -eq 0) "silent install exits with 0 (was $($p.ExitCode))"
Check (Test-Path (Join-Path $installDir 'SequenceStudio.exe')) 'SequenceStudio.exe is in the per-user folder'
Check (Test-Path $regKey) 'the uninstall entry is registered for the current user'
$expected = (Get-ChildItem $portable.FullName -Recurse -File).Count
$found = (Get-ChildItem $installDir -Recurse -File | Where-Object { $_.Name -ne 'Uninstall.exe' }).Count
Check ($found -eq $expected) "installed $found files, the portable folder has $expected"
$hashA = (Get-FileHash (Join-Path $installDir 'SequenceStudio.exe') -Algorithm SHA256).Hash
$hashB = (Get-FileHash (Join-Path $portable.FullName 'SequenceStudio.exe') -Algorithm SHA256).Hash
Check ($hashA -eq $hashB) 'the installed program is byte for byte the portable one'

"--- start the installed program"
$profile = Join-Path $env:RUNNER_TEMP 'installed-profile'
$probe = node scripts/win-launch-probe.mjs (Join-Path $installDir 'SequenceStudio.exe') $profile
$probe
Check (($probe -join ' ') -match 'launched and drawn') 'the installed program starts and draws its window'

"--- install again over it (upgrade)"
$p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
Check ($p.ExitCode -eq 0) 'the second silent install exits with 0'
Check (Test-Path (Join-Path $userData 'marker.txt')) 'user data is untouched by the upgrade'
$probe = node scripts/win-launch-probe.mjs (Join-Path $installDir 'SequenceStudio.exe') $profile
Check (($probe -join ' ') -match 'launched and drawn') 'the upgraded program still starts and draws its window'

"--- uninstall"
$p = Start-Process -FilePath (Join-Path $installDir 'Uninstall.exe') -ArgumentList '/S', "_?=$installDir" -Wait -PassThru
Check ($p.ExitCode -eq 0) 'silent uninstall exits with 0'
Remove-Item (Join-Path $installDir 'Uninstall.exe') -Force -ErrorAction SilentlyContinue
Check (-not (Test-Path (Join-Path $installDir 'SequenceStudio.exe'))) 'the program files are gone'
Check (-not (Test-Path $regKey)) 'the uninstall entry is gone'
Check (Test-Path (Join-Path $userData 'marker.txt')) 'user data is kept by the uninstaller'
Remove-Item $userData -Recurse -Force -ErrorAction SilentlyContinue

if ($problems.Count -gt 0) { throw "Installer checks failed: $($problems -join '; ')" }
'all installer checks passed'
