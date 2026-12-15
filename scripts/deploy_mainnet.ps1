param(
    [string]$KeyName = "terrakin-onyx",
    [string]$Namespace = "nym-terrakin009",
    [string]$Rpc = "https://rpc.gno.land:443",
    [string]$ChainId = "gnoland-1",
    [string]$GasFee = "300000ugnot",
    [string]$GasWanted = "150000000",
    [string]$MaxDeposit = "25000000ugnot",
    [string]$PasswordFile = "$env:APPDATA\gno\pass.txt",
    [switch]$SkipNameReg
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$envScript = Join-Path $PSScriptRoot "env.ps1"
if (Test-Path $envScript) { . $envScript }

function Invoke-GnoKey {
    param([string[]]$ArgsList)
    for ($attempt = 1; $attempt -le 4; $attempt++) {
        $allArgs = @($ArgsList)
        $stdinData = $null
        if ($PasswordFile -and (Test-Path $PasswordFile)) {
            $pw = ([IO.File]::ReadAllText($PasswordFile)).Trim()
            $allArgs = @($ArgsList[0..($ArgsList.Count - 2)]) + @("-insecure-password-stdin", $ArgsList[-1])
            $stdinData = "$pw`n"
        }
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = (Get-Command gnokey).Source
        $psi.Arguments = ($allArgs | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }) -join ' '
        $psi.UseShellExecute = $false
        $psi.RedirectStandardInput = ($null -ne $stdinData)
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $p = [System.Diagnostics.Process]::Start($psi)
        if ($null -ne $stdinData) {
            $p.StandardInput.Write($stdinData)
            $p.StandardInput.Close()
        }
        $stdout = $p.StandardOutput.ReadToEnd()
        $stderr = $p.StandardError.ReadToEnd()
        $p.WaitForExit()
        $out = ($stdout + "`n" + $stderr).Trim()
        if ($p.ExitCode -eq 0) {
            Start-Sleep -Milliseconds 3000
            return $out
        }
        if ($attempt -lt 4 -and $out -match "signature verification failed|sequence|EOF|timeout") {
            Start-Sleep -Seconds (2 * $attempt)
            continue
        }
        throw "gnokey failed ($($p.ExitCode)): $out"
    }
}

function Query-ABCI {
    param([string]$Path, [string]$DataStr)
    $bytes = [Text.Encoding]::UTF8.GetBytes($DataStr)
    $hex = "0x" + ([BitConverter]::ToString($bytes).Replace("-", "").ToLower())
    $uri = "$($Rpc.TrimEnd('/'))/abci_query?path=%22$Path%22&data=$hex"
    $resp = Invoke-RestMethod -Uri $uri -TimeoutSec 15
    return $resp.result.response
}

function Test-PkgOnChain {
    param([string]$PkgPath)
    $r = Query-ABCI -Path "vm/qfile" -DataStr $PkgPath
    $base = $r.ResponseBase
    if (-not $base) { $base = $r }
    return [bool]$base.Data
}

function Get-KeyAddress {
    param([string]$Name)
    $listOut = (& gnokey list 2>&1) -join "`n"
    foreach ($line in ($listOut -split "`n")) {
        if ($line -match "\b$([regex]::Escape($Name))\b.*?(g1[a-z0-9]{38})") {
            return $Matches[1]
        }
    }
    throw "Key '$Name' not found in gnokey list."
}

$addr = Get-KeyAddress -Name $KeyName
Write-Output "Deployer key '$KeyName': $addr"

$balResp = Query-ABCI -Path "bank/balances/$addr" -DataStr ""
$balBase = $balResp.ResponseBase; if (-not $balBase) { $balBase = $balResp }
$balText = if ($balBase.Data) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($balBase.Data)) } else { "0ugnot" }
Write-Output "Balance on $ChainId ($Rpc): $balText"
if ($balText -notmatch '[1-9]\d*ugnot') {
    throw "Insufficient ugnot balance on $ChainId for $addr ($balText)."
}

