# Mandate

On-chain spending caps, human approval queues, watchtower freeze switches, and audit logs for autonomous agents on Gno.land (`gnoland-1` mainnet and `onyx-1` testnet).

An agent running over MCP (`gnomcp`) or a local script holds only a gas keypair. Treasury `ugnot` sits in a Mandate vault realm owned by a human operator. Routine spends below the auto-approve cap execute in one transaction, anomalous spends park in an expiring approval queue, and hard-cap or frozen attempts fail with zero coins moved while writing an immutable audit receipt.

## Live Interfaces (`gnoland-1` Mainnet)

- Core realm (`gnoweb`): `https://gno.land/r/nym-terrakin009/mandate`
- Cross-realm bounty demo (`gnoweb`): `https://gno.land/r/nym-terrakin009/mandate_demo`
- Pure policy package: `https://gno.land/p/nym-terrakin009/policy`
- Web inspector and simulator (defaults to `gnoland-1`, switchable to `onyx-1` or local `gnodev`): `https://terrakin99.github.io/mandate`
- Onyx testnet deployment (still live): `https://onyx.testnets.gno.land/r/nym-terrakin009/mandate`
- Demo capture: [`demo/mandate_demo.mp4`](./demo/mandate_demo.mp4)

## Try It Right Now (Zero Gas, `vm/qeval`)

Run these read-only queries with Node 20+ (defaults to `https://rpc.gno.land:443`; pass `--rpc https://rpc.onyx.testnets.gno.land:443` to query Onyx testnet):

```bash
# 1. Inspect live vault state
node cli/mandate-cli.mjs overview

# 2. Dry-run an allowed micro-spend -> exit 0 (ALLOW_INSTANT)
node cli/mandate-cli.mjs simulate \
  --vault v1 \
  --agent g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y \
  --to g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr \
  --amount 150000 \
  --action ops_spend

# 3. Dry-run an anomaly above auto-approve cap -> exit 3 (ESCALATE_PENDING)
node cli/mandate-cli.mjs simulate \
  --vault v1 \
  --agent g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y \
  --to g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr \
  --amount 500000 \
  --action ops_spend

# 4. Dry-run a rogue transfer above hard cap -> exit 2 (DENY)
node cli/mandate-cli.mjs simulate \
  --vault v1 \
  --agent g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y \
  --to g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr \
  --amount 1500000 \
  --action ops_spend
```

---

## Architecture

```text
  Owner EOA ──(CreateVault / IssueMandate / SetGuardian / Approve / Withdraw)──┐
  Watchtower Guardian ──(1-tx EmergencyFreeze only)────────────────────────────┤
                                                                               ▼
  Agent EOA / gnomcp ──(1. vm/qeval SimulateSpend, 0 gas)─────────► [ r/nym-terrakin009/mandate ]
                     └─(2. ExecuteSpend)──► [ p/nym-terrakin009/policy ] │  * Vault ugnot custody
                                             * ALLOW_INSTANT ────────────┼─► BankerTypeRealmSend + AuditReceipt
                                             * ESCALATE_PENDING ─────────┼─► Bounded Queue (25 max, TTL expiry)
                                             * DENY (cap/window/frozen) ─┼─► 0 funds moved + AuditReceipt
                                                                         ▲
  External Realm (r/nym-terrakin009/mandate_demo) ─(3-line AuthorizeAction)┘
```

### Packages and Tools

| Component | Path | Purpose |
|---|---|---|
| Pure policy engine | `gno/p/nym-terrakin009/policy` | Stateless evaluator (`ALLOW_INSTANT`, `ESCALATE_PENDING`, `DENY`), block-height sliding window tracker, overflow-safe `int64` math. |
| Custody and audit realm | `gno/r/nym-terrakin009/mandate` | Multi-vault `ugnot` custody (`chain/banker`), mandates, watchtower guardian freeze, bounded expiring escalation queue, `p/nt/avl/v0` audit log, JSON getters, `gnoweb` UI. |
| Cross-realm demo consumer | `gno/r/nym-terrakin009/mandate_demo` | Bounty registry enforcing agent payouts via `mandate.AuthorizeAction` in 3 lines of Go. |
| Web console | `web/` | Static RPC inspector (Mainnet + Onyx + local `gnodev`), live `SimulateSpend` dry-run console, Adena `DoContract` and `gnokey` transaction builder. |
| Agent CLI and MCP guide | `cli/`, `docs/GNOMCP_INTEGRATION.md` | Zero-dependency Node CLI for `overview`, `vault`, `simulate`, and `build-tx`. |

---

## Security Invariants

1. **Phantom `OriginSend` rejection:** `CreateVault` and `Deposit` check `cur.Previous().IsUserCall()` before reading `unsafe.OriginSend()`, blocking intermediate realms and `maketx run` scripts from spoofing deposit amounts.
2. **Caller-derived agent identity:** `ExecuteSpend` reads the agent address strictly from `cur.Previous().Address()`. `AuthorizeAction` requires a cross-realm caller (`cur.Previous().PkgPath() != ""`) and checks `agent == unsafe.OriginCaller() || agent == caller.Address()`.
3. **Least-privilege watchtower guardian:** `SetGuardian` lets a vault owner assign a separate monitoring address that can call `EmergencyFreeze` in 1 transaction, while blocking it from withdrawing funds, unfreezing, approving escalations, or changing mandates.
4. **Bounded escalation queue and TTL expiry:** Active pending escalations are capped at 25 per vault (`DENY:QUEUE_FULL` when full) and expire after `EscalationTTLBlocks` (default `17280` blocks). Agents or owners can withdraw pending requests via `CancelEscalation`, and anyone can clear expired items via `PruneExpiredEscalation`.
5. **Rolling window preserved across policy edits:** Updating a mandate via `IssueMandate` keeps the existing `WindowTracker`, so re-issuing limits cannot reset rolling window spend. When rolling windows are disabled (`WindowBlocks == 0`), `Record` stores zero window entries to avoid unbounded state growth.
6. **Checks-effects-interactions and overflow guards:** Vault balances, counters, and window entries update with `SafeAddInt64` before `banker.NewBanker(banker.BankerTypeRealmSend, cur).SendCoins(...)`.
7. **Owner exit during freeze:** `EmergencyFreeze` blocks both `ExecuteSpend` and `ApproveEscalation`, while `Withdraw` stays open for the vault owner so custody funds cannot be locked.

