$ErrorActionPreference = 'Stop'
$gptStudioRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$gptStudioTarget = [IO.Path]::GetFullPath((Join-Path $gptStudioRoot 'gpt studio test'))
$gptStudioStage = [IO.Path]::GetFullPath((Join-Path $gptStudioRoot '.data\build\win-unpacked'))
$gptStudioLegacy = [IO.Path]::GetFullPath((Join-Path $gptStudioRoot 'dist'))
function Assert-GptStudioPath([string]$Candidate, [string]$ExpectedRelative) {
    $expected = [IO.Path]::GetFullPath((Join-Path $gptStudioRoot $ExpectedRelative))
    if ($Candidate -ne $expected -or -not $Candidate.StartsWith($gptStudioRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "Unsafe build path: $Candidate" }
    $probe = $Candidate
    while ($probe -and $probe -ne $gptStudioRoot) {
        if ((Test-Path -LiteralPath $probe) -and ((Get-Item -LiteralPath $probe -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Build path contains a link: $probe" }
        $probe = [IO.Path]::GetDirectoryName($probe)
    }
}
Assert-GptStudioPath $gptStudioTarget 'gpt studio test'
Assert-GptStudioPath $gptStudioStage '.data\build\win-unpacked'
Assert-GptStudioPath $gptStudioLegacy 'dist'
Push-Location $gptStudioRoot
try {
    & npm.cmd run prepare:viewer
    if ($LASTEXITCODE -ne 0) { throw '3D viewer build failed.' }
    & npm.cmd run prepare:codex
    if ($LASTEXITCODE -ne 0) { throw 'Codex preparation failed.' }
    & (Join-Path $gptStudioRoot 'node_modules\.bin\electron-builder.cmd') --dir --publish never
    if ($LASTEXITCODE -ne 0) { throw 'Application build failed. The current test folder has been preserved.' }
    if (-not (Test-Path -LiteralPath (Join-Path $gptStudioStage 'GPT Studio.exe') -PathType Leaf)) { throw 'Built application is missing.' }
    $targetExe = Join-Path $gptStudioTarget 'GPT Studio.exe'
    $running = @(Get-Process -Name 'GPT Studio' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $targetExe })
    # Never close a live task while replacing the application. A completed build
    # remains in staging if the user starts work before deployment reaches here.
    if ($running.Count) {
        $gptStudioRunningIds = @($running.Id)
        $gptStudioActiveWorkers = @(Get-CimInstance Win32_Process -Filter "Name='codex.exe'" | Where-Object { $_.ParentProcessId -in $gptStudioRunningIds -and $_.CommandLine -match '\bapp-server\b' })
        if ($gptStudioActiveWorkers.Count) { throw 'Build is ready in .data/build/win-unpacked. GPT Studio is running a task; it was left open. Apply the update after the task finishes.' }
    }
    foreach ($process in $running) {
        if ($process.MainWindowHandle -ne 0) {
            $null = $process.CloseMainWindow()
            if (-not $process.WaitForExit(10000)) { throw 'Close GPT Studio in the test folder and run the build again.' }
        }
    }
    $shutdownDeadline = [DateTime]::UtcNow.AddSeconds(10)
    while (@(Get-Process -Name 'GPT Studio' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $targetExe }).Count) {
        if ([DateTime]::UtcNow -ge $shutdownDeadline) { throw 'GPT Studio is still using the test folder. Close it and retry.' }
        Start-Sleep -Milliseconds 100
    }
    Assert-GptStudioPath $gptStudioTarget 'gpt studio test'
    Assert-GptStudioPath $gptStudioStage '.data\build\win-unpacked'
    if (Test-Path -LiteralPath $gptStudioTarget) { Remove-Item -LiteralPath $gptStudioTarget -Recurse -Force }
    Move-Item -LiteralPath $gptStudioStage -Destination $gptStudioTarget
    # Only the former generated release directory is removed. User data is in AppData.
    if (Test-Path -LiteralPath $gptStudioLegacy) {
        $legacyFiles = @(Get-ChildItem -LiteralPath $gptStudioLegacy -Force)
        $unexpected = @($legacyFiles | Where-Object { $_.Name -notmatch '^((GPTStudio|StudioCodex)-.*\.(exe|zip|blockmap)|GPTStudio-\d+\.\d+\.\d+-x64|win-unpacked|builder-.*\.ya?ml|SHA256SUMS.*|latest\.yml|.*\.sha256)$' })
        if ($unexpected.Count) { throw "Unexpected files in old dist directory; cleanup stopped: $($unexpected.Name -join ', ')" }
        Assert-GptStudioPath $gptStudioLegacy 'dist'
        Remove-Item -LiteralPath $gptStudioLegacy -Recurse -Force
    }
    Write-Output "Updated: $gptStudioTarget\GPT Studio.exe"
} finally { Pop-Location }