$records = [ordered]@{
    chainId    = $ChainId
    rpc        = $Rpc
    gnoweb     = if ($ChainId -eq "gnoland-1") { "https://gno.land" } elseif ($ChainId -eq "dev") { "http://127.0.0.1:8888" } else { "https://onyx.testnets.gno.land" }
    namespace  = $Namespace
    owner      = $addr
    deployedAt = (Get-Date).ToString("o")
    txs        = @()
}

# 1. Register namespace if needed (gno.land/r/sys/users on live nets; dev pre-registers/permits local paths)
if (-not $SkipNameReg -and $ChainId -ne "dev") {
    $q = "gno.land/r/sys/users.IsNameTaken(`"$Namespace`")"
    $takenResp = Query-ABCI -Path "vm/qeval" -DataStr $q
    $tBase = $takenResp.ResponseBase; if (-not $tBase) { $tBase = $takenResp }
    $takenVal = if ($tBase.Data) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($tBase.Data)) } else { "" }
    if ($takenVal -match "\(false bool\)") {
        Write-Output "Registering namespace '$Namespace' via gno.land/r/sys/namereg/v0..."
        $out = Invoke-GnoKey @(
            "maketx", "call",
            "-pkgpath", "gno.land/r/sys/namereg/v0",
            "-func", "Register",
            "-args", $Namespace,
            "-max-deposit", "5000000ugnot",
            "-gas-fee", $GasFee,
            "-gas-wanted", "50000000",
            "-chainid", $ChainId,
            "-remote", $Rpc,
            "-broadcast",
            $KeyName
        )
        Write-Output $out
        $records.txs += @{ step = "namereg"; pkg = "gno.land/r/sys/namereg/v0"; output = $out }
    } elseif ($takenVal -match "\(true bool\)") {
        Write-Output "Namespace '$Namespace' already registered ($takenVal)."
    } else {
        throw "Unexpected IsNameTaken response for '$Namespace' on ${ChainId}: '$takenVal'"
    }
}

# 2. Deploy packages in topological dependency order
$pkgs = @(
    @{ path = "gno.land/p/$Namespace/policy"; dir = (Join-Path $RepoRoot "gno\p\nym-terrakin009\policy") },
    @{ path = "gno.land/r/$Namespace/mandate"; dir = (Join-Path $RepoRoot "gno\r\nym-terrakin009\mandate") },
    @{ path = "gno.land/r/$Namespace/mandate_demo"; dir = (Join-Path $RepoRoot "gno\r\nym-terrakin009\mandate_demo") }
)

foreach ($p in $pkgs) {
    if (Test-PkgOnChain -PkgPath $p.path) {
        Write-Output "Already on-chain: $($p.path) (skipping)"
        continue
    }
    Write-Output "Deploying $($p.path) from $($p.dir)..."
    $out = Invoke-GnoKey @(
        "maketx", "addpkg",
        "-pkgpath", $p.path,
        "-pkgdir", $p.dir,
        "-max-deposit", $MaxDeposit,
        "-gas-fee", $GasFee,
        "-gas-wanted", $GasWanted,
        "-chainid", $ChainId,
        "-remote", $Rpc,
        "-broadcast",
        $KeyName
    )
    Write-Output $out
    $records.txs += @{ step = "addpkg"; pkg = $p.path; output = $out }
    Start-Sleep -Seconds 2
}

$balResp2 = Query-ABCI -Path "bank/balances/$addr" -DataStr ""
$balBase2 = $balResp2.ResponseBase; if (-not $balBase2) { $balBase2 = $balResp2 }
$balAfter = if ($balBase2.Data) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($balBase2.Data)) } else { "0ugnot" }
Write-Output "Remaining balance on ${ChainId}: $balAfter"
$records.balanceAfter = $balAfter

$depDir = Join-Path $RepoRoot "deployments"
New-Item -ItemType Directory -Path $depDir -Force | Out-Null
$outFile = Join-Path $depDir "$ChainId.json"
$records | ConvertTo-Json -Depth 6 | Set-Content -Path $outFile -Encoding UTF8
Write-Output "Saved deployment record: $outFile"
