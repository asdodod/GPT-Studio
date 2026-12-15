import {spawn} from 'node:child_process';
import path from 'node:path';

// Studio stops drawing while minimized. Only restore a unique Studio window,
// without activating it. EOF also releases the window if the caller exits.
const guard=String.raw`$ErrorActionPreference = 'Stop'
$windows = @(Get-Process -Name RobloxStudioBeta -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
if ($windows.Count -ne 1) { return }
$studio = $windows[0]
$handle = $studio.MainWindowHandle
Add-Type -Namespace Thumbnail -Name Window -MemberDefinition '
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int cmd);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();'
if (![Thumbnail.Window]::IsIconic($handle)) { return }
try {
  [void][Thumbnail.Window]::ShowWindowAsync($handle,4)
  Start-Sleep -Milliseconds 1600
  [Console]::WriteLine('ready')
  [void][Console]::ReadLine()
} finally {
  $studio.Refresh()
  if (!$studio.HasExited -and $studio.MainWindowHandle -eq $handle -and [Thumbnail.Window]::GetForegroundWindow() -ne $handle) {
    [void][Thumbnail.Window]::ShowWindowAsync($handle,7)
  }
}`;

export async function withStudioViewport(work) {
  if(process.platform!=='win32')return work();
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const child=spawn(exe,['-NoProfile','-NonInteractive','-Command',guard],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  child.stdin.on('error',()=>{});
  const closed=new Promise(resolve=>{child.once('close',resolve);child.once('error',resolve)});
  const ready=new Promise(resolve=>child.stdout.once('data',resolve));
  let timer;
  try{
    await Promise.race([closed,ready,new Promise(resolve=>{timer=setTimeout(resolve,6000)})]);
    return await work();
  }finally{
    clearTimeout(timer);
    child.stdin.end('\n');
    await closed;
  }
}
