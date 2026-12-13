param([string]$CsvPath, [switch]$NoOpen)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
if (-not $CsvPath) {
    Add-Type -AssemblyName System.Windows.Forms
    $picker = New-Object System.Windows.Forms.OpenFileDialog
    $picker.Title = '选择单份美国站 Amazon Ads CSV'
    $picker.Filter = 'CSV 广告报表 (*.csv)|*.csv'
    $picker.InitialDirectory = Join-Path $projectRoot 'ads-mvp/examples'
    try {
        if ($picker.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { return }
        $CsvPath = $picker.FileName
    } finally {
        $picker.Dispose()
    }
}
$node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $node) {
    # Desktop shortcuts do not inherit the Node.js path injected into Codex sessions.
    $candidates = @(
        (Join-Path $env:ProgramFiles 'nodejs/node.exe')
        (Join-Path ([Environment]::GetFolderPath('UserProfile')) '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe')
    )
    $node = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (-not $node) { throw '找不到 Node.js。请安装 Node.js，或在 Codex 中从项目目录运行分析命令。' }
$cli = Join-Path $projectRoot 'ads-mvp/src/cli.cjs'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$json = & $node $cli $CsvPath
if ($LASTEXITCODE -ne 0) { throw '报表校验失败。请根据上方提示检查 CSV。' }
$report = ($json -join [Environment]::NewLine) | ConvertFrom-Json
function Format-Ratio($value, $unit) {
    if ($null -eq $value) { return '未定义（分母为零）' }
    return "$value$unit"
}
$lines = @(
    'Amazon Ads 活动诊断'
    ('来源文件  ' + [IO.Path]::GetFileName($CsvPath))
    ('币种  ' + $report.currency + '（' + $report.currencySource + '）')
    ('归因销售额列  ' + $report.salesColumn + '  |  归因窗口  ' + $report.attributionDays + ' 天')
    ('明细行数  ' + $report.rowCount + '  |  活动数  ' + $report.campaigns.Count)
    $(if ($report.reportedDates.Count) { '报表日期字段  ' + ($report.reportedDates -join '、') } else { '报表未提供日期，复核时请补充统计区间。' })
    $(if ($null -eq $report.targetAcosPercent) { '本次未设目标 ACOS。' } else { '本次目标 ACOS  ' + $report.targetAcosPercent + '%' })
    ''
    ('总花费  ' + $report.summary.spend + ' USD  |  广告归因销售额  ' + $report.summary.sales + ' USD')
    ('整体 ACOS  ' + (Format-Ratio $report.summary.acosPercent '%') + '  |  整体 ROAS  ' + (Format-Ratio $report.summary.roas ' 倍'))
    ''
    foreach ($activity in $report.campaigns) {
        ('活动  ' + $activity.campaign + $(if ($activity.campaignId) { '  #' + $activity.campaignId }))
        ('  花费 ' + $activity.spend + ' USD，归因销售额 ' + $activity.sales + ' USD，ACOS ' + (Format-Ratio $activity.acosPercent '%') + '，ROAS ' + (Format-Ratio $activity.roas ' 倍'))
        ('  诊断  ' + $activity.diagnosis)
        ('  建议  ' + $activity.recommendation)
        ''
    }
)
$destination = Join-Path $projectRoot 'outputs/广告报表'
[IO.Directory]::CreateDirectory($destination) | Out-Null
$output = Join-Path $destination ('分析-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8) + '.txt')
[IO.File]::WriteAllLines($output, [string[]]$lines, [Text.UTF8Encoding]::new($true))
Write-Output $output
if (-not $NoOpen) { Start-Process notepad.exe -ArgumentList ('"' + $output + '"') }
