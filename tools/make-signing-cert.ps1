<#
  OPTIONAL. Create your OWN self-signed code-signing certificate, so the signing key is
  generated on your machine and never leaves your control. Use this only if you would
  rather not use the certificate that ships in signing\NETCOLLECT-codesign.cer.

  Run on Windows (no admin needed):
      powershell -ExecutionPolicy Bypass -File .\make-signing-cert.ps1

  It makes a certificate, writes three files to your Desktop, and prints the two values
  to paste into the repository's GitHub secrets. After running it:

    1. Replace  signing\NETCOLLECT-codesign.cer  in the repo with the new .cer it made,
       and commit that (the .cer is public - it has no private key).
    2. In GitHub > repo Settings > Secrets and variables > Actions, set:
         WINDOWS_CERT_BASE64     = contents of  NETCOLLECT-codesign.pfx.base64.txt
         WINDOWS_CERT_PASSWORD   = the password printed below
    3. Trust the new .cer on your PCs (trust-netcollect-cert.ps1 or Group Policy).

  The build reads the certificate's thumbprint automatically, so there is nothing else to change.
#>
$ErrorActionPreference = 'Stop'
$out = [Environment]::GetFolderPath('Desktop')
$pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })

$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject "CN=NETCOLLECT, O=NETCOLLECT" `
  -KeyAlgorithm RSA -KeyLength 2048 `
  -HashAlgorithm SHA256 `
  -NotAfter (Get-Date).AddYears(10) `
  -CertStoreLocation Cert:\CurrentUser\My `
  -KeyExportPolicy Exportable

$pfx = Join-Path $out 'NETCOLLECT-codesign.pfx'
$cer = Join-Path $out 'NETCOLLECT-codesign.cer'
$b64 = Join-Path $out 'NETCOLLECT-codesign.pfx.base64.txt'
$sec = ConvertTo-SecureString $pw -AsPlainText -Force
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $sec | Out-Null
Export-Certificate   -Cert $cert -FilePath $cer | Out-Null
[IO.File]::WriteAllText($b64, [Convert]::ToBase64String([IO.File]::ReadAllBytes($pfx)))

Write-Host ""
Write-Host "Created a code-signing certificate."
Write-Host "  Thumbprint : $($cert.Thumbprint)"
Write-Host "  Valid until: $($cert.NotAfter)"
Write-Host ""
Write-Host "Files on your Desktop:"
Write-Host "  NETCOLLECT-codesign.cer             -> put in the repo at signing\ and trust on your PCs"
Write-Host "  NETCOLLECT-codesign.pfx.base64.txt  -> GitHub secret WINDOWS_CERT_BASE64"
Write-Host "  NETCOLLECT-codesign.pfx             -> the private key; keep it safe or delete after setting the secret"
Write-Host ""
Write-Host "GitHub secret WINDOWS_CERT_PASSWORD:"
Write-Host "  $pw"
Write-Host ""
Write-Host "Keep the password and the .pfx private. Anyone with both can sign software as NETCOLLECT."
