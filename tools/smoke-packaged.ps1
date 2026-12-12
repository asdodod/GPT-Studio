param([string]$Executable)
$ErrorActionPreference = 'Stop'
$gptStudioRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$gptStudioExecutable = if ($Executable) { [System.IO.Path]::GetFullPath($Executable) } else { Join-Path $gptStudioRoot 'gpt studio test\GPT Studio.exe' }
if (-not (Test-Path -LiteralPath $gptStudioExecutable -PathType Leaf)) { throw 'Run npm run build first.' }
$gptStudioVersionInfo = (Get-Item -LiteralPath $gptStudioExecutable).VersionInfo
if ($gptStudioVersionInfo.FileDescription -ne 'GPT Studio' -or $gptStudioVersionInfo.ProductName -ne 'GPT Studio') { throw 'Windows executable identity must be GPT Studio.' }
$gptStudioTestRoot = Join-Path $gptStudioRoot ('.data\packaged-smoke\' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $gptStudioTestRoot -Force | Out-Null
$gptStudioOldData = $env:GPT_STUDIO_SMOKE_DATA
$gptStudioOldOutput = $env:GPT_STUDIO_SMOKE_OUTPUT
try {
    $env:GPT_STUDIO_SMOKE_DATA = Join-Path $gptStudioTestRoot 'user-data'
    $env:GPT_STUDIO_SMOKE_OUTPUT = Join-Path $gptStudioTestRoot 'screenshots'
    $gptStudioOutLog = Join-Path $gptStudioTestRoot 'stdout.log'
    $gptStudioErrorLog = Join-Path $gptStudioTestRoot 'stderr.log'
    $gptStudioProcess = Start-Process -FilePath $gptStudioExecutable -ArgumentList '--smoke-test','--disable-gpu' -WorkingDirectory $gptStudioRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $gptStudioOutLog -RedirectStandardError $gptStudioErrorLog
    if (-not $gptStudioProcess.WaitForExit(60000)) {
        Stop-Process -Id $gptStudioProcess.Id
        throw 'Packaged application did not finish its checks within 60 seconds.'
    }
    Get-Content -LiteralPath $gptStudioOutLog
    if ((Get-Item -LiteralPath $gptStudioErrorLog).Length) { Get-Content -LiteralPath $gptStudioErrorLog }
    if ($null -ne $gptStudioProcess.ExitCode -and $gptStudioProcess.ExitCode -ne 0) { throw "Packaged checks failed with exit code $($gptStudioProcess.ExitCode)." }
    if (-not (Select-String -LiteralPath $gptStudioOutLog -SimpleMatch '"smoke":"passed"' -Quiet)) { throw 'Packaged checks did not report success.' }
    $env:GPT_STUDIO_SMOKE_DATA = Join-Path $gptStudioTestRoot 'visible-window-data'
    New-Item -ItemType Directory -Path $env:GPT_STUDIO_SMOKE_DATA -Force | Out-Null
    $gptStudioWindowCheck = Start-Process -FilePath $gptStudioExecutable -ArgumentList '--launch-check','--disable-gpu' -WorkingDirectory $gptStudioRoot -WindowStyle Hidden -PassThru
    if (-not $gptStudioWindowCheck.WaitForExit(60000)) { Stop-Process -Id $gptStudioWindowCheck.Id; throw 'Normal window launch check timed out.' }
    if ($null -ne $gptStudioWindowCheck.ExitCode -and $gptStudioWindowCheck.ExitCode -ne 0) { throw 'Normal window launch failed.' }
    $gptStudioWindowResult = Get-Content -LiteralPath (Join-Path $env:GPT_STUDIO_SMOKE_DATA 'launch-check.json') -Raw | ConvertFrom-Json
    if (-not $gptStudioWindowResult.visible -or $gptStudioWindowResult.minimized -or -not $gptStudioWindowResult.nativeWindow -or -not $gptStudioWindowResult.rendererReady) { throw 'The normal launch did not open a visible ready window.' }
    Write-Output 'Windows identity and normal visible launch passed.'
} finally {
    $env:GPT_STUDIO_SMOKE_DATA = $gptStudioOldData
    $env:GPT_STUDIO_SMOKE_OUTPUT = $gptStudioOldOutput
}
