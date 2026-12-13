param(
    [ValidateSet('team', 'selection', 'ads', 'listing', 'developer', 'tester')]
    [string]$Role = 'team'
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) { $nodeCommand.Source } else { Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe' }
if (-not (Test-Path -LiteralPath $nodePath)) { throw 'Node.js was not found. Open this project in Codex to use the agents.' }
Set-Location -LiteralPath $projectRoot
$roleArgs = @('interactive', $Role)
if ($Role -eq 'listing') {
    $imageRoot = Join-Path $projectRoot 'outputs/出图'
    $choice = & (Join-Path $PSScriptRoot 'Select-ListingTask.ps1') -ImageRoot $imageRoot
    if (-not $choice) { return }
    if ($choice -ne 'generic') {
        $desktop = [Environment]::GetFolderPath('DesktopDirectory')
        $roleArgs += @('--listing-images', $choice, (Join-Path $desktop '写文案指令.txt'))
    }
}
& $nodePath (Join-Path $PSScriptRoot 'agent-runtime.cjs') @roleArgs
if ($LASTEXITCODE -ne 0) { throw ('Codex exited with code ' + $LASTEXITCODE) }
