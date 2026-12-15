$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Only run on a clean Windows CI runner' }
$data = Join-Path $env:APPDATA 'com.sandglass.workbench'
if (Test-Path $data) { throw 'Expected a fresh profile' }
# Match the reported installation: Node on D:, roaming data on C:, Unicode and spaces.
$nodeDir = 'D:\流沙 Node'
New-Item -ItemType Directory $nodeDir | Out-Null
Copy-Item (Get-Command node.exe).Source $nodeDir
$env:Path = "$nodeDir;$env:Path"
$dir = Join-Path $env:RUNNER_TEMP '流沙 Preview'
$setup = Get-Item 'src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*.exe'
$install = Start-Process $setup.FullName -ArgumentList "/S /D=$dir" -PassThru -Wait
if ($install.ExitCode -ne 0) { throw "NSIS exited with $($install.ExitCode)" }
$exe = Join-Path $dir 'sandglass.exe'
$bridge = Join-Path $dir 'mcp/sandglass-mcp.mjs'
if (!(Test-Path $bridge)) { throw 'Missing MCP bridge' }
$access = Join-Path $data 'agent-access'
$config = Join-Path $data 'agent.json'
# Process.MainWindowHandle can select the single-instance helper instead of the workbench.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class PreviewWindow {
    private delegate bool Visitor(IntPtr window, IntPtr context);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visitor visitor, IntPtr context);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder title, int capacity);

    public static string FindWorkbench(uint processId) {
        string match = null;
        EnumWindows((window, context) => {
            GetWindowThreadProcessId(window, out uint owner);
            if (owner != processId || !IsWindowVisible(window)) return true;
            var title = new StringBuilder(256);
            GetWindowText(window, title, title.Capacity);
            if (title.ToString() != "流沙 · Sandglass") return true;
            match = title.ToString();
            return false;
        }, IntPtr.Zero);
        return match;
    }
}
'@

function Start-Preview([bool]$enabled) {
    $previous = (Get-Item -LiteralPath $config -ErrorAction SilentlyContinue).LastWriteTimeUtc
    $app = Start-Process $exe -PassThru
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep 1
        $app.Refresh()
        if ($app.HasExited) { throw "Unexpected exit $($app.ExitCode)" }
        $marker = Get-Item -LiteralPath $config -ErrorAction SilentlyContinue
        $ready = $marker.Length -gt 0 -and $marker.LastWriteTimeUtc -ne $previous
        $title = [PreviewWindow]::FindWorkbench($app.Id)
        if ($title -and
            (Test-Path "$data/sandglass.db") -and (Test-Path $access) -and (!$enabled -or $ready)) {
            Write-Host "Window ready: $title (PID $($app.Id), visible)"
            return $app
        }
    }
    $app.Kill()
    throw "Startup timeout: PID $($app.Id), visible workbench '$title', access $(Test-Path $access), bridge $(Test-Path $config)"
}

function Test-Bridge([string]$method, [hashtable]$params, [string]$expected, [bool]$reject = $false) {
    $request = @{ jsonrpc = '2.0'; id = 1; method = 'tools/call'; params = @{ name = $method; arguments = $params } }
    $response = $request | ConvertTo-Json -Depth 5 -Compress | node $bridge | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$response.result -or [bool]$response.result.isError -ne $reject -or
        $response.result.content[0].text -notmatch $expected) {
        throw "Unexpected MCP result for $method (expected error: $reject)"
    }
    Write-Host "MCP $method OK (expected error: $reject)"
}

$app = Start-Preview $false
try {
    if ((Get-Content -Raw $access) -ne 'disabled' -or (Test-Path $config)) { throw 'MCP must start disabled' }
    Test-Bridge get_today @{} '关着' $true
    $second = Start-Process $exe -PassThru
    if (!$second.WaitForExit(15000) -or $app.HasExited) { throw 'Single-instance check failed' }
} finally {
    if (!$app.HasExited) { $app.Kill(); $app.WaitForExit() }
}

# Only this disposable, initially empty CI profile is opted in. Never read or print the token.
Set-Content $access enabled -NoNewline -Encoding utf8NoBOM
$env:SANDGLASS_MCP_LIVE_ONLY = '1'
$project = 'Windows CI 资料'
$task = '重启后复查'
try {
    # Elevated hosted runners ignore WebView2 environment overrides. Apply only to
    # this test executable on the disposable VM, only while creating its webviews.
    $key = 'HKLM:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
    if (!(Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
    New-ItemProperty -Path $key -Name sandglass.exe -Value '--remote-debugging-port=9248' -PropertyType String | Out-Null
    try { $app = Start-Preview $true }
    finally { Remove-ItemProperty -Path $key -Name sandglass.exe }
    $acl = Get-Acl $config
    $rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $matchesUser = $rules.Count -eq 1 -and $rules[0].IdentityReference.Value -eq $user.Value
    $allowed = $rules.Count -eq 1 -and $rules[0].AccessControlType -eq 'Allow' -and !$rules[0].IsInherited
    Write-Host "ACL protected=$($acl.AreAccessRulesProtected), rules=$($rules.Count), current user=$matchesUser, explicit allow=$allowed"
    if (!$acl.AreAccessRulesProtected -or !$matchesUser -or !$allowed) {
        throw 'MCP connection file is not restricted to the current account'
    }
    Test-Bridge get_today @{} 'todo'
    node ./scripts/check-windows-preview.mjs $bridge
    if ($LASTEXITCODE -ne 0 -or ![PreviewWindow]::FindWorkbench($app.Id)) { throw 'Installed app checks failed' }
    Test-Bridge create_project @{ title = $project } 'id'
    Test-Bridge add_task @{ project_id = $project; title = $task } 'id'
    $app.Kill()
    $app.WaitForExit()
    $app = Start-Preview $true
    Test-Bridge get_project @{ project_id = $project } $task
    $app.Kill()
    $app.WaitForExit()
    Remove-Item Env:SANDGLASS_MCP_LIVE_ONLY
    Test-Bridge get_project @{ project_id = $project } "(?s)$task.*只读"
    Test-Bridge add_task @{ title = 'Forbidden' } '写入需要' $true
} finally {
    if (!$app.HasExited) { $app.Kill(); $app.WaitForExit() }
    Set-Content $access disabled -NoNewline -Encoding utf8NoBOM
}
Test-Bridge get_today @{} '关着' $true
