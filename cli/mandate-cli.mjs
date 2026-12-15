#!/usr/bin/env node
/**
 * mandate-cli: zero-dependency agent and operator CLI for Mandate on Gno.land.
 *
 * Commands:
 *   overview [--rpc URL] [--realm PATH]
 *   vault <vaultID> [--rpc URL] [--realm PATH]
 *   simulate --vault <id> --agent <addr> --to <addr> --amount <ugnot> [--action <tag>] [--rpc URL] [--realm PATH]
 *   build-tx <create-vault|deposit|issue-mandate|execute-spend|approve|reject|freeze|unfreeze|withdraw> [flags]
 */

import process from 'node:process';

export const DEFAULT_RPC = 'https://rpc.gno.land:443';
export const DEFAULT_CHAIN_ID = 'gnoland-1';
export const DEFAULT_REALM = 'gno.land/r/nym-terrakin009/mandate';

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

export function toHex(str) {
  const buf = Buffer.from(str, 'utf8');
  return '0x' + buf.toString('hex');
}

export function parseQEvalString(raw) {
  const trimmed = raw.trim();
  const prefix = '("';
  const suffix = '" string)';
  if (trimmed.startsWith(prefix) && trimmed.endsWith(suffix)) {
    const inner = trimmed.slice(prefix.length, trimmed.length - suffix.length);
    return JSON.parse('"' + inner + '"');
  }
  return trimmed;
}

