<#
 Creates a Sequence Studio shortcut for the portable folder this script sits in. The shortcut uses the program's own icon.
 Usage (PowerShell):
   .\Create-Shortcut.ps1                 # desktop shortcut
   .\Create-Shortcut.ps1 -Location StartMenu
 Nothing is installed, no registry entry is written and nothing is sent anywhere.
#>
param([ValidateSet('Desktop', 'StartMenu')][string]$Location = 'Desktop')
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'SequenceStudio.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw "SequenceStudio.exe was not found next to this script ($PSScriptRoot)." }
$icon = Join-Path $PSScriptRoot 'resources\app\branding\sequence-studio-icon.ico'
$folder = if ($Location -eq 'Desktop') { [Environment]::GetFolderPath('Desktop') } else { Join-Path ([Environment]::GetFolderPath('Programs')) '' }
$link = Join-Path $folder 'Sequence Studio.lnk'
$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($link)
$sc.TargetPath = $exe
$sc.WorkingDirectory = $PSScriptRoot
$sc.Description = 'Sequence Studio'
$sc.IconLocation = if (Test-Path -LiteralPath $icon) { "$icon,0" } else { "$exe,0" }
$sc.Save()
Write-Output "Created $link"
