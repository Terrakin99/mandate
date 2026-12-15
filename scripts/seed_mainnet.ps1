param(
    [string]$OwnerKey = "terrakin-onyx",
    [string]$AgentKey = "terrakin-agent",
    [string]$GuardianKey = "terrakin-guardian",
    [string]$Namespace = "nym-terrakin009",
    [string]$Rpc = "https://rpc.gno.land:443",
    [string]$ChainId = "gnoland-1",
    [string]$GasFee = "100000ugnot",
    [string]$GasWanted = "20000000",
    [string]$MaxDeposit = "2000000ugnot",
    [string]$PasswordFile = "$env:APPDATA\gno\pass.txt"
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

function Ensure-Gas {
    param([string]$TargetAddr, [string]$AmountUgnot, [int64]$MinUgnot)
    $balUri = "$($Rpc.TrimEnd('/'))/abci_query?path=%22bank/balances/$TargetAddr%22&data=0x"
    $balResp = (Invoke-RestMethod -Uri $balUri -TimeoutSec 10).result.response
    $bBase = $balResp.ResponseBase; if (-not $bBase) { $bBase = $balResp }
    $bStr = if ($bBase.Data) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($bBase.Data)) } else { "" }
    $cur = [int64]0
    if ($bStr -match '(\d+)ugnot') { $cur = [int64]$Matches[1] }
    if ($cur -lt $MinUgnot) {
        Write-Output "Funding gas for $TargetAddr ($AmountUgnot) from $OwnerKey..."
        $gasOut = Invoke-GnoKey @(
            "maketx", "send",
            "-to", $TargetAddr,
            "-send", $AmountUgnot,
            "-gas-fee", $GasFee,
            "-gas-wanted", "3000000",
            "-chainid", $ChainId,
            "-remote", $Rpc,
            "-broadcast",
            $OwnerKey
        )
        Write-Output $gasOut
    }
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
$guardianAddr = Get-KeyAddress -Name $GuardianKey
$mandatePkg = "gno.land/r/$Namespace/mandate"
$demoPkg = "gno.land/r/$Namespace/mandate_demo"

# Measured on local gnodev: agent uses ~4.8 GNOT (gas + storage deposits across 8 txs), guardian ~0.46 GNOT
Ensure-Gas -TargetAddr $agentAddr -AmountUgnot "7500000ugnot" -MinUgnot 6500000
Ensure-Gas -TargetAddr $guardianAddr -AmountUgnot "1200000ugnot" -MinUgnot 1000000

$log = [ordered]@{
    chainId  = $ChainId
    rpc      = $Rpc
    owner    = $ownerAddr
    agent    = $agentAddr
    guardian = $guardianAddr
    seededAt = (Get-Date).ToString("o")
    steps    = @()
}

# Step 1: Create funded vault (2 GNOT)
$r1 = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "CreateVault" -CallArgs @("Operations Treasury") -Send "2000000ugnot"
$log.steps += @{ step = "CreateVault"; output = $r1 }
$vaultId = "v1"
if (($r1 -join "`n") -match '"value":"(v\d+)"') {
    $vaultId = $Matches[1]
} elseif (($r1 -join "`n") -match '\("(v\d+)" string\)') {
    $vaultId = $Matches[1]
}
Write-Host "Created Vault ID: $vaultId"

# Step 2: Configure Watchtower Guardian + Issue Agent Mandate
$r2a = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "SetGuardian" -CallArgs @($vaultId, $guardianAddr)
$r2b = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "IssueMandate" -CallArgs @(
    $vaultId, $agentAddr, "Ops Runner Bot",
    "250000", "1000000", "100", "1500000",
    $ownerAddr, "ops_spend,bounty_payout", "true", "0"
)
$log.steps += @{ step = "SetGuardianAndIssueMandate"; guardian = $r2a; mandate = $r2b }

# Step 3: Allowed instant spend (0.15 GNOT)
$r3 = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "150000", "ops_spend", "Telemetry RPC node quota"
)
$log.steps += @{ step = "ExecuteSpend_Instant"; output = $r3 }

# Step 4: Blocked rogue spend (1.5 GNOT > 1.0 GNOT hard cap)
$r4 = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "1500000", "ops_spend", "Unbounded transfer attempt"
)
$log.steps += @{ step = "ExecuteSpend_RogueBlocked"; output = $r4 }

# Step 5: High-value spend -> ESCALATE_PENDING -> Owner Approves
$r5 = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "500000", "ops_spend", "Security audit vendor invoice"
)
$escId = "e1"
if (($r5 -join "`n") -match 'ESCALATE_PENDING:(e\d+)') { $escId = $Matches[1] }
$r6 = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "ApproveEscalation" -CallArgs @($vaultId, $escId)
$log.steps += @{ step = "EscalationApproveCycle"; escalate = $r5; approve = $r6 }

# Step 6: Escalation self-cancel by agent (e2)
$r6a = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "400000", "ops_spend", "Duplicate indexer quote"
)
$escCancelId = "e2"
if (($r6a -join "`n") -match 'ESCALATE_PENDING:(e\d+)') { $escCancelId = $Matches[1] }
$r6b = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "CancelEscalation" -CallArgs @($vaultId, $escCancelId)
$log.steps += @{ step = "EscalationCancelCycle"; escalate = $r6a; cancel = $r6b }

# Step 7: Watchtower Guardian triggers 1-tx Emergency Freeze -> Agent blocked -> Owner Unfreezes
$r7a = Call-Realm -Key $GuardianKey -Pkg $mandatePkg -Func "EmergencyFreeze" -CallArgs @($vaultId)
$r7b = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "50000", "ops_spend", "Attempt during guardian freeze"
)
$r7c = Call-Realm -Key $OwnerKey -Pkg $mandatePkg -Func "UnfreezeVault" -CallArgs @($vaultId)
$log.steps += @{ step = "GuardianFreezeCycle"; freeze = $r7a; blocked = $r7b; unfreeze = $r7c }

# Step 8: Leave 1 open pending escalation (e3) + execute live cross-realm mandate_demo bounty payout
$r8a = Call-Realm -Key $AgentKey -Pkg $mandatePkg -Func "ExecuteSpend" -CallArgs @(
    $vaultId, $ownerAddr, "450000", "ops_spend", "Indexer GPU cluster renewal"
)
$r8b = Call-Realm -Key $OwnerKey -Pkg $demoPkg -Func "CreateBounty" -CallArgs @(
    "Verify ABCI Audit Indexer", "200000", $vaultId
) -Send "200000ugnot"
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
