param(
    [string]$GnoRoot = $(if ($env:GNO_ROOT) { $env:GNO_ROOT } else { Join-Path $env:USERPROFILE "gno-src" })
)

$ErrorActionPreference = "Stop"
$RepoGnoDir = Join-Path (Split-Path -Parent $PSScriptRoot) "gno"
$TargetBase = Join-Path $GnoRoot "examples\gno.land"

if (-not (Test-Path $TargetBase)) {
    throw "Target Gno examples directory not found: $TargetBase"
}

$Packages = @(
    "p\nym-terrakin009\policy",
    "r\nym-terrakin009\mandate",
    "r\nym-terrakin009\mandate_demo"
)

foreach ($pkg in $Packages) {
    $src = Join-Path $RepoGnoDir $pkg
    $dst = Join-Path $TargetBase $pkg
    if (Test-Path $src) {
        if (Test-Path $dst) {
            Remove-Item -Path $dst -Recurse -Force
        }
        New-Item -ItemType Directory -Path $dst -Force | Out-Null
        Copy-Item -Path (Join-Path $src "*") -Destination $dst -Recurse -Force
        Write-Output "Synced $pkg -> $dst"
    }
}