---

## Cross-Realm Integration (3 Lines of Go)

```go
import "gno.land/r/nym-terrakin009/mandate"

allowed, outcome, detail := mandate.AuthorizeAction(
    cross(cur), vaultID, agent, contributor, reward, "bounty_payout", "bounty:"+id,
)
if !allowed {
    panic("mandate blocked disbursement: " + outcome + " (" + detail + ")")
}
```

---

## Running Tests Locally

Tested on Gno `v1.8.1` with zero `gno fmt -diff` issues (**27/27 PASS**: `policy` 14/14, `mandate` 9/9, `mandate_demo` 1/1, `cli/cli.test.mjs` 3/3):

```powershell
# 1. Sync packages into your gno-src checkout ($env:GNO_ROOT defaults to $HOME/gno-src)
.\scripts\sync_gno_packages.ps1
$GNO_ROOT = if ($env:GNO_ROOT) { $env:GNO_ROOT } else { "$env:USERPROFILE\gno-src" }

Push-Location "$GNO_ROOT\examples\gno.land\p\nym-terrakin009\policy"; gno test -root-dir $GNO_ROOT -v .; Pop-Location
Push-Location "$GNO_ROOT\examples\gno.land\r\nym-terrakin009\mandate"; gno test -root-dir $GNO_ROOT -v .; Pop-Location
Push-Location "$GNO_ROOT\examples\gno.land\r\nym-terrakin009\mandate_demo"; gno test -root-dir $GNO_ROOT -v .; Pop-Location

# 2. Run Agent CLI tests
node --test cli\cli.test.mjs

# 3. Serve Web Console locally
npx --yes serve web -l 4173
```

---

## Live Deployment Manifest (`gnoland-1` Mainnet)

- **Chain ID / RPC:** `gnoland-1` / `https://rpc.gno.land:443`
- **Namespace:** `nym-terrakin009` (`Register` tx `S+hsLRJDRt0H6z9DqM7stlZ3p4YaOf29mNNNsSESFiI=`, height `2304969`)
- **Owner (`terrakin-onyx`):** `g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr`
- **Agent (`terrakin-agent`):** `g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y`
- **Watchtower Guardian (`terrakin-guardian`):** `g145m659692ug2x5saqznt7cjg34h7jkkssrxtjk`
- **Deployed packages ([`deployments/gnoland-1.json`](./deployments/gnoland-1.json)):**
  - `gno.land/p/nym-terrakin009/policy`: `+CRXQoL13xwhZ00IzJ7wWo2WKC2lztOMbKzIj7AFjCE=` (height `2304972`)
  - `gno.land/r/nym-terrakin009/mandate`: `fvAMYPXcQ+K/efaazlQTLRK2rqWvMtarnIGxi5jGJnw=` (height `2304975`)
  - `gno.land/r/nym-terrakin009/mandate_demo`: `shtF8vVm4r4HD+FMFQBDwFR5MOFvzsaIVX2d1pjSWI0=` (height `2304978`)
- **Live seeded demo state ([`deployments/gnoland-1-seed.json`](./deployments/gnoland-1-seed.json), 15 transactions, heights `2314196`-`2314222`):**
  - Vault `v1` (`CreateVault`): `rR0+k1UC/N4fPdgHT6Mx0RQQysVmMeYfrVQ0jXDIO9M=` (height `2314196`)
  - Watchtower Guardian (`SetGuardian`): `JrfzbcaLImyqANFGfCZ6WubdFCnR6F3LKhJhhN/lVQs=` (height `2314198`)
  - Guardian Freeze -> Blocked Spend -> Owner Unfreeze: `SImJW2CnzsS1+4DgqhctG6lsaIBP3a53mNqjJA+ObKA=` / `PIW15/4JQnRs/H2QT9pDTm8zBytaw6ArzrjkK5b3kOU=` / `LOMYcLsEqEorZouO8ak1MWoCq+sD03+Ro0H/nsILpkA=`
  - Cross-realm `mandate_demo.DisburseBounty` (`b1`, receipt `a14`): `pB/c0as27CzCqecg2+37RIPodQsvSO05iJVGIeqW8J4=` (height `2314222`)

### Prior Testnet Manifest (`onyx-1`)

- `nym-terrakin009` (`namereg`): `ajF/lxSWAqa3YcIYwLJ3PYLwMpKEtZn9sIshkXrYYh4=` (height `1615828`)
- `gno.land/p/nym-terrakin009/policy`: `UAo+iByPDwPoL7wEwZJUBJwLUYV/p5KefIjqVevgskE=` (height `1615830`)
- `gno.land/r/nym-terrakin009/mandate`: `OiUV5q7ZhtmTvefMuzdSzPRWT92Ph/h1RRjz8V9D9Jw=` (height `1615833`)
- `gno.land/r/nym-terrakin009/mandate_demo`: `IHYU6oyFPwX+rW4E3teq1ffGRwUSzvwLubdT2lqtna8=` (height `1615835`)
- 12 seeded demo transactions logged in [`deployments/onyx-1-seed.json`](./deployments/onyx-1-seed.json)
- **License:** [MIT](./LICENSE)
