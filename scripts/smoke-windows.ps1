$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Only run on a clean Windows CI runner' }
$data = Join-Path $env:APPDATA 'com.sandglass.workbench'
if (Test-Path $data) { throw 'Expected a fresh profile' }
$dir = Join-Path $env:RUNNER_TEMP '流沙 Preview'
$setup = Get-Item 'src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*.exe'
$install = Start-Process $setup.FullName -ArgumentList "/S /D=$dir" -PassThru -Wait
if ($install.ExitCode -ne 0) { throw "NSIS exited with $($install.ExitCode)" }
$exe = Join-Path $dir 'sandglass.exe'
$bridge = Join-Path $dir 'mcp/sandglass-mcp.mjs'
if (!(Test-Path $bridge)) { throw 'Missing MCP bridge' }
$app = Start-Process $exe -PassThru
try {
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep 1
        $app.Refresh()
        if ($app.HasExited) { throw "Unexpected exit $($app.ExitCode)" }
        if ($app.MainWindowHandle -and (Test-Path "$data/sandglass.db")) {
            Write-Host "Window ready: $($app.MainWindowTitle)"
            break
        }
    }
    if (!$app.MainWindowHandle -or !(Test-Path "$data/sandglass.db")) { throw 'Window or database missing' }
} finally {
    if (!$app.HasExited) { $app.Kill(); $app.WaitForExit() }
}
