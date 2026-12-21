# LOCY — this app was made by Abalayla (Ammar)
param(
  [string]$WorkDir = "D:\locy-build",
  [string]$OutDir = "D:\locy-installer"
)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$stage = Join-Path $root "pack\win-unpacked"
$srcCs = Join-Path $PSScriptRoot "LocyInstaller.cs"
$payloadDir = Join-Path $WorkDir "payload"
$binDir = Join-Path $WorkDir "bin"
$buildDir = Join-Path $WorkDir "build"
$outExe = Join-Path $OutDir ("LOCY-{0}-Setup.exe" -f ((Get-Content (Join-Path $root "package.json") -Raw | ConvertFrom-Json).version))

function Assert-Exists([string]$Path, [string]$What) {
  if (-not (Test-Path -LiteralPath $Path)) { throw "Missing $What : $Path" }
}
function Get-RelFiles([string]$Base, [string]$Prefix) {
  $items = @()
  Get-ChildItem -LiteralPath $Base -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($Base.Length).TrimStart('\','/')
    $items += [pscustomobject]@{ Full=$_.FullName; Rel=($Prefix + $rel.Replace('\','/')); Size=$_.Length }
  }
  return $items
}

Assert-Exists $stage "app stage (pack\win-unpacked) - run electron-builder --dir first"
Assert-Exists $srcCs "installer source (scripts\LocyInstaller.cs)"
foreach ($m in @("layla-llm-silver-Q4_K_M.gguf","mmproj-LFM3-VL-2B-Q8_0.gguf","Qwen3-Embedding-0.6B-Q8_0.gguf")) {
  Assert-Exists (Join-Path $root "bundled-models\$m") "bundled model $m"
}
Assert-Exists (Join-Path $root "vendor\llama\win-cpu-x64\llama-server.exe") "llama CPU tier"
Assert-Exists (Join-Path $root "vendor\llama\win-vulkan-x64\llama-server.exe") "llama Vulkan tier"
foreach ($dll in @("MSVCP140.dll","VCRUNTIME140.dll","VCRUNTIME140_1.dll")) {
  Assert-Exists (Join-Path $root "vendor\llama\win-cpu-x64\$dll") "CPU runtime $dll"
  Assert-Exists (Join-Path $root "vendor\llama\win-vulkan-x64\$dll") "Vulkan runtime $dll"
}
Assert-Exists (Join-Path $root "vendor\llama\win-vulkan-x64\vulkan-1.dll") "Vulkan loader"
Assert-Exists (Join-Path $root "vendor\tesseract-bin\tesseract.exe") "native Tesseract"
Assert-Exists (Join-Path $root "vendor\poppler-bin\pdftoppm.exe") "Poppler pdftoppm"
foreach ($lang in @("eng","ara")) {
  Assert-Exists (Join-Path $root "vendor\tessdata\$lang.traineddata") "OCR language $lang"
}
Assert-Exists (Join-Path $root "pack\win-unpacked\resources\app.asar.unpacked\node_modules\@napi-rs\canvas-win32-x64-msvc\skia.win32-x64-msvc.node") "canvas native addon"

if (Test-Path -LiteralPath $payloadDir) { Remove-Item -LiteralPath $payloadDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $payloadDir, $binDir, $buildDir, $OutDir | Out-Null

Write-Host "Collecting payload..."
$files = @()
Get-ChildItem -LiteralPath $stage -Recurse -File | ForEach-Object {
  $rel = $_.FullName.Substring($stage.Length).TrimStart('\','/')
  $fwd = $rel.Replace('\','/')
  if ($fwd -like "resources/models/*" -or $fwd -like "resources/llama/*") { return }
  if ($fwd -eq "debug.log") { return }
  $files += [pscustomobject]@{ Full=$_.FullName; Rel=$fwd; Size=$_.Length }
}
$files += Get-RelFiles (Join-Path $root "bundled-models") "resources/models/"
$files += Get-RelFiles (Join-Path $root "vendor\llama") "resources/llama/"
$files = $files | Sort-Object Rel
$total = ($files | Measure-Object Size -Sum).Sum
Write-Host ("Payload files: {0}  bytes: {1} ({2:N1} MB)" -f $files.Count, $total, ($total/1MB))

foreach ($f in $files) {
  $dst = Join-Path $payloadDir ([IO.Path]::Combine(($f.Rel -split '/')))
  $dir = Split-Path -Parent $dst
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  Copy-Item -LiteralPath $f.Full -Destination $dst -Force
}

$manifestPath = Join-Path $buildDir "manifest.txt"
$files | ForEach-Object { "{0}|{1}" -f $_.Rel, $_.Size } | Set-Content -LiteralPath $manifestPath -Encoding UTF8

$bootExe = Join-Path $binDir "bootstrap.exe"
$payloadZip = Join-Path $buildDir "payload.zip"
$seven = "C:\Users\AbaLyla\AppData\Local\electron-builder\Cache\7zip@1.0.0\7zip-win-x64-a34pt\bin\7za.exe"
if (-not (Test-Path -LiteralPath $seven)) { throw "7za.exe not found: $seven" }
if (Test-Path -LiteralPath $payloadZip) { Remove-Item -LiteralPath $payloadZip -Force }
Write-Host "Creating payload.zip (store, no recompression of GGUF)..."
& $seven a -tzip $payloadZip (Join-Path $payloadDir "*") -mx=0 -mmt=on | Out-Null
if ($LASTEXITCODE -ne 0) { throw "7za create failed ($LASTEXITCODE)" }

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$icon = Join-Path $root "build\icon.ico"
$resArgs = @()
if (Test-Path -LiteralPath $icon) { $resArgs += "/win32icon:$icon" }
Write-Host "Compiling installer (tiny bootstrapper, payload appended after PE)..."
& $csc /nologo /target:winexe /platform:anycpu /optimize+ /out:$bootExe /reference:System.dll /reference:System.Core.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll $resArgs $srcCs
if ($LASTEXITCODE -ne 0) { throw "csc failed ($LASTEXITCODE)" }

Copy-Item -LiteralPath $bootExe -Destination $outExe -Force
$outStream = [IO.File]::Open($outExe, [IO.FileMode]::Append, [IO.FileAccess]::Write)
try {
  $zipStream = [IO.File]::OpenRead($payloadZip)
  try { $zipStream.CopyTo($outStream) } finally { $zipStream.Dispose() }
} finally { $outStream.Dispose() }
$sz = (Get-Item -LiteralPath $outExe).Length
Write-Host ("DONE {0} ({1:N1} MB)" -f $outExe, ($sz/1MB))