export async function abciQEval(rpcUrl, realmPath, expr) {
  const data = toHex(`${realmPath}.${expr}`);
  const url = `${rpcUrl.replace(/\/$/, '')}/abci_query?path=%22vm/qeval%22&data=${data}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`RPC HTTP ${res.status}`);
  }
  const json = await res.json();
  const resp = json?.result?.response;
  const base = resp?.ResponseBase || resp;
  if (base?.Error) {
    throw new Error(base.Log || JSON.stringify(base.Error));
  }
  if (!base?.Data) {
    throw new Error(base?.Log || 'Empty ABCI response');
  }
  const decoded = Buffer.from(base.Data, 'base64').toString('utf8');
  return parseQEvalString(decoded);
}

export function buildGnokeyCall({
  keyName = 'terrakin-onyx',
  chainId = DEFAULT_CHAIN_ID,
  rpcUrl = DEFAULT_RPC,
  realmPath = DEFAULT_REALM,
  func,
  args = [],
  send = '',
  gasFee = '1000000ugnot',
  gasWanted = '15000000',
  maxDeposit = '5000000ugnot',
}) {
  const quote = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const lines = [
    'gnokey maketx call',
    `  -pkgpath ${quote(realmPath)}`,
    `  -func ${quote(func)}`,
  ];
  for (const a of args) {
    lines.push(`  -args ${quote(a)}`);
  }
  if (send) {
    lines.push(`  -send ${quote(send)}`);
  }
  lines.push(`  -max-deposit ${quote(maxDeposit)}`);
  lines.push(`  -gas-fee ${quote(gasFee)}`);
  lines.push(`  -gas-wanted ${quote(gasWanted)}`);
  lines.push(`  -chainid ${quote(chainId)}`);
  lines.push(`  -remote ${quote(rpcUrl)}`);
  lines.push('  -broadcast');
  lines.push(`  ${quote(keyName)}`);
  return lines.join(' \\\n');
}

export function buildTxCommandFromAction(action, flags) {
  const common = {
    keyName: flags.key || 'terrakin-onyx',
    chainId: flags.chainid || DEFAULT_CHAIN_ID,
    rpcUrl: flags.rpc || DEFAULT_RPC,
    realmPath: flags.realm || DEFAULT_REALM,
  };

  switch (action) {
    case 'create-vault':
      return buildGnokeyCall({
        ...common,
        func: 'CreateVault',
        args: [flags.label || 'Agent Vault'],
        send: flags.send || '5000000ugnot',
      });
    case 'deposit':
      return buildGnokeyCall({
        ...common,
        func: 'Deposit',
        args: [flags.vault || 'v1'],
        send: flags.send || '1000000ugnot',
      });
    case 'issue-mandate':
      return buildGnokeyCall({
        ...common,
        func: 'IssueMandate',
        args: [
          flags.vault || 'v1',
          flags.agent || '',
          flags.label || 'Ops Agent',
          String(flags['auto-max'] ?? '500000'),
          String(flags['hard-max'] ?? '2000000'),
          String(flags['window-blocks'] ?? '100'),
          String(flags['window-budget'] ?? '2500000'),
          flags.recipients ?? '',
          flags.actions ?? 'ops_spend,bounty_payout',
          String(flags['escalate-new'] ?? 'true'),
          String(flags.expiry ?? '0'),
        ],
      });
    case 'execute-spend':
      return buildGnokeyCall({
        ...common,
        keyName: flags.key || 'terrakin-agent',
        func: 'ExecuteSpend',
        args: [
          flags.vault || 'v1',
          flags.to || '',
          String(flags.amount || '250000'),
          flags.action || 'ops_spend',
          flags.memo || 'agent spend',
        ],
      });
    case 'approve':
      return buildGnokeyCall({
        ...common,
        func: 'ApproveEscalation',
        args: [flags.vault || 'v1', flags.esc || 'e1'],
      });
    case 'reject':
      return buildGnokeyCall({
        ...common,
        func: 'RejectEscalation',
        args: [flags.vault || 'v1', flags.esc || 'e1', flags.note || 'rejected'],
      });
    case 'cancel':
      return buildGnokeyCall({
        ...common,
        keyName: flags.key || 'terrakin-agent',
        func: 'CancelEscalation',
        args: [flags.vault || 'v1', flags.esc || 'e1'],
      });
    case 'prune-expired':
      return buildGnokeyCall({
        ...common,
        func: 'PruneExpiredEscalation',
        args: [flags.vault || 'v1', flags.esc || 'e1'],
      });
    case 'set-guardian':
      return buildGnokeyCall({
        ...common,
        func: 'SetGuardian',
        args: [flags.vault || 'v1', flags.guardian ?? ''],
      });
    case 'set-ttl':
      return buildGnokeyCall({
        ...common,
        func: 'SetEscalationTTL',
        args: [flags.vault || 'v1', String(flags.ttl ?? '17280')],
      });
    case 'freeze':
      return buildGnokeyCall({
        ...common,
        func: 'EmergencyFreeze',
        args: [flags.vault || 'v1'],
      });
    case 'unfreeze':
      return buildGnokeyCall({
        ...common,
        func: 'UnfreezeVault',
        args: [flags.vault || 'v1'],
      });
    case 'withdraw':
      return buildGnokeyCall({
        ...common,
        func: 'Withdraw',
        args: [flags.vault || 'v1', String(flags.amount || '500000')],
      });
    default:
      throw new Error(`Unknown build-tx action: ${action}`);
  }
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];
  const rpc = flags.rpc || DEFAULT_RPC;
  const realm = flags.realm || DEFAULT_REALM;

  if (!cmd || cmd === 'help' || flags.help) {
    console.log(`mandate-cli

Usage:
  node mandate-cli.mjs overview [--rpc URL] [--realm PATH]
  node mandate-cli.mjs vault <vaultID> [--rpc URL] [--realm PATH]
  node mandate-cli.mjs simulate --vault <id> --agent <addr> --to <addr> --amount <ugnot> [--action <tag>]
  node mandate-cli.mjs build-tx <create-vault|deposit|issue-mandate|execute-spend|approve|reject|cancel|prune-expired|set-guardian|set-ttl|freeze|unfreeze|withdraw> [flags]`);
    return;
  }

  if (cmd === 'overview') {
    const raw = await abciQEval(rpc, realm, 'GetOverviewJSON()');
    console.log(JSON.stringify(JSON.parse(raw), null, 2));
    return;
  }

  if (cmd === 'vault') {
    const vaultID = positionals[1] || flags.vault || 'v1';
    const raw = await abciQEval(rpc, realm, `GetVaultJSON(${JSON.stringify(vaultID)})`);
    console.log(JSON.stringify(JSON.parse(raw), null, 2));
    return;
  }

  if (cmd === 'simulate') {
    const vaultID = flags.vault || 'v1';
    const agent = flags.agent;
    const to = flags.to;
    const amount = Number(flags.amount);
    const action = flags.action || 'ops_spend';
    if (!agent || !to || !Number.isFinite(amount)) {
      throw new Error('simulate requires --agent, --to, and numeric --amount');
    }
    const expr = `SimulateSpend(${JSON.stringify(vaultID)},${JSON.stringify(agent)},${JSON.stringify(to)},${amount},${JSON.stringify(action)})`;
    const raw = await abciQEval(rpc, realm, expr);
    const parsed = JSON.parse(raw);
    console.log(JSON.stringify(parsed, null, 2));
    if (parsed.outcome === 'DENY') {
      process.exitCode = 2;
    } else if (parsed.outcome === 'ESCALATE_PENDING') {
      process.exitCode = 3;
    }
    return;
  }

  if (cmd === 'build-tx') {
    const action = positionals[1];
    if (!action) {
      throw new Error('build-tx requires an action name');
    }
    console.log(buildTxCommandFromAction(action, flags));
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

const isEntrypoint = process.argv[1] && process.argv[1].endsWith('mandate-cli.mjs');
if (isEntrypoint) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
