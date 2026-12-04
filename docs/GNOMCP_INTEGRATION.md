# Using Mandate with `gnomcp` and Autonomous Agent Runners

Giving an AI agent a funded keypair means one hallucinated address, prompt injection, or retry loop can empty the wallet. Keeping the keypair at zero balance means a human has to approve every small RPC or bounty payment.

Mandate splits custody from execution. Treasury `ugnot` stays in `gno.land/r/nym-terrakin009/mandate`, while the agent holds only a gas keypair bounded by per-tx caps, sliding block-height budgets, and allowlists.

## Agent Pre-Flight Loop

Every autonomous runner (via `gnomcp` or `cli/mandate-cli.mjs`) should dry-run before signing.

### 1. Zero-Gas Policy Check (`vm/qeval`)

```bash
node cli/mandate-cli.mjs simulate \
  --vault v1 \
  --agent g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y \
  --to g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr \
  --amount 250000 \
  --action ops_spend
```

Underlying ABCI `vm/qeval` call:

```text
gno.land/r/nym-terrakin009/mandate.SimulateSpend("v1","g1<agent>","g1<recipient>",250000,"ops_spend")
```

Exit codes and outcomes:
- `ALLOW_INSTANT` (exit `0`): within the auto-approve cap, allowlists, and sliding window budget. Safe to broadcast.
- `ESCALATE_PENDING` (exit `3`): exceeds the auto-approve cap or targets an unlisted recipient (when `escalateNewRecipient=true`). Calling `ExecuteSpend` parks the request in the vault queue and emits `SpendEscalated` (`esc_id`).
- `DENY` (exit `2`): violates the hard cap, rolling budget, action allowlist, expiry height, or freeze state. Do not retry; log `reasonCode` and alert the operator.

### 2. Broadcast via `gnokey` or `gnomcp`

When `SimulateSpend` returns `ALLOW_INSTANT`, broadcast `ExecuteSpend`:

```bash
gnokey maketx call \
  -pkgpath "gno.land/r/nym-terrakin009/mandate" \
  -func "ExecuteSpend" \
  -args "v1" \
  -args "g1<recipient>" \
  -args "250000" \
  -args "ops_spend" \
  -args "rpc node quota" \
  -gas-fee "1000000ugnot" \
  -gas-wanted "20000000" \
  -chainid "onyx-1" \
  -remote "https://rpc.onyx.testnets.gno.land:443" \
  -broadcast \
  terrakin-agent
```

### 3. Handling `ESCALATE_PENDING`

When an agent needs a larger transfer (for example `1200000ugnot`) or a new vendor address:
1. Broadcast `ExecuteSpend` with a clear `memo` describing the spend.
2. Mandate assigns an escalation ID (such as `e2`), logs an `AuditReceipt`, and leaves funds untouched in custody.
3. The vault owner reviews the request in `gnoweb` (`/r/nym-terrakin009/mandate:queue/v1`) or the web console and runs `ApproveEscalation` or `RejectEscalation`.
4. The agent polls `GetVaultJSON("v1")` until the item moves from `PENDING` to `APPROVED` or `REJECTED`.

### 4. Cross-Realm Enforcement

External realms (bounty boards, escrows, treasury routers) enforce the same mandate in 3 lines of Go:

```go
allowed, outcome, detail := mandate.AuthorizeAction(
    cross(cur), vaultID, cur.Previous().Address(), contributor, reward, "bounty_payout", "bounty:"+id,
)
if !allowed {
    panic("mandate blocked: " + outcome + " (" + detail + ")")
}
```
