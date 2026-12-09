param([string]$Target = 'x86_64-pc-windows-msvc')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$PreviousDirectory = Get-Location
$StagingRoot = $null

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE." }
}

try {
    Set-Location $ProjectRoot
    if ($env:OS -ne 'Windows_NT') { throw 'Run this script on Windows. See docs/BUILDING.md for cross compilation.' }
    if ($Target -notin @('x86_64-pc-windows-msvc','x86_64-pc-windows-gnu','x86_64-pc-windows-gnullvm')) {
        throw 'This package supports Windows x64 targets.'
    }
    foreach ($Tool in @('rustc','cargo','go')) {
        if (-not (Get-Command $Tool -ErrorAction SilentlyContinue)) { throw "$Tool is missing. Read docs/BUILDING.md for the build prerequisites." }
    }
    $GoVersion = & go version
    if ($LASTEXITCODE -ne 0 -or $GoVersion -notmatch '^go version go\d+\.\d+') { throw 'Install the Go programming language toolchain.' }
    Write-Host 'Checking the save engine...' -ForegroundColor Cyan
    Push-Location (Join-Path $ProjectRoot 'engine')
    try {
        Invoke-Checked 'go' @('test','-buildvcs=false','./...')
        Invoke-Checked 'go' @('vet','-buildvcs=false','./...')
        $BackendDirectory = Join-Path $ProjectRoot 'src-tauri\binaries'
        New-Item -ItemType Directory -Force $BackendDirectory | Out-Null
        $Backend = Join-Path $BackendDirectory "ForgeCore-$Target.exe"
        $OldGoOs = $env:GOOS; $OldGoArch = $env:GOARCH; $OldCgo = $env:CGO_ENABLED
        try {
            $env:GOOS = 'windows'; $env:GOARCH = 'amd64'; $env:CGO_ENABLED = '0'
            Invoke-Checked 'go' @('build','-buildvcs=false','-trimpath','-ldflags=-s -w','-o',$Backend,'.')
        } finally { $env:GOOS=$OldGoOs; $env:GOARCH=$OldGoArch; $env:CGO_ENABLED=$OldCgo }
        $Protocol = & $Backend version | ConvertFrom-Json
        if ($LASTEXITCODE -ne 0 -or -not $Protocol.ok -or $Protocol.data.version -ne '2.8.0-wpf') { throw 'The save engine failed the required protocol/version check.' }
    } finally { Pop-Location }

    Write-Host 'Checking the Rust session layer...' -ForegroundColor Cyan
    Invoke-Checked 'cargo' @('test','--locked','-p','ffxv-editor-core')
    $StagingRoot = Join-Path ([IO.Path]::GetTempPath()) ('ffxv-package-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory $StagingRoot | Out-Null
    $LifecycleTest = Join-Path $StagingRoot 'operation-gate-tests.exe'
    Invoke-Checked 'rustc' @('--edition=2021','--test','src-tauri\src\operation_gate.rs','-o',$LifecycleTest)
    Invoke-Checked $LifecycleTest @()
    if (Get-Command node -ErrorAction SilentlyContinue) {
        Invoke-Checked 'node' @('--test',(Join-Path $ProjectRoot 'tests\ui_logic.test.mjs'))
    }

    Write-Host 'Building the Rust/Tauri desktop application...' -ForegroundColor Cyan
    $MetadataJson = & cargo metadata --locked --format-version 1
    if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the build directory and WebView2 loader dependency.' }
    $Metadata = $MetadataJson | ConvertFrom-Json
    Invoke-Checked 'cargo' @('build','--locked','--release','-p','ffxv-comrades-editor','--target',$Target)
    $Executable = Join-Path $Metadata.target_directory "$Target\release\FFXV_COMRADES_Save_Editor.exe"
    if (-not (Test-Path $Executable)) { throw 'The editor EXE was not produced.' }
    $Config = Get-Content (Join-Path $ProjectRoot 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json
    $Version = [string]$Config.version
    if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'The desktop configuration has an invalid package version.' }
    $PackageName = "FFXV_COMRADES_Rust_v${Version}_Windows_x64"
    # Package a fresh directory. Reusing dist's old portable folder can silently
    # include stale binaries or unrelated saves copied there by the developer.
    $Portable = Join-Path $StagingRoot $PackageName
    New-Item -ItemType Directory $Portable | Out-Null
    Copy-Item $Executable (Join-Path $Portable 'FFXV_COMRADES_Save_Editor.exe') -Force
    Copy-Item $Backend (Join-Path $Portable 'ForgeCore.exe') -Force
    # GNU/LLVM builds import this DLL. Include the matched x64 loader for every
    # portable build so a successful compile cannot leave a missing dependency.
    $WebViewPackage = @($Metadata.packages | Where-Object { $_.name -eq 'webview2-com-sys' })[0]
    $WebViewLoader = Join-Path (Split-Path -Parent $WebViewPackage.manifest_path) 'x64\WebView2Loader.dll'
    if (-not (Test-Path $WebViewLoader)) { throw 'The x64 WebView2Loader.dll is missing from the resolved dependency.' }
    Copy-Item $WebViewLoader (Join-Path $Portable 'WebView2Loader.dll') -Force
    Copy-Item (Join-Path $ProjectRoot 'QUICK-START.txt') $Portable -Force
    Copy-Item (Join-Path $ProjectRoot 'THIRD-PARTY-NOTICES.md') $Portable -Force
    Copy-Item (Join-Path $ProjectRoot 'THIRD-PARTY-LICENSES.txt') $Portable -Force
    Copy-Item (Join-Path $ProjectRoot 'docs\VALIDATION.md') $Portable -Force
    Copy-Item (Join-Path $ProjectRoot 'docs\REVIEW-2.0.1.md') $Portable -Force
    Copy-Item (Join-Path $ProjectRoot 'docs\UI_REVIEW.md') $Portable -Force
    $HashLines = foreach ($FileName in @('FFXV_COMRADES_Save_Editor.exe','ForgeCore.exe','WebView2Loader.dll')) {
        $Hash = (Get-FileHash (Join-Path $Portable $FileName) -Algorithm SHA256).Hash.ToLowerInvariant()
        "$Hash  $FileName"
    }
    $HashLines | Set-Content (Join-Path $Portable 'SHA256SUMS.txt') -Encoding ASCII
    $Distribution = Join-Path $ProjectRoot 'dist'
    New-Item -ItemType Directory -Force $Distribution | Out-Null
    $Zip = Join-Path $Distribution "$PackageName.zip"
    Compress-Archive -Path $Portable -DestinationPath $Zip -Force
    Write-Host "Ready: $Zip" -ForegroundColor Green
    Write-Host 'Extract the entire ZIP, then open FFXV_COMRADES_Save_Editor.exe.'
} finally {
    Set-Location $PreviousDirectory
    if ($null -ne $StagingRoot -and (Test-Path $StagingRoot)) {
        Remove-Item -LiteralPath $StagingRoot -Recurse -Force
    }
}

