# LOCY — this app was made by Abalayla (Ammar)
param(
  [switch]$Sign,
  [switch]$ModelFree,
  [string]$Version = '',
  [string]$PackageVersion = '',
  [string]$DisplayName = 'Locy',
  [string]$OutDir = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Version) { $Version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version }
if (-not $PackageVersion) {
  $parts = @($Version.Split('.'))
  while ($parts.Count -lt 4) { $parts += '0' }
  $PackageVersion = ($parts | Select-Object -First 4) -join '.'
}
$pack = Join-Path $root 'pack'
$out = if ($OutDir) { $OutDir } else { $pack }
New-Item -ItemType Directory -Force $out | Out-Null
$payload = Join-Path $out 'msix-payload'
$unpacked = Join-Path $pack 'win-unpacked'
$msix = Join-Path $out "locy-${PackageVersion}.msix"
$bundle = Join-Path $out "locy-${PackageVersion}.msixbundle"
$tools = Join-Path $env:TEMP 'sdk-buildtools\bin\10.0.28000.0\x64'
$makeappx = Join-Path $tools 'makeappx.exe'
$signtool = Join-Path $tools 'signtool.exe'

if (-not (Test-Path $makeappx)) { throw "makeappx not found at $makeappx" }
if (-not (Test-Path $unpacked)) { throw "packaged app not found at $unpacked" }

Write-Host "[msix] staging payload"
if (Test-Path $payload) { Remove-Item $payload -Recurse -Force }
New-Item -ItemType Directory (Join-Path $payload 'app') -Force | Out-Null
Copy-Item "$unpacked\*" (Join-Path $payload 'app') -Recurse -Force
Remove-Item (Join-Path $payload 'app\debug.log') -Force -ErrorAction SilentlyContinue
if ($ModelFree) {
  foreach ($modelDir in @('models', 'bundled-model')) {
    $modelPath = Join-Path $payload "app\resources\$modelDir"
    if (Test-Path $modelPath) {
      Write-Host "[msix] excluding bundled $modelDir from the Store payload"
      Remove-Item $modelPath -Recurse -Force
    }
  }
}

$manifestSrc = Join-Path $root 'build\appx\AppxManifest.xml'
$assetsSrc = Join-Path $root 'build\appx\assets'
if (-not (Test-Path $manifestSrc)) { throw "missing $manifestSrc" }
if (-not (Test-Path $assetsSrc)) { throw "missing $assetsSrc (run node scripts/make-appx-assets.mjs)" }
Copy-Item $manifestSrc (Join-Path $payload 'AppxManifest.xml') -Force
New-Item -ItemType Directory (Join-Path $payload 'assets') -Force | Out-Null
Copy-Item "$assetsSrc\*" (Join-Path $payload 'assets') -Recurse -Force

$manifest = Get-Content (Join-Path $payload 'AppxManifest.xml') -Raw
if ($manifest -notmatch 'Name="ABALAYLA\.exe\.locy"') { throw 'manifest identity does not match the reserved Store name ABALAYLA.exe.locy' }
if ($manifest -notmatch 'Publisher="CN=53A79CA5-C8C3-4A2C-B20F-3A3C688C3015"') { throw 'manifest publisher does not match the Store publisher' }
if ($manifest -notmatch '<PublisherDisplayName>ABALAYLA\.exe</PublisherDisplayName>') { throw 'manifest publisher display name does not match ABALAYLA.exe' }
if ($ModelFree) {
  if (Test-Path (Join-Path $payload 'app\resources\models')) {
    throw 'bundled models present in payload; the Store release must ship model-free'
  }
  if (Test-Path (Join-Path $payload 'app\resources\bundled-model')) {
    throw 'bundled model present in payload; the Store release must ship model-free'
  }
}
if (Test-Path (Join-Path $payload 'app\resources\llama')) {
  Write-Host "[msix] engine present: $((Get-Item (Join-Path $payload 'app\resources\llama')).Name)"
}

