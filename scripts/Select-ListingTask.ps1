# Called by Start-Agent.ps1 in the workbench console.
param([string]$ImageRoot)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$tasks = @()
if (Test-Path -LiteralPath $ImageRoot -PathType Container) {
    $tasks = @(Get-ChildItem -LiteralPath $ImageRoot -Directory |
        Where-Object { -not $_.Name.StartsWith('.') -and (Test-Path -LiteralPath (Join-Path $_.FullName '任务.json') -PathType Leaf) } |
        Sort-Object Name)
}
Write-Host 'Listing Agent · 选择要写文案的商品'
if (-not $tasks.Count) {
    Write-Host '还没有出图任务。可先在工作台“出图 Agent”完成七图审核。'
}
for ($i = 0; $i -lt $tasks.Count; $i++) {
    Write-Host ('{0}. {1}' -f ($i + 1), $tasks[$i].Name)
}
Write-Host '0. 打开通用 Listing 会话'
Write-Host '直接按回车退出。'
while ($true) {
    $choice = Read-Host '输入编号'
    if ([string]::IsNullOrWhiteSpace($choice)) { return }
    $number = 0
    if ([int]::TryParse($choice, [ref]$number) -and $number -ge 0 -and $number -le $tasks.Count) {
        if ($number -eq 0) { return 'generic' }
        return (Join-Path $tasks[$number - 1].FullName '任务.json')
    }
    Write-Host '请选择上面列出的编号。'
}
