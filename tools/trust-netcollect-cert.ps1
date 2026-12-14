<#
  Trust the NETCOLLECT code-signing certificate on this PC.

  After this runs, Windows and most antivirus treat NETCOLLECT Desktop as a known,
  signed program from a trusted publisher, so the installer and the app are no longer
  quarantined on THIS machine.

  Run it once per PC, as Administrator:
      powershell -ExecutionPolicy Bypass -File .\trust-netcollect-cert.ps1

  It adds the certificate (NETCOLLECT-codesign.cer, in the same folder) to the
  machine's Trusted Root and Trusted Publishers stores. It installs no software and
  needs no internet. To roll it out to many PCs at once, use Group Policy instead
  (see the README, "Code signing").

  To undo: run with  -Remove
#>
param([switch]$Remove)
$ErrorActionPreference = 'Stop'

$cer = Join-Path $PSScriptRoot 'NETCOLLECT-codesign.cer'
if (-not (Test-Path $cer)) { throw "NETCOLLECT-codesign.cer not found next to this script ($PSScriptRoot)." }

# must be elevated to write to the machine stores
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw "Please run this as Administrator (right-click PowerShell > Run as administrator)." }

$c = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 $cer
Write-Host "Certificate: $($c.Subject)"
Write-Host "Thumbprint : $($c.Thumbprint)"
Write-Host "Valid until: $($c.NotAfter)"
Write-Host ""

foreach ($store in 'Root', 'TrustedPublisher') {
  $s = New-Object System.Security.Cryptography.X509Certificates.X509Store($store, 'LocalMachine')
  $s.Open('ReadWrite')
  try {
    $have = $s.Certificates | Where-Object { $_.Thumbprint -eq $c.Thumbprint }
    if ($Remove) {
      if ($have) { $s.Remove($c); Write-Host "Removed from LocalMachine\$store." } else { Write-Host "Not present in LocalMachine\$store." }
    } else {
      if ($have) { Write-Host "Already in LocalMachine\$store." } else { $s.Add($c); Write-Host "Added to LocalMachine\$store." }
    }
  } finally { $s.Close() }
}
Write-Host ""
Write-Host ($Remove ? "Done. The certificate is no longer trusted on this PC." : "Done. NETCOLLECT Desktop is now trusted on this PC.")
