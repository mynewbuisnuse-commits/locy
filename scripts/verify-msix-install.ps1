# LOCY — this app was made by Abalayla (Ammar)
param(
  [string]$Msix = 'pack\locy-1.0.0.msix',
  [switch]$KeepInstalled
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root $Msix
if (-not (Test-Path $source)) { throw "missing $source" }

$tools = Join-Path $env:TEMP 'sdk-buildtools\bin\10.0.28000.0\x64'
$signtool = Join-Path $tools 'signtool.exe'
$signed = Join-Path (Split-Path -Parent $source) ((Split-Path -Leaf $source).Replace('.msix', '-test-signed.msix'))
Copy-Item $source $signed -Force

$subject = 'CN=53A79CA5-C8C3-4A2C-B20F-3A3C688C3015'
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $subject } | Select-Object -First 1
if (-not $cert) {
  Write-Host '[verify] creating self-signed test certificate'
  $cert = New-SelfSignedCertificate -Type Custom -Subject $subject `
    -KeyUsage DigitalSignature -FriendlyName 'LOCY Store package test' `
    -CertStoreLocation 'Cert:\CurrentUser\My' `
    -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
}
$pfx = Join-Path $env:TEMP 'locy-store-test.pfx'
$password = ConvertTo-SecureString -String 'locy' -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $password | Out-Null
$cer = Join-Path $env:TEMP 'locy-store-test.cer'
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
foreach ($store in @('Cert:\CurrentUser\TrustedPeople', 'Cert:\CurrentUser\Root')) {
  $present = Get-ChildItem $store | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
  if (-not $present) { Import-Certificate -FilePath $cer -CertStoreLocation $store | Out-Null }
}
$machineStore = 'Cert:\LocalMachine\TrustedPeople'
try {
  $present = Get-ChildItem $machineStore | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
  if (-not $present) { Import-Certificate -FilePath $cer -CertStoreLocation $machineStore | Out-Null }
  Write-Host '[verify] test certificate trusted machine-wide'
} catch {
  Write-Host "[verify] machine-wide trust skipped ($($_.Exception.Message))"
}

Write-Host '[verify] signing copy'
& $signtool sign /fd SHA256 /a /f $pfx /p 'locy' $signed | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'signing failed' }
& $signtool verify /pa $signed | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'signature verification failed' }
Write-Host '[verify] signature valid'

Write-Host '[verify] installing'
Get-Process LOCY -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Add-AppxPackage -Path $signed -ForceApplicationShutdown
$app = Get-AppxPackage -Name 'ABALAYLA.exe.LUCY-localai'
if (-not $app) { throw 'package did not register' }
$app | Select-Object Name, Version, PackageFullName, InstallLocation | Format-List | Out-String

Write-Host '[verify] launching'
Start-Process "shell:AppsFolder\$($app.PackageFamilyName)!App"
Start-Sleep -Seconds 20
$running = Get-Process LOCY -ErrorAction SilentlyContinue
if (-not $running) { throw 'app did not start' }
"running processes: $($running.Count)"
"install location: $($app.InstallLocation)"
"model in package: $(Test-Path (Join-Path $app.InstallLocation 'app\resources\bundled-model\LFM2-1.2B-Q4_K_M.gguf'))"

$running | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3

if (-not $KeepInstalled) {
  Write-Host '[verify] removing package'
  Remove-AppxPackage -Package $app.PackageFullName
  "still installed: $([bool](Get-AppxPackage -Name 'ABALAYLA.exe.LUCY-localai'))"
}

Write-Host '[verify] done'
