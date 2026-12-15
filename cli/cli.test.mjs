import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArgs,
  toHex,
  parseQEvalString,
  buildTxCommandFromAction,
} from './mandate-cli.mjs';

test('parseArgs extracts positionals and flags', () => {
  const { positionals, flags } = parseArgs([
    'simulate',
    '--vault', 'v1',
    '--agent', 'g1agent',
    '--to', 'g1dest',
    '--amount', '250000',
  ]);
  assert.deepEqual(positionals, ['simulate']);
  assert.equal(flags.vault, 'v1');
  assert.equal(flags.agent, 'g1agent');
  assert.equal(flags.to, 'g1dest');
  assert.equal(flags.amount, '250000');
});

test('toHex and parseQEvalString round-trip Gno qeval strings', () => {
  assert.equal(toHex('ab'), '0x6162');
  const raw = '("{\\"outcome\\":\\"ALLOW_INSTANT\\",\\"ok\\":true}" string)';
  const parsed = JSON.parse(parseQEvalString(raw));
  assert.equal(parsed.outcome, 'ALLOW_INSTANT');
  assert.equal(parsed.ok, true);
});

test('buildTxCommandFromAction generates valid gnokey calls', () => {
  const spendCmd = buildTxCommandFromAction('execute-spend', {
    vault: 'v1',
    to: 'g1dest',
    amount: '300000',
    action: 'bounty_payout',
    memo: 'task 14',
    key: 'agent-key',
  });
  assert.match(spendCmd, /gnokey maketx call/);
  assert.match(spendCmd, /-func "ExecuteSpend"/);
  assert.match(spendCmd, /-args "v1"/);
  assert.match(spendCmd, /-args "300000"/);
  assert.match(spendCmd, /"agent-key"/);

  const freezeCmd = buildTxCommandFromAction('freeze', { vault: 'v2' });
  assert.match(freezeCmd, /-func "EmergencyFreeze"/);
  assert.match(freezeCmd, /-args "v2"/);
  assert.match(freezeCmd, /-chainid "gnoland-1"/);

  const guardianCmd = buildTxCommandFromAction('set-guardian', { vault: 'v1', guardian: 'g1watch' });
  assert.match(guardianCmd, /-func "SetGuardian"/);
  assert.match(guardianCmd, /-args "g1watch"/);

  const cancelCmd = buildTxCommandFromAction('cancel', { vault: 'v1', esc: 'e2' });
  assert.match(cancelCmd, /-func "CancelEscalation"/);
  assert.match(cancelCmd, /-args "e2"/);

  const pruneCmd = buildTxCommandFromAction('prune-expired', { vault: 'v1', esc: 'e1' });
  assert.match(pruneCmd, /-func "PruneExpiredEscalation"/);
  assert.match(pruneCmd, /-args "e1"/);
});
