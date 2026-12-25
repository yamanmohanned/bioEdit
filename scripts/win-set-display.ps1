# Sets the display of a hosted Windows runner to a size the end-to-end tests assume (the default there is small). Reports what it did.
param([int]$Width = 1920, [int]$Height = 1080)
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DisplayMode {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra; public int dmFields;
    public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight; public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2;
    public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Ansi)] public static extern bool EnumDisplaySettings(string device, int mode, ref DEVMODE dm);
  [DllImport("user32.dll", CharSet = CharSet.Ansi)] public static extern int ChangeDisplaySettings(ref DEVMODE dm, int flags);
  public static string Current() { DEVMODE dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE)); EnumDisplaySettings(null, -1, ref dm); return dm.dmPelsWidth + "x" + dm.dmPelsHeight + " at " + dm.dmDisplayFrequency + " Hz"; }
  public static string Set(int w, int h) {
    DEVMODE dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
    if (!EnumDisplaySettings(null, -1, ref dm)) return "could not read the current mode";
    dm.dmPelsWidth = w; dm.dmPelsHeight = h; dm.dmFields = 0x80000 | 0x100000;
    int r = ChangeDisplaySettings(ref dm, 0);
    return r == 0 ? "changed" : "refused with code " + r + " (0 means success, -2 means the mode is not supported)";
  }
}
"@
"before: $([DisplayMode]::Current())"
foreach ($size in @(@($Width, $Height), @(1920, 1080))) {
  $r = [DisplayMode]::Set($size[0], $size[1])
  "request $($size[0])x$($size[1]): $r"
  if ($r -eq 'changed') { break }
}
Start-Sleep -Seconds 2
"after: $([DisplayMode]::Current())"
Get-CimInstance Win32_VideoController | ForEach-Object { "adapter: $($_.Name), $($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)" }
