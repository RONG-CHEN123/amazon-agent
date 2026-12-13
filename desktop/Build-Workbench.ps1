param([string]$Destination)
$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
if (-not $Destination) { $Destination = Join-Path $project 'outputs' }
$Destination = [IO.Path]::GetFullPath($Destination)
[IO.Directory]::CreateDirectory($Destination) | Out-Null
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework/v4.0.30319/csc.exe'
}
if (-not (Test-Path -LiteralPath $compiler)) { throw 'The Windows .NET Framework compiler is required.' }
$iconPath = Join-Path $Destination 'workbench-build.ico'
$target = Join-Path $Destination '亚马逊 Agent 工作台.exe'
Add-Type -AssemblyName System.Drawing
$bitmap = New-Object Drawing.Bitmap 32,32
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$pen = [Drawing.Pen]::new([Drawing.Color]::White, 3)
$pen.StartCap = $pen.EndCap = [Drawing.Drawing2D.LineCap]::Round
$graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.Clear([Drawing.Color]::FromArgb(0,101,97))
$graphics.DrawLines($pen, [Drawing.Point[]]@([Drawing.Point]::new(8,23),[Drawing.Point]::new(16,8),[Drawing.Point]::new(24,23)))
$graphics.DrawLine($pen, 11,18,21,18)
$stream = [IO.File]::Create($iconPath)
$writer = [IO.BinaryWriter]::new($stream)
try {
    # A single 32px icon with an opaque BGRA bitmap and an empty transparency mask.
    $writer.Write([int16]0); $writer.Write([int16]1); $writer.Write([int16]1)
    $writer.Write([byte]32); $writer.Write([byte]32); $writer.Write([int16]0)
    $writer.Write([int16]1); $writer.Write([int16]32)
    $writer.Write([int]4264); $writer.Write([int]22)
    $writer.Write([int]40); $writer.Write([int]32); $writer.Write([int]64)
    $writer.Write([int16]1); $writer.Write([int16]32)
    $writer.Write([byte[]]::new(24))
    for ($y=31; $y -ge 0; $y--) {
        for ($x=0; $x -lt 32; $x++) {
            $pixel = $bitmap.GetPixel($x,$y)
            $writer.Write([int]$pixel.ToArgb())
        }
    }
    $writer.Write([byte[]]::new(128))
} finally {
    $writer.Dispose()
    $pen.Dispose()
    $graphics.Dispose()
    $bitmap.Dispose()
}
try {
    & $compiler /nologo /target:winexe /optimize+ /codepage:65001 "/win32icon:$iconPath" "/out:$target" /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.Web.Extensions.dll (Join-Path $PSScriptRoot 'Workbench.cs') (Join-Path $PSScriptRoot 'ImageAgentPanel.cs')
    if ($LASTEXITCODE) { throw 'Workbench compilation failed.' }
} finally {
    Remove-Item -LiteralPath $iconPath
}
Write-Output $target
