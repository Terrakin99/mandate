param(
    [string]$OwnerKey = "terrakin-onyx",
    [string]$AgentKey = "terrakin-agent",
    [string]$Namespace = "nym-terrakin009",
    [string]$Rpc = "https://rpc.onyx.testnets.gno.land:443",
    [string]$ChainId = "onyx-1",
    [string]$GasFee = "1000000ugnot",
    [string]$GasWanted = "20000000",
    [string]$MaxDeposit = "10000000ugnot",
    [string]$PasswordFile = "$env:APPDATA\gno\pass.txt"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$envScript = Join-Path $PSScriptRoot "env.ps1"
if (Test-Path $envScript) { . $envScript }

function Invoke-GnoKey {
    param([string[]]$ArgsList)
    for ($attempt = 1; $attempt -le 2; $attempt++) {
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
            Start-Sleep -Milliseconds 1200
            return $out
        }
        if ($attempt -eq 1 -and $out -match "signature verification failed|sequence") {
            Start-Sleep -Seconds 2
            continue
        }
        throw "gnokey failed ($($p.ExitCode)): $out"
    }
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

function Call-Realm {
    param(
        [string]$Key,
        [string]$Pkg,
        [string]$Func,
        [string[]]$CallArgs,
        [string]$Send = ""
    )
    $cmd = @("maketx", "call", "-pkgpath", $Pkg, "-func", $Func)
    foreach ($a in $CallArgs) {
        $cmd += @("-args", $a)
    }
    if ($Send) {
        $cmd += @("-send", $Send)
    }
    $cmd += @(
        "-max-deposit", $MaxDeposit,
        "-gas-fee", $GasFee,
        "-gas-wanted", $GasWanted,
        "-chainid", $ChainId,
        "-remote", $Rpc,
        "-broadcast",
        $Key
    )
    $res = Invoke-GnoKey $cmd
    Write-Host "[$Key] $Pkg.$Func => OK"
    return $res
}

$ownerAddr = Get-KeyAddress -Name $OwnerKey
$agentAddr = Get-KeyAddress -Name $AgentKey
$mandatePkg = "gno.land/r/$Namespace/mandate"
$demoPkg = "gno.land/r/$Namespace/mandate_demo"

# Ensure agent has gas
$hexBal = "0x"
$balUri = "$($Rpc.TrimEnd('/'))/abci_query?path=%22bank/balances/$agentAddr%22&data=$hexBal"
$balResp = (Invoke-RestMethod -Uri $balUri -TimeoutSec 10).result.response
$bBase = $balResp.ResponseBase; if (-not $bBase) { $bBase = $balResp }
$bStr = if ($bBase.Data) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($bBase.Data)) } else { "" }
if ($bStr -notmatch '[1-9]\d{6,}ugnot') {
    Write-Output "Funding agent gas ($agentAddr) with 25000000ugnot from $OwnerKey..."
    $gasOut = Invoke-GnoKey @(
        "maketx", "send",
        "-to", $agentAddr,
        "-send", "25000000ugnot",
        "-gas-fee", $GasFee,
        "-gas-wanted", "3000000",
        "-chainid", $ChainId,
        "-remote", $Rpc,
        "-broadcast",
        $OwnerKey
    )
    Write-Output $gasOut
}

$log = [ordered]@{
    chainId = $ChainId
    rpc     = $Rpc
    owner   = $ownerAddr
    agent   = $agentAddr
    seededAt = (Get-Date).ToString("o")
    steps   = @()
}

# Step 1: Create funded vault (5 GNOT)
$r1 = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "CreateVault" -CallArgs @("Operations Treasury") -Send "5000000ugnot"
$log.steps += @{ step = "CreateVault"; output = $r1 }
$vaultId = "v1"
if (($r1 -join "`n") -match '"value":"(v\d+)"') {
    $vaultId = $Matches[1]
} elseif (($r1 -join "`n") -match '\("(v\d+)" string\)') {
    $vaultId = $Matches[1]
}
Write-Host "Created Vault ID: $vaultId"

# Step 2: Issue Mandate for agent
$r2 = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "IssueMandate" -CallArgs @(
    $vaultId, $agentAddr, "Ops Runner Bot",
    "500000", "2000000", "100", "2500000",
    $ownerAddr, "ops_spend,bounty_payout", "true", "0"
)
$log.steps += @{ step = "IssueMandate"; output = $r2 }

# Step 3: Allowed instant spend (250k ugnot)
$r3 = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "250000", "ops_spend", "Telemetry RPC node quota"
)
$log.steps += @{ step = "ExecuteSpend_Instant"; output = $r3 }

# Step 4: Blocked rogue spend (3,000,000 ugnot > 2,000,000 hard cap)
$r4 = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "3000000", "ops_spend", "Unbounded transfer attempt"
)
$log.steps += @{ step = "ExecuteSpend_RogueBlocked"; output = $r4 }

# Step 5: High-value spend -> ESCALATE_PENDING
$r5 = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "1200000", "ops_spend", "Security audit vendor invoice"
)
$log.steps += @{ step = "ExecuteSpend_Escalate"; output = $r5 }
$escId = "e1"
if (($r5 -join "`n") -match 'ESCALATE_PENDING:(e\d+)') { $escId = $Matches[1] }

# Step 6: Owner approves escalation
$r6 = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "ApproveEscalation" -CallArgs @($vaultId, $escId)
$log.steps += @{ step = "ApproveEscalation"; output = $r6 }

# Step 7: Emergency Freeze -> blocked spend -> Unfreeze
$r7a = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "EmergencyFreeze" -CallArgs @($vaultId)
$r7b = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "100000", "ops_spend", "Attempt during emergency freeze"
)
$r7c = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "UnfreezeVault" -CallArgs @($vaultId)
$log.steps += @{ step = "EmergencyFreeze_Cycle"; freeze = $r7a; blocked = $r7b; unfreeze = $r7c }

# Step 8: Leave 1 pending escalation visible in UI + execute cross-realm mandate_demo bounty payout
$r8a = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "750000", "ops_spend", "Indexer GPU cluster renewal"
)
$r8b = Call-Realm -Key $OwnerKey -Pkg $demoPkg -Func "CreateBounty" -CallArgs @(
    "Verify ABCI Audit Indexer", "300000", $vaultId
) -Send "300000ugnot"
$bountyId = "b1"
if (($r8b -join "`n") -match '\("(b\d+)" string\)') {
    $bountyId = $Matches[1]
} elseif (($r8b -join "`n") -match '"value":"(b\d+)"') {
    $bountyId = $Matches[1]
}
$r8c = Call-Realm -Key $AgentKey -Pkg $demoPkg -Func "DisburseBounty" -CallArgs @($bountyId, $ownerAddr)
$log.steps += @{ step = "PendingPlusCrossRealmDemo"; pending = $r8a; createBounty = $r8b; disburseBounty = $r8c }

$depDir = Join-Path $RepoRoot "deployments"
New-Item -ItemType Directory -Path $depDir -Force | Out-Null
$outFile = Join-Path $depDir "$ChainId-seed.json"
$log | ConvertTo-Json -Depth 6 | Set-Content -Path $outFile -Encoding UTF8
Write-Output "Saved seed log: $outFile"
