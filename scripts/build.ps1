# Builds the app with full live output. The tools are on F:, so this points at them first.
# Usage: scripts\build.ps1             build the app
#        scripts\build.ps1 -Installer  build the app and its installer
#        scripts\build.ps1 -Test       run the tests
#        scripts\build.ps1 -Big        time a vault with 5,000 snippets, in src-tauri\target\test-vaults\big
param([switch]$Test, [switch]$Big, [switch]$Installer)

$env:RUSTUP_HOME = 'F:\DevTools\Rust\rustup'
$env:CARGO_HOME = 'F:\DevTools\Rust\cargo'
$env:Path = "$env:CARGO_HOME\bin;$env:Path"
# The encryption library (OpenSSL) needs Perl to build.
$env:OPENSSL_SRC_PERL = 'F:/DevTools/Perl/strawberry/perl/bin/perl.exe'

$folder = if ($Test -or $Big) { "$PSScriptRoot\..\src-tauri" } else { "$PSScriptRoot\.." }
Push-Location $folder
try {
    if ($Test) { cargo test --release -- --nocapture --test-threads=1 }
    elseif ($Big) { cargo test --release times_a_big_vault -- --ignored --nocapture }
    elseif ($Installer) { pnpm tauri build }
    else { pnpm tauri build --no-bundle }
    exit $LASTEXITCODE
}
finally { Pop-Location }
