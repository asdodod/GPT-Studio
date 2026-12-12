$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$version = (Get-Content -LiteralPath (Join-Path $workspace 'package.json') -Raw | ConvertFrom-Json).version
$release = Join-Path $workspace '.data\release'
$installer = Join-Path $release "GPTStudio-Setup-$version.exe"
$hash = (Get-Content -LiteralPath (Join-Path $release 'SHA256SUMS.txt') -Raw).Split(' ')[0]
if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne $hash) { throw 'Installer checksum mismatch.' }

function Find-ExistingInstall {
    foreach ($hive in 'HKCU:', 'HKLM:') {
        foreach ($prefix in 'Software', 'Software\WOW6432Node') {
            $uninstall = "$hive\$prefix\Microsoft\Windows\CurrentVersion\Uninstall"
            Get-ItemProperty -Path "$uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match '^GPT Studio(?:$|\s)' }
        }
    }
}
if (@(Find-ExistingInstall).Count -or @(Get-Process -Name 'GPT Studio' -ErrorAction SilentlyContinue).Count) {
    throw 'Run the installer test in a Windows session without an existing GPT Studio installation or running instance.'
}

$sandbox = Join-Path $workspace ('.data\installer-smoke-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -Path $sandbox -ItemType Directory
$destination = Join-Path $sandbox 'install'
$executable = Join-Path $destination 'GPT Studio.exe'
$uninstaller = Join-Path $destination 'Uninstall GPT Studio.exe'
$originalCodex = $env:CODEX_HOME
$settings = Join-Path $env:APPDATA 'gpt-studio\settings.json'
$settingsHash = if (Test-Path -LiteralPath $settings -PathType Leaf) { (Get-FileHash -LiteralPath $settings).Hash }
try {
    $process = Start-Process -FilePath $installer -ArgumentList "/S /currentuser /D=$destination" -WindowStyle Hidden -PassThru
    if (-not $process.WaitForExit(60000) -or $process.ExitCode -ne 0) { throw 'Silent installer did not complete successfully.' }
    if (-not (Test-Path -LiteralPath $executable -PathType Leaf)) { throw 'App was not installed at the requested location.' }
    foreach ($name in 'resources\app.asar', 'resources\codex\bin\codex.exe') {
        $expected = Get-FileHash -LiteralPath (Join-Path (Join-Path $release 'win-unpacked') $name)
        $actual = Get-FileHash -LiteralPath (Join-Path $destination $name)
        if ($actual.Hash -ne $expected.Hash) { throw "Installed file differs: $name" }
    }
    $entry = @(Find-ExistingInstall | Where-Object { $_.DisplayVersion -eq $version })
    if (-not $entry.Count) { throw 'The installation did not register its version.' }

    $env:CODEX_HOME = Join-Path $sandbox 'codex-home'
    $null = New-Item -Path $env:CODEX_HOME -ItemType Directory
    & (Join-Path $PSScriptRoot 'smoke-packaged.ps1') -Executable $executable
} finally {
    $env:CODEX_HOME = $originalCodex
    if (Test-Path -LiteralPath $uninstaller -PathType Leaf) {
        $process = Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -PassThru
        if (-not $process.WaitForExit(60000) -or $process.ExitCode -ne 0) { throw 'Silent uninstaller did not complete successfully.' }
        $deadline = [DateTime]::UtcNow.AddSeconds(20)
        while ((Test-Path -LiteralPath $executable) -or @(Find-ExistingInstall).Count) {
            if ([DateTime]::UtcNow -ge $deadline) { throw 'The test installation remains after uninstall.' }
            Start-Sleep -Milliseconds 250
        }
    }
}
if ($settingsHash -and (Get-FileHash -LiteralPath $settings).Hash -ne $settingsHash) { throw 'The normal profile changed during installer verification.' }
Write-Output 'Verified installer, first launch with an empty Codex profile, and uninstaller.'
