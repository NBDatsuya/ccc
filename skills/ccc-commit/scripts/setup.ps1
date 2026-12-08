# Install ccc-commit commit.template (and optionally the commit-msg hook) into the current Git repo.
# Usage:
#   ./setup.ps1 [-WithHook]

param(
    [switch]$WithHook
)

$ErrorActionPreference = "Stop"

$repoRoot = git rev-parse --show-toplevel 2>$null
if (-not $repoRoot) {
    Write-Error "Run this inside a Git repository."
    exit 1
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$skillDir = Split-Path -Parent $scriptDir
$templateSrc = Join-Path $skillDir "assets\gitmessage.txt"

git -C $repoRoot config commit.template $templateSrc
Write-Host "Configured commit.template -> $templateSrc"

if ($WithHook) {
    $hooksRel = git -C $repoRoot rev-parse --git-path hooks
    $hooksDir = if ([System.IO.Path]::IsPathRooted($hooksRel)) { $hooksRel } else { Join-Path $repoRoot $hooksRel }
    $runtimeDir = Join-Path $hooksDir "ccc-commit"
    $sharedDir = Join-Path $runtimeDir "shared"

    New-Item -ItemType Directory -Force -Path $sharedDir | Out-Null

    $runtimeFiles = @("cli.mjs", "rules.mjs", "diff-rules.mjs", "audit.mjs", "configure.mjs")
    foreach ($file in $runtimeFiles) {
        Copy-Item -Force (Join-Path $scriptDir $file) (Join-Path $runtimeDir $file)
    }
    $sharedFiles = @("parser.mjs", "config.mjs")
    foreach ($file in $sharedFiles) {
        Copy-Item -Force (Join-Path (Join-Path $scriptDir "shared") $file) (Join-Path $sharedDir $file)
    }

    # Write commit-msg with LF line endings so Git Bash / POSIX sh executes it cleanly.
    $hookSrc = Join-Path $scriptDir "commit-msg"
    $hookDest = Join-Path $hooksDir "commit-msg"
    $hookText = [System.IO.File]::ReadAllText($hookSrc) -replace "`r`n", "`n" -replace "`r", "`n"
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($hookDest, $hookText, $utf8NoBom)

    Write-Host "Installed commit-msg hook -> $hookDest"
}
