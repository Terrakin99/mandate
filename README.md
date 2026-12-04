# Mandate

On-chain spending caps, approval queues, and audit logs for autonomous agents on Gno.land (`onyx-1`).

An agent running via MCP (`gnomcp`) or a local script holds only a gas keypair. Treasury `ugnot` sits in a Mandate vault realm owned by a human operator. Small routine payments execute in one transaction, out-of-policy spends park in a human approval queue, and hard-cap or frozen-vault attempts fail with zero funds moved while still writing an immutable audit receipt.

## Try it right now against onyx-1

All contracts and 12 seeded demo transactions are live on `onyx-1`. Run these read-only queries (`vm/qeval`, zero gas) with Node 20+:

```bash
# 1. Inspect live vault state
node cli/mandate-cli.mjs overview

# 2. Dry-run an allowed micro-spend (0.25 GNOT <= 0.5 GNOT auto-approve cap) -> exit 0 (ALLOW_INSTANT)
node cli/mandate-cli.mjs simulate \
  --vault v1 \
  --agent g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y \
  --to g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr \
  --amount 250000 \
  --action ops_spend

# 3. Dry-run an anomaly above auto-approve cap (1.2 GNOT) -> exit 3 (ESCALATE_PENDING)
node cli/mandate-cli.mjs simulate \
  --vault v1 \
  --agent g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y \
  --to g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr \
  --amount 1200000 \
  --action ops_spend

# 4. Dry-run a rogue transfer above hard cap (3.0 GNOT > 2.0 GNOT) -> exit 2 (DENY)
node cli/mandate-cli.mjs simulate \
  --vault v1 \
  --agent g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y \
  --to g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr \
  --amount 3000000 \
  --action ops_spend
```

Live interfaces:

- Core realm (`gnoweb`): `https://onyx.testnets.gno.land/r/nym-terrakin009/mandate`
- Cross-realm bounty demo (`gnoweb`): `https://onyx.testnets.gno.land/r/nym-terrakin009/mandate_demo`
- Web inspector and simulator: `https://terrakin99.github.io/mandate`
- Demo capture: [`demo/mandate_demo.mp4`](./demo/mandate_demo.mp4)

---

## Architecture

```text
  Owner EOA ──(CreateVault / IssueMandate / ApproveEscalation / EmergencyFreeze)──┐
                                                                                    ▼
  Agent EOA / gnomcp ──(1. vm/qeval SimulateSpend, 0 gas)──────────────► [ r/nym-terrakin009/mandate ]
                     └─(2. ExecuteSpend)──► [ p/nym-terrakin009/policy ]     │  * Vault ugnot custody
                                             * ALLOW_INSTANT ────────────────┼─► BankerTypeRealmSend + AuditReceipt
                                             * ESCALATE_PENDING ─────────────┼─► Human Queue (txlink Approve/Reject)
                                             * DENY (cap/window/tag/frozen) ─┼─► 0 funds moved + AuditReceipt
                                                                              ▲
  External Realm (r/nym-terrakin009/mandate_demo) ──(3-line AuthorizeAction)──┘
```

### Packages and Tools

| Component | Path | Purpose |
|---|---|---|
| Pure policy engine | `gno/p/nym-terrakin009/policy` | Stateless evaluator (`ALLOW_INSTANT`, `ESCALATE_PENDING`, `DENY`), block-height sliding window tracker, overflow-safe `int64` math. |
| Custody and audit realm | `gno/r/nym-terrakin009/mandate` | Multi-vault `ugnot` custody (`chain/banker`), mandates, escalation queue, 1-tx freeze switch, `p/nt/avl/v0` audit log, JSON getters, `gnoweb` UI. |
| Cross-realm demo consumer | `gno/r/nym-terrakin009/mandate_demo` | Bounty registry enforcing agent payouts via `mandate.AuthorizeAction` in 3 lines of Go. |
| Web console | `web/` | Static RPC inspector, live `SimulateSpend` dry-run console, Adena `DoContract` and `gnokey` command builder. |
| Agent CLI and MCP guide | `cli/`, `docs/GNOMCP_INTEGRATION.md` | Zero-dependency Node CLI for `overview`, `vault`, `simulate`, and `build-tx`. |

---

## Security Invariants

1. **Phantom `OriginSend` rejection:** `CreateVault` and `Deposit` check `cur.Previous().IsUserCall()` before reading `unsafe.OriginSend()`, blocking intermediate realms and `maketx run` scripts from spoofing deposit amounts.
2. **Caller-derived agent identity:** `ExecuteSpend` reads the agent address strictly from `cur.Previous().Address()`. `AuthorizeAction` requires a cross-realm caller (`cur.Previous().PkgPath() != ""`) and checks `agent == unsafe.OriginCaller() || agent == caller.Address()`.
3. **Rolling window preserved across policy edits:** Updating a mandate via `IssueMandate` keeps the existing `WindowTracker`, so an agent or compromised key cannot reset its rolling window spend by re-issuing limits.
4. **Checks-effects-interactions:** Vault balance, totals, and window entries update before `banker.NewBanker(banker.BankerTypeRealmSend, cur).SendCoins(...)`.
5. **Freeze blocks approvals while preserving owner exit:** `EmergencyFreeze` blocks both `ExecuteSpend` and `ApproveEscalation`, while `Withdraw` stays open for the vault owner so custody funds cannot be locked.
6. **Block-height sliding window:** Rolling spend expires deterministically at `entry.Height <= currentHeight - windowBlocks`, avoiding wall-clock drift.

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

