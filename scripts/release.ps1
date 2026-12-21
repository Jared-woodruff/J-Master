#Requires -Version 7.6
<#
.SYNOPSIS
Builds, signs and checks a J-Master release on this PC.

.DESCRIPTION
Packages the x64 and arm64 installers and portable apps with every program
file signed by the Jamware Records certificate in your certificate store
(signtool asks Windows to sign; the private key never leaves the store),
checks each signature, proves every installer and portable app holds exactly
the signed app, and writes J-Master-release.json: the release's file list,
signed with the same key, which the app's update check reads.

Publishing stays a separate step: the script ends by printing the command.
Needs PowerShell 7.6 or later (for ML-DSA), Node, and 7-Zip.

.PARAMETER Out
Where the release is written. Outside the repository, and new or empty.

.PARAMETER Thumbprint
The signing certificate, in Cert:\CurrentUser\My.

.EXAMPLE
npm run release
#>
[CmdletBinding()]
param(
  [string]$Out,
  [string]$Thumbprint = '8B7DB0092780E002ACD87FB8F457E82480361760'
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
Set-Location $repo
$version = (Get-Content (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json).version
$context = 'J-Master release manifest v1'

function Step([string]$text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Fail([string]$text) { throw "release: $text" }

if (-not $Out) { $Out = Join-Path ([IO.Path]::GetTempPath()) "J-Master-$version-release" }
$Out = [IO.Path]::GetFullPath($Out)
if ("$Out\".StartsWith("$repo\", [StringComparison]::OrdinalIgnoreCase)) { Fail "choose an -Out folder outside the repository ($Out)" }
if ((Test-Path -LiteralPath $Out) -and (Get-ChildItem -LiteralPath $Out -Force | Select-Object -First 1)) {
  Fail "$Out is not empty: choose another -Out, or empty it first"
}

$sevenZip = @((Get-Command 7z.exe -ErrorAction SilentlyContinue).Source, "$env:ProgramFiles\7-Zip\7z.exe") |
  Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $sevenZip) { Fail '7-Zip (7z.exe) is needed to look inside the installers' }

Step "J-Master $version into $Out"
if (git status --porcelain) { Write-Warning 'The working tree has uncommitted changes: they go into this build.' }

# ── the certificate ──────────────────────────────────────────────────────
$cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$Thumbprint" -ErrorAction SilentlyContinue
if (-not $cert) { Fail "no certificate $Thumbprint in Cert:\CurrentUser\My" }
if (-not $cert.HasPrivateKey) { Fail "certificate $Thumbprint has no private key on this PC" }
$daysLeft = ($cert.NotAfter - (Get-Date)).TotalDays
if ($daysLeft -lt 0) { Fail "the certificate expired on $($cert.NotAfter.ToString('yyyy-MM-dd'))" }
if ($daysLeft -lt 90) { Write-Warning "The signing certificate expires in $([int]$daysLeft) days. Plan the key change (electron/release-key.ts)." }
$privateKey = $cert.GetMLDsaPrivateKey()
$publicKey = $cert.GetMLDsaPublicKey()
if (-not $privateKey) { Fail 'the certificate has no ML-DSA key: the update check only trusts the ML-DSA key pinned in the app' }

# The app must already trust this key, or the update check would refuse the
# list: compared now, not after ten minutes of packaging.
$pinned = [regex]::Matches((Get-Content (Join-Path $repo 'electron\release-key.ts') -Raw),
  '-----BEGIN PUBLIC KEY-----([A-Za-z0-9+/=\s]+)-----END PUBLIC KEY-----') |
  ForEach-Object { $_.Groups[1].Value -replace '\s', '' }
$ours = [Convert]::ToBase64String($publicKey.ExportSubjectPublicKeyInfo())
if ($pinned -notcontains $ours) { Fail "certificate $Thumbprint's key is not one of the keys pinned in electron/release-key.ts" }
Write-Host "Signing as $($cert.Subject), valid to $($cert.NotAfter.ToString('yyyy-MM-dd')), key pinned in the app."

# ── build and package, signed ────────────────────────────────────────────
Step 'Build'
& npm.cmd run build
if ($LASTEXITCODE) { Fail 'the build failed' }

foreach ($arch in 'x64', 'arm64') {
  Step "Package and sign $arch"
  & npx.cmd electron-builder --win "--$arch" "-c.directories.output=$Out" "-c.win.signtoolOptions.certificateSha1=$Thumbprint"
  if ($LASTEXITCODE) { Fail "packaging $arch failed" }
}

$names = foreach ($arch in 'x64', 'arm64') { "J-Master-Setup-$version-$arch.exe"; "J-Master-$version-portable-$arch.exe" }
$apps = [ordered]@{ x64 = Join-Path $Out 'win-unpacked'; arm64 = Join-Path $Out 'win-arm64-unpacked' }
foreach ($n in $names) { if (-not (Test-Path -LiteralPath (Join-Path $Out $n))) { Fail "$n was not built" } }

# ── every signature ──────────────────────────────────────────────────────
function Test-Signed([string]$path) {
  $s = Get-AuthenticodeSignature -LiteralPath $path
  $ours = $s.Status -eq 'Valid' -and $s.SignerCertificate.Thumbprint -eq $Thumbprint -and $s.TimeStamperCertificate
  # Shipped already signed by Microsoft (d3dcompiler_47.dll): left as it is.
  $microsoft = $s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -like 'CN=Microsoft *'
  if ($ours -or $microsoft) { return $null }
  return "$path : $($s.Status) $($s.StatusMessage)"
}

Step 'Check every signature'
$programFiles = @($names | ForEach-Object { Join-Path $Out $_ }) +
  @(Get-ChildItem -LiteralPath @($apps.Values) -Recurse -File | Where-Object Extension -in '.exe', '.dll', '.node' | ForEach-Object FullName)
$unsigned = @($programFiles | ForEach-Object { Test-Signed $_ } | Where-Object { $_ })
if ($unsigned) { Fail "not signed and timestamped as expected:`n$($unsigned -join "`n")" }
Write-Host "$($programFiles.Count) program files: signed by Jamware Records and timestamped (or Microsoft's own)."

# ── what the installers and portables carry ──────────────────────────────
function Get-Tree([string]$dir) {
  $map = @{}
  Get-ChildItem -LiteralPath $dir -Recurse -File | ForEach-Object {
    $map[[IO.Path]::GetRelativePath($dir, $_.FullName)] = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
  }
  return $map
}

Step 'Prove each installer and portable holds exactly the signed app'
foreach ($arch in 'x64', 'arm64') {
  $expected = Get-Tree $apps[$arch]
  $pack = if ($arch -eq 'x64') { 'app-64.7z' } else { 'app-arm64.7z' }
  foreach ($name in "J-Master-Setup-$version-$arch.exe", "J-Master-$version-portable-$arch.exe") {
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("jmaster-check-" + [guid]::NewGuid().ToString('n'))
    try {
      & $sevenZip e -y "-o$tmp" (Join-Path $Out $name) "`$PLUGINSDIR\$pack" | Out-Null
      if ($LASTEXITCODE) { Fail "$name holds no $pack" }
      & $sevenZip x -y "-o$tmp\app" (Join-Path $tmp $pack) | Out-Null
      if ($LASTEXITCODE) { Fail "$pack in $name would not open" }
      $inside = Get-Tree "$tmp\app"
      $diff = @(@($expected.Keys) + @($inside.Keys) | Sort-Object -Unique | Where-Object { $expected[$_] -ne $inside[$_] })
      # electron-builder adds elevate.exe to each target and signs each copy
      # on its own, so its timestamp differs: it passes on its own signature.
      $diff = @($diff | Where-Object {
        -not ($_ -eq 'resources\elevate.exe' -and $expected[$_] -and $inside[$_] -and -not (Test-Signed (Join-Path "$tmp\app" $_)))
      })
      if ($diff) { Fail "$name differs from the signed app in: $($diff -join ', ')" }
      if ($name -like 'J-Master-Setup-*') {
        & $sevenZip e -y "-o$tmp" (Join-Path $Out $name) "`$R0\Uninstall J-Master.exe" | Out-Null
        $problem = Test-Signed (Join-Path $tmp 'Uninstall J-Master.exe')
        if ($LASTEXITCODE -or $problem) { Fail "the uninstaller in $name is not signed: $problem" }
      }
      Write-Host "$name : $($inside.Count) files, identical to the signed $arch app$(if ($name -like 'J-Master-Setup-*') { '; uninstaller signed' })"
    } finally {
      Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

# ── the signed list for the update check ─────────────────────────────────
Step 'Sign the release list'
$files = foreach ($arch in 'x64', 'arm64') {
  foreach ($kind in 'setup', 'portable') {
    $name = if ($kind -eq 'setup') { "J-Master-Setup-$version-$arch.exe" } else { "J-Master-$version-portable-$arch.exe" }
    $path = Join-Path $Out $name
    [ordered]@{
      name = $name; arch = $arch; kind = $kind
      size = (Get-Item -LiteralPath $path).Length
      sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    }
  }
}
$manifest = [ordered]@{
  app = 'J-Master'; version = $version; tag = "v$version"
  date = [DateTime]::UtcNow.ToString('yyyy-MM-dd'); files = @($files)
} | ConvertTo-Json -Compress -Depth 5
$data = [Text.Encoding]::UTF8.GetBytes($manifest)
$ctx = [Text.Encoding]::UTF8.GetBytes($context)
$signature = $privateKey.SignData($data, $ctx)
if (-not $publicKey.VerifyData($data, $signature, $ctx)) { Fail 'the new signature does not verify' }
$envelope = [ordered]@{
  manifest = $manifest
  signature = [Convert]::ToBase64String($signature)
  signer = "Jamware Records $Thumbprint"
  algorithm = 'ML-DSA-87'
  context = $context
} | ConvertTo-Json -Depth 3
$listPath = Join-Path $Out 'J-Master-release.json'
[IO.File]::WriteAllText($listPath, $envelope + "`n", [Text.UTF8Encoding]::new($false))

# Read back by the app's own code, against the key the app pins.
& node (Join-Path $repo 'scripts\verify-release.mjs') $Out
if ($LASTEXITCODE) { Fail 'the release list does not check out with the app''s own code' }

# ── done ─────────────────────────────────────────────────────────────────
Step "J-Master $version is ready"
$publish = @($names + 'J-Master-release.json')
foreach ($n in $publish) {
  $f = Get-Item -LiteralPath (Join-Path $Out $n)
  '{0,-40} {1,13:N0} bytes  sha256 {2}' -f $n, $f.Length, (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
}
$assets = ($publish | ForEach-Object { '"' + (Join-Path $Out $_) + '"' }) -join ' '
Write-Host "`nPublish these five files and nothing else, as a draft first:"
Write-Host "  gh release create v$version --draft --target main --title ""J-Master $version"" --notes-file <notes.md> $assets"
