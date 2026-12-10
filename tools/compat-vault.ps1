# Seals test data exactly like NETCOLLECT 3.x (C#, .NET Framework) does, so the Rust port can prove it opens
# vaults, logins and collected files written by 3.x. Used by CI only; writes $env:NC_COMPAT_FILE.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
function Rnd([int]$n) { $b = New-Object byte[] $n; $rng.GetBytes($b); return ,$b }
$key = Rnd 32
$dpapi = [System.Security.Cryptography.ProtectedData]::Protect($key, [Text.Encoding]::UTF8.GetBytes('NETCOLLECT/vault/v1'), 'CurrentUser')
$h = New-Object System.Security.Cryptography.HMACSHA512 (,$key)
$enc = $h.ComputeHash([Text.Encoding]::ASCII.GetBytes('enc'))[0..31]
$mac = $h.ComputeHash([Text.Encoding]::ASCII.GetBytes('mac'))
$iv = Rnd 16
$aes = [System.Security.Cryptography.Aes]::Create(); $aes.KeySize = 256; $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.Key = [byte[]]$enc; $aes.IV = $iv
$plain = [Text.Encoding]::UTF8.GetBytes('hello from NETCOLLECT 3.x')
$ct = $aes.CreateEncryptor().TransformFinalBlock($plain, 0, $plain.Length)
$body = [byte[]](@([byte]78, [byte]67, [byte]86, [byte]1) + $iv + $ct)
$tag = (New-Object System.Security.Cryptography.HMACSHA512 (,$mac)).ComputeHash($body)
$box = [byte[]]($body + $tag)
$salt = Rnd 32
$kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes('correct horse battery', $salt, 310000, [System.Security.Cryptography.HashAlgorithmName]::SHA512)
$pk = $kdf.GetBytes(32)
$legacy = [System.Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes('OldPassw0rd'), [Text.Encoding]::UTF8.GetBytes('STP-Topology/credentials/v1'), 'CurrentUser')
@{ dpapi = [Convert]::ToBase64String($dpapi); box = [Convert]::ToBase64String($box); salt = [Convert]::ToBase64String($salt); passkey = [Convert]::ToBase64String($pk); legacy = [Convert]::ToBase64String($legacy) } |
  ConvertTo-Json | Set-Content -Encoding ascii $env:NC_COMPAT_FILE
Write-Host "compat data written to $env:NC_COMPAT_FILE"
