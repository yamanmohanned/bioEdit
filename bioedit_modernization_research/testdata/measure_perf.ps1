# Load-time and memory measurements for the SANDBOX copy of BioEdit.
# Launches BioEdit with a file on the command line (no keystrokes or clicks are sent),
# waits until CPU use stops, records timings and memory, then ends that sandbox process.
param(
    [string[]]$Files = @('', 'transforms.fasta', 'perf_100x1500.fasta', 'perf_2000x1500.fasta',
                         'perf_10000x1500.fasta', 'perf_single_4600kb.fasta'),
    [int]$Repeats = 3,
    [int]$TimeoutSec = 180
)
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$exe = Join-Path $root 'sandbox\BioEdit\BioEdit.exe'
$work = Join-Path $root 'sandbox\work\gui'
$out = Join-Path $root 'bioedit_modernization_research\evidence\performance.csv'

if (Get-Process BioEdit -ErrorAction SilentlyContinue) { throw 'Close every BioEdit window before measuring.' }

$rows = foreach ($name in $Files) {
    foreach ($run in 1..$Repeats) {
        $sw = [Diagnostics.Stopwatch]::StartNew()
        if ($name) {
            $file = Join-Path $work $name
            $p = Start-Process -FilePath $exe -ArgumentList $file -WorkingDirectory (Split-Path $exe) -PassThru
        } else {
            $p = Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -PassThru
        }
        $null = $p.WaitForInputIdle($TimeoutSec * 1000)
        $idleMs = $sw.ElapsedMilliseconds
        $lastCpu = -1.0; $stableSince = $sw.ElapsedMilliseconds; $settled = $false
        while ($sw.Elapsed.TotalSeconds -lt $TimeoutSec) {
            Start-Sleep -Milliseconds 200
            $p.Refresh()
            if ($p.HasExited) { break }
            $cpu = $p.TotalProcessorTime.TotalMilliseconds
            if ($cpu - $lastCpu -gt 20) { $lastCpu = $cpu; $stableSince = $sw.ElapsedMilliseconds }
            elseif ($p.Responding -and ($sw.ElapsedMilliseconds - $stableSince) -ge 2000) { $settled = $true; break }
        }
        $p.Refresh()
        $row = [pscustomobject]@{
            file = $(if ($name) { $name } else { '(no file)' })
            bytes = $(if ($name) { (Get-Item $file).Length } else { 0 })
            run = $run
            input_idle_ms = $idleMs
            settled_ms = $(if ($settled) { $stableSince } else { $null })
            cpu_ms = $(if (-not $p.HasExited) { [int]$p.TotalProcessorTime.TotalMilliseconds })
            working_set_mb = $(if (-not $p.HasExited) { [math]::Round($p.WorkingSet64 / 1MB, 1) })
            peak_working_set_mb = $(if (-not $p.HasExited) { [math]::Round($p.PeakWorkingSet64 / 1MB, 1) })
            private_mb = $(if (-not $p.HasExited) { [math]::Round($p.PrivateMemorySize64 / 1MB, 1) })
            exited_by_itself = $p.HasExited
            settled = $settled
        }
        if (-not $p.HasExited) { $p | Stop-Process -Force -Confirm:$false; $p.WaitForExit(10000) | Out-Null }
        Start-Sleep -Milliseconds 800
        $row
    }
}
$rows | Export-Csv -Path $out -NoTypeInformation -Encoding utf8
$rows | Format-Table file, run, input_idle_ms, settled_ms, cpu_ms, working_set_mb, private_mb, settled -AutoSize | Out-String -Width 200
