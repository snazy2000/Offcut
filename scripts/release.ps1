# Publishes a new version. GitHub builds it in a few minutes, and the app then offers it as an update.
# Describe the version in CHANGELOG.md first: the app and GitHub both show that.
# Usage: scripts\release.ps1 0.1.3
param([Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version)

function Invoke-Git {
    git @args
    if ($LASTEXITCODE) { throw "git $args failed." }
}

Push-Location "$PSScriptRoot\.."
try {
    if (Invoke-Git status --porcelain) { throw 'Commit your changes first.' }
    if ((Invoke-Git branch --show-current) -ne 'main') { throw 'Switch to the main branch first.' }

    $pattern = '(name = "offcut"\r?\nversion = ")([^"]+)'
    $manifest = [IO.File]::ReadAllText("$PWD\src-tauri\Cargo.toml")
    $current = [regex]::Match($manifest, $pattern).Groups[2].Value
    if ([version]$Version -le [version]$current) { throw "The version is $current already. Use a higher one." }

    $heading = "(?m)^## $([regex]::Escape($Version))\s*$"
    if ([IO.File]::ReadAllText("$PWD\CHANGELOG.md") -notmatch $heading) {
        throw "Describe version $Version in CHANGELOG.md first, under the heading '## $Version'."
    }

    foreach ($file in 'Cargo.toml', 'Cargo.lock') {
        $path = "$PWD\src-tauri\$file"
        $text = [IO.File]::ReadAllText($path)
        [IO.File]::WriteAllText($path, [regex]::Replace($text, $pattern, "`${1}$Version"))
    }
    Invoke-Git commit --quiet --all --message "Release $Version"
    Invoke-Git tag "v$Version"
    Invoke-Git push --quiet --atomic origin main "v$Version"
    "Version $Version is being built. Follow it with: gh run watch"
}
finally { Pop-Location }
