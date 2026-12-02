# @@PRODUCT_NAME@@ @@VERSION@@ for Windows, installed for you alone, without administrator rights, in one
# line in PowerShell:
#
#   irm https://github.com/@@REPOSITORY@@/releases/latest/download/install.ps1 | iex
#
# It puts the program in %USERPROFILE%\.local\share\@@PRODUCT@@, the command `@@PRODUCT@@` in
# %USERPROFILE%\.local\bin with one entry on your Path, and @@PRODUCT_NAME@@ in the Start menu and in
# Settings > Apps. Your data goes to %USERPROFILE%\.@@PRODUCT@@, which `@@PRODUCT@@ uninstall` leaves alone.
#
# What this script does, all of it:
#   1. downloads, by this release's exact tag v@@VERSION@@, its installer, its archive for Windows x64,
#      SHA256SUMS and the two signatures of SHA256SUMS, into a new temporary folder of your own;
#   2. checks the installer against the SHA-256 written below, and stops if it differs;
#   3. runs the installer in Windows PowerShell, with the execution policy set aside for that one
#      process only (a stock Windows runs no saved script otherwise). It checks the signature of
#      SHA256SUMS against the release keys it pins and the archive against SHA256SUMS before
#      anything from the archive runs, and changes nothing when a check fails;
#   4. removes the temporary folder, and opens @@PRODUCT_NAME@@.
# Everything is inside the one block below, which its last line closes: a download cut off before
# it runs nothing. Nothing it downloads is marked as coming from the internet. This script itself is
# trusted as GitHub serves it; the installer only by the SHA-256 written here; the archive only by
# the release's signature, which the installer checks.
& {
  Set-StrictMode -Version 3.0
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $Product = '@@PRODUCT@@'
  $ProductName = '@@PRODUCT_NAME@@'
  $Version = '@@VERSION@@'
  $Base = @@BASE@@
  $Installer = '@@INSTALLER@@'
  $InstallerSha256 = '@@INSTALLER_SHA256@@'
  $Archive = "$Product-$Version-win-x64.zip"

  # "<product> install:" in its colour when stderr is a console that shows colour, then the words.
  function Write-Said([ConsoleColor]$Color, [string]$Text) {
    $colored = -not ([Console]::IsErrorRedirected -or $env:NO_COLOR -or $env:TERM -eq 'dumb')
    if ($colored) { [Console]::ForegroundColor = $Color }
    [Console]::Error.Write("$Product install:")
    if ($colored) { [Console]::ResetColor() }
    [Console]::Error.WriteLine(" $Text")
  }

  # Says why, then stops the line as Ctrl+C stops it: no error record on the screen, and a failed
  # exit for `powershell -Command`.
  function Stop-Install([string]$Why) {
    Write-Said Red $Why
    throw (New-Object System.Management.Automation.PipelineStoppedException)
  }

  if (-not [Environment]::Is64BitOperatingSystem) { Stop-Install 'This installer is for 64-bit Windows.' }

  $work = Join-Path ([IO.Path]::GetTempPath()) "$Product-install-$([Guid]::NewGuid().ToString('N'))"
  [void][IO.Directory]::CreateDirectory($work)
  try {
    foreach ($name in @($Installer, $Archive, 'SHA256SUMS', 'SHA256SUMS.sig', 'SHA256SUMS.sshsig')) {
      try {
        Invoke-WebRequest -UseBasicParsing -Uri "$Base/$name" -OutFile (Join-Path $work $name)
      } catch {
        Stop-Install "Cannot download $name. Nothing was installed."
      }
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
      $bytes = [IO.File]::ReadAllBytes((Join-Path $work $Installer))
      $got = -join ($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })
    } finally {
      $sha.Dispose()
    }
    if ($got -ne $InstallerSha256) { Stop-Install "$Installer is not the installer of this release. Nothing was installed." }

    $shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    & $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $work $Installer) -Source $work
    if ($LASTEXITCODE -ne 0) { Stop-Install 'The installer stopped. It says why above.' }
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }

  # The daily install's window, from the Start menu's own launcher.
  if ([string]::IsNullOrEmpty($env:@@HOME_VAR@@)) {
    $window = Join-Path ([Environment]::GetFolderPath('UserProfile')) ".local\bin\$($Product)w.exe"
    if (Test-Path -LiteralPath $window) { & $window open }
  }
}