Tested on Gno `v1.8.1` (**24/24 PASS**: `policy` 14/14, `mandate` 6/6, `mandate_demo` 1/1, `cli/cli.test.mjs` 3/3):

```powershell
# 1. Sync packages into your gno-src checkout ($env:GNO_ROOT defaults to $HOME/gno-src)
.\scripts\sync_gno_packages.ps1
$GNO_ROOT = if ($env:GNO_ROOT) { $env:GNO_ROOT } else { "$env:USERPROFILE\gno-src" }

gno test -root-dir $GNO_ROOT -v "$GNO_ROOT\examples\gno.land\p\nym-terrakin009\policy"
gno test -root-dir $GNO_ROOT -v "$GNO_ROOT\examples\gno.land\r\nym-terrakin009\mandate"
gno test -root-dir $GNO_ROOT -v "$GNO_ROOT\examples\gno.land\r\nym-terrakin009\mandate_demo"

# 2. Run Agent CLI tests
node --test cli\cli.test.mjs

# 3. Serve Web Console locally
npx --yes serve web -l 4173
```

---

## Live Deployment Manifest (`onyx-1`)

- **Namespace:** `nym-terrakin009` (`Register` tx `ajF/lxSWAqa3YcIYwLJ3PYLwMpKEtZn9sIshkXrYYh4=`, height `1615828`)
- **Owner (`terrakin-onyx`):** `g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr`
- **Agent (`terrakin-agent`):** `g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y`
- **Deployed packages:**
  - `gno.land/p/nym-terrakin009/policy`: `UAo+iByPDwPoL7wEwZJUBJwLUYV/p5KefIjqVevgskE=` (height `1615830`)
  - `gno.land/r/nym-terrakin009/mandate`: `OiUV5q7ZhtmTvefMuzdSzPRWT92Ph/h1RRjz8V9D9Jw=` (height `1615833`)
  - `gno.land/r/nym-terrakin009/mandate_demo`: `IHYU6oyFPwX+rW4E3teq1ffGRwUSzvwLubdT2lqtna8=` (height `1615835`)
- **Seeded demo transactions ([`deployments/onyx-1-seed.json`](./deployments/onyx-1-seed.json)):**
  - `CreateVault` (`v1`, `5 GNOT`): `vp51wxE0QGOojoOz3uj2uVteh4vuVHfHEflWPaSgGts=`
  - `IssueMandate`: `A9weRg4VlJbJahFBc2hwaR7V9kaTrCwhh3j1dbrf+jk=`
  - `ExecuteSpend` (`ALLOW_INSTANT:a3`): `J6dTq0UFhLuDRFHxTtAvLX/0qfUxMvynUwJ2M/rDXCQ=`
  - `ExecuteSpend` (`DENY:EXCEEDS_HARD_CAP`): `tgNBPhs/Kw6RibpBPD1cUXY3n6YW0kR/m5xboUJ4Yas=`
  - `ExecuteSpend` (`ESCALATE_PENDING:e1`): `9+GRcb0RXrm00sR1sUTcLhMPvX679TJvHlbwlXgZrpQ=`
  - `ApproveEscalation` (`APPROVED:a6`): `MB1H04h0kh8UJRqW31ns1dUDwXEmK5uJ5Y3/e9y6oh0=`
  - `EmergencyFreeze` / `DENY:POLICY_FROZEN` / `UnfreezeVault`: `B5WUh6TBXgv+OWCsTtpGHIiA3nXOrUAblMGM9cR0bMg=` / `UtnPwwiuVV5rnrDYBKvuxivkCR3d92czaguqJ4JHbbs=` / `5bPWmvr2Ld1wrHhj9vmmiClbPdeTDrF0C+tAeKzVo6s=`
  - `ExecuteSpend` (`ESCALATE_PENDING:e2` kept open in queue): `CggsjTRpr6YUzdBJ6+/dVj9eqeJqr/kSH+ZIKmjkkds=`
  - `mandate_demo.CreateBounty` / `DisburseBounty` (`a11`): `ISdRU4cQ2GqE3I5Yno2dbLhhFD9AHthqdQOlgZlGDVg=` / `C7nzZTT6TeiftKatDitaQU8WKzfEymHZ8DHpW9dnez0=`
- **License:** [MIT](./LICENSE)
