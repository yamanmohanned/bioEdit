# Which programs hold a file open (Windows Restart Manager), and which program processes are alive.
# A diagnostic for window tests: it changes nothing. Usage: win-who-holds.ps1 <path of a locked file>
param([Parameter(Mandatory = $true)][string]$Path)
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class RmWho {
  [StructLayout(LayoutKind.Sequential)] public struct FILETIME { public uint lo; public uint hi; }
  [StructLayout(LayoutKind.Sequential)] public struct RM_UNIQUE_PROCESS { public int dwProcessId; public FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType; public uint AppStatus; public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int flags, string key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint nFiles, string[] files, uint nApps, RM_UNIQUE_PROCESS[] apps, uint nSvc, string[] svcs);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] info, out uint reasons);
  public static string Who(string path) {
    uint h;
    int r = RmStartSession(out h, 0, Guid.NewGuid().ToString());
    if (r != 0) return "RmStartSession failed: " + r;
    try {
      r = RmRegisterResources(h, 1, new string[] { path }, 0, null, 0, null);
      if (r != 0) return "RmRegisterResources failed: " + r;
      uint needed = 0, count = 0, reasons;
      r = RmGetList(h, out needed, ref count, null, out reasons);
      if (r == 0) return "Restart Manager: no program holds the file";
      if (r != 234) return "RmGetList failed: " + r;
      RM_PROCESS_INFO[] info = new RM_PROCESS_INFO[needed + 4];
      count = (uint)info.Length;
      r = RmGetList(h, out needed, ref count, info, out reasons);
      if (r != 0) return "RmGetList (second call) failed: " + r;
      StringBuilder sb = new StringBuilder("Restart Manager: held by ");
      for (int i = 0; i < count; i++) sb.Append("[pid " + info[i].Process.dwProcessId + " " + info[i].strAppName + "] ");
      return sb.ToString();
    } finally { RmEndSession(h); }
  }
}
'@
"file: $Path"
"exists: $(Test-Path -LiteralPath $Path)"
try { [RmWho]::Who($Path) } catch { "Restart Manager call failed: $($_.Exception.Message)" }
"program processes alive (electron or Sequence Studio):"
Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'electron|Sequence' } | ForEach-Object {
  $c = [string]$_.CommandLine
  if ($c.Length -gt 220) { $c = $c.Substring(0, 220) + '...' }
  '  pid {0} parent {1} {2} started {3} :: {4}' -f $_.ProcessId, $_.ParentProcessId, $_.Name, $_.CreationDate, $c
}