if ($PackageVersion -notmatch '^\d+\.\d+\.\d+\.\d+$') { throw "invalid MSIX version '$PackageVersion' (expected a.b.c.d)" }
$manifest = [regex]::Replace($manifest, '(?<=<Identity\b[^>]*\bVersion=")[^"]+', $PackageVersion)
if ($manifest -notmatch ('Version="' + [regex]::Escape($PackageVersion) + '"')) {
  throw 'could not rewrite the manifest version'
}

if ($DisplayName) {
  $manifest = [regex]::Replace($manifest, '<DisplayName>[^<]+</DisplayName>', "<DisplayName>$DisplayName</DisplayName>")
}
[System.IO.File]::WriteAllText(
  (Join-Path $payload 'AppxManifest.xml'),
  $manifest,
  (New-Object System.Text.UTF8Encoding($false))
)
$manifest = Get-Content (Join-Path $payload 'AppxManifest.xml') -Raw
Write-Host "[msix] package version $PackageVersion (app $Version)"

Write-Host "[msix] packing with makeappx"
& $makeappx pack /d $payload /p $msix /o
if ($LASTEXITCODE -ne 0) { throw "makeappx pack failed ($LASTEXITCODE)" }

Write-Host "[msix] round-trip validation"
$verify = Join-Path $out 'msix-verify'
if (Test-Path $verify) { Remove-Item $verify -Recurse -Force }
& $makeappx unpack /p $msix /d $verify /o
if ($LASTEXITCODE -ne 0) { throw "makeappx unpack failed ($LASTEXITCODE)" }
$verifyManifest = Get-Content (Join-Path $verify 'AppxManifest.xml') -Raw
if ($verifyManifest -ne $manifest) { throw 'manifest changed in round trip' }
if ($ModelFree -and (Test-Path (Join-Path $verify 'app\resources\bundled-model'))) {
  throw 'bundled model present after round trip'
}
Remove-Item $verify -Recurse -Force
Write-Host "[msix] round trip ok$(if ($ModelFree) { ' (model-free)' })"

if ($Sign) {
  Write-Host "[msix] creating test certificate"
  $subject = 'CN=53A79CA5-C8C3-4A2C-B20F-3A3C688C3015'
  $existing = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $subject } | Select-Object -First 1
  if (-not $existing) {
    $existing = New-SelfSignedCertificate -Type Custom -Subject $subject `
      -KeyUsage DigitalSignature -FriendlyName 'LOCY Store package test' `
      -CertStoreLocation 'Cert:\CurrentUser\My' `
      -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
  }
  $pfx = Join-Path $env:TEMP 'locy-store-test.pfx'
  $password = ConvertTo-SecureString -String 'locy' -Force -AsPlainText
  Export-PfxCertificate -Cert $existing -FilePath $pfx -Password $password | Out-Null
  $cer = Join-Path $env:TEMP 'locy-store-test.cer'
  Export-Certificate -Cert $existing -FilePath $cer | Out-Null
  Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\CurrentUser\TrustedPeople' | Out-Null

  Write-Host "[msix] signing"
  & $signtool sign /fd SHA256 /a /f $pfx /p 'locy' $msix
  if ($LASTEXITCODE -ne 0) { throw "signtool failed ($LASTEXITCODE)" }
  & $signtool verify /pa /v $msix | Select-Object -Last 4
}

Write-Host "[msix] bundling"
$bundleDir = Join-Path $out 'msix-bundle'
if (Test-Path $bundleDir) { Remove-Item $bundleDir -Recurse -Force }
New-Item -ItemType Directory $bundleDir | Out-Null
Copy-Item $msix $bundleDir
& $makeappx bundle /d $bundleDir /p $bundle /o
if ($LASTEXITCODE -ne 0) { Write-Host "[msix] bundle skipped (single-architecture package is uploaded as .msix)"; }
else { Write-Host "[msix] bundle ok" }

foreach ($file in @($msix, $bundle)) {
  if (Test-Path $file) {
    $info = Get-Item $file
    "{0,-34} {1,8:N2} MB  {2}" -f $info.Name, ($info.Length / 1MB), (Get-FileHash $file -Algorithm SHA256).Hash
  }
}
