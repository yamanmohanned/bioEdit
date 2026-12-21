# Diagnostics for the Windows workflow: starts the packaged program from several kinds of folder and reports what happens.
# Non-ASCII names are built from code points so that this file stays English-only text.
$ErrorActionPreference = 'Continue'
$release = Get-ChildItem release -Directory | Select-Object -First 1
if (-not $release) { 'no packaged folder found'; exit 0 }
$ar = { param($cps) -join ($cps | ForEach-Object { [char]$_ }) }
$word1 = & $ar @(0x0639, 0x064A, 0x0646, 0x0629)       # four Arabic letters
$word2 = & $ar @(0x0645, 0x0643, 0x0627, 0x0646)
$base = Join-Path $env:RUNNER_TEMP 'diag'
Remove-Item $base -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $base | Out-Null

function Try-Launch([string]$label, [string]$folder, [string[]]$extra) {
  $exe = Join-Path $folder 'SequenceStudio.exe'
  $longest = (Get-ChildItem $folder -Recurse -File | ForEach-Object { $_.FullName.Length } | Measure-Object -Maximum).Maximum
  "=== $label"
  "folder: $folder"
  "longest file path: $longest characters"
  $err = Join-Path $base "$label.err"
  $out = Join-Path $base "$label.out"
  $profile = Join-Path $base "$label-profile"
  $argsList = @('--no-sandbox', '--disable-gpu', "--user-data-dir=`"$profile`"") + $extra
  $p = Start-Process -FilePath $exe -ArgumentList $argsList -PassThru -RedirectStandardError $err -RedirectStandardOutput $out
  Start-Sleep -Seconds 8
  if ($p.HasExited) { "exited early with code $($p.ExitCode)" } else { 'still running after 8 s (started normally)'; Stop-Process -Id $p.Id -Force }
  'stderr:'; Get-Content $err -ErrorAction SilentlyContinue | Select-Object -First 8
  'stdout:'; Get-Content $out -ErrorAction SilentlyContinue | Select-Object -First 8
}

# A: spaces only
$a = Join-Path $base 'plain with spaces'
Copy-Item $release.FullName $a -Recurse
Try-Launch 'A-spaces' $a @()
# B: Arabic folder names, short parent
$b = Join-Path $base "$word1 $word2"
Copy-Item $release.FullName $b -Recurse
Try-Launch 'B-arabic-folder' $b @()
# C: Arabic folder name and an Arabic file name on the command line
$dataDir = Join-Path $base "$word2 data"
New-Item -ItemType Directory -Force $dataDir | Out-Null
$file = Join-Path $dataDir "$word1.fasta"
">a`nACGT`n>b`nACGA`n" | Out-File -Encoding ascii $file
Try-Launch 'C-arabic-folder-and-file' $b @("`"$file`"")
# D: the same layout as the failing test (temporary folder name with Arabic words and a space, then an Arabic folder name)
$d = Join-Path $base "sstudio-$word1 $word2-x\$word2 $word1 with spaces"
New-Item -ItemType Directory -Force (Split-Path $d) | Out-Null
Copy-Item $release.FullName $d -Recurse
Try-Launch 'D-test-layout' $d @()

# E to H: the layout of the failing packaged test, in the system temporary folder (a different drive from the checkout on the runner)
"TEMP = $env:TEMP"
"checkout drive: $((Get-Location).Drive.Name), temp drive: $((Get-Item $env:TEMP).PSDrive.Name)"
$tmpBase = Join-Path $env:TEMP "sstudio-$word1 $word2-diag"
Remove-Item $tmpBase -Recurse -Force -ErrorAction SilentlyContinue
$e = Join-Path $tmpBase "$word2 $word1 with spaces"
New-Item -ItemType Directory -Force $tmpBase | Out-Null
Copy-Item $release.FullName $e -Recurse
$runDir = Join-Path $tmpBase 'clean run'
New-Item -ItemType Directory -Force $runDir | Out-Null
$fileE = Join-Path $runDir "$word1.fasta"
">a`nACGT`n>b`nACGA`n" | Out-File -Encoding ascii $fileE
$base = $tmpBase   # work files of the next launches go here
Try-Launch 'E-temp-arabic-plain-args' $e @()
Try-Launch 'F-temp-arabic-test-args' $e @('--inspect=0', '--remote-debugging-port=0', '--disable-dev-shm-usage', "`"$fileE`"")
$g = Join-Path $env:TEMP 'sstudio-ascii-diag\ascii copy'
New-Item -ItemType Directory -Force (Split-Path $g) | Out-Null
Copy-Item $release.FullName $g -Recurse
Try-Launch 'G-temp-ascii-test-args' $g @('--inspect=0', '--remote-debugging-port=0', '--disable-dev-shm-usage')
# H: an Arabic profile folder that does not exist yet, as in the test
Try-Launch 'H-temp-arabic-with-file-only' $g @("`"$fileE`"")

# I to M: the way the tests start the program (Playwright), with copies made by PowerShell and by Node
function Probe([string]$label, [string]$folder, [string]$profile, [string]$file) {
  "=== $label"
  "folder: $folder"
  if ($file) { node scripts/win-launch-probe.mjs (Join-Path $folder 'SequenceStudio.exe') $profile $file } else { node scripts/win-launch-probe.mjs (Join-Path $folder 'SequenceStudio.exe') $profile }
}
$nodeCopy = Join-Path $tmpBase "$word2 node copy"
node -e "require('fs').cpSync(process.argv[1], process.argv[2], { recursive: true })" $release.FullName $nodeCopy
$pAr = Join-Path $runDir 'clean profile'
Probe 'I-ps-copy-arabic-playwright-arabic-args' $e $pAr $fileE
Probe 'J-ps-copy-arabic-playwright-plain-args' $e (Join-Path $base 'plain-profile') ''
Probe 'K-ps-copy-ascii-playwright-arabic-args' $g $pAr $fileE
Probe 'L-node-copy-arabic-playwright-plain-args' $nodeCopy (Join-Path $base 'plain-profile2') ''
Probe 'M-original-release-folder-playwright-arabic-args' $release.FullName $pAr $fileE
