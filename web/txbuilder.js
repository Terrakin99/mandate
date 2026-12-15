export const TX_METHODS = {
  CreateVault: {
    send: true,
    defaultSend: '5000000ugnot',
    fields: [
      { key: 'label', label: 'Vault label', type: 'text', defaultValue: 'Operations Treasury' },
    ],
  },
  Deposit: {
    send: true,
    defaultSend: '1000000ugnot',
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
    ],
  },
  IssueMandate: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'agent', label: 'Agent address', type: 'text', defaultValue: 'g1...' },
      { key: 'label', label: 'Agent label', type: 'text', defaultValue: 'Treasury Bot' },
      { key: 'autoMax', label: 'Auto-approve cap (ugnot)', type: 'number', defaultValue: '500000' },
      { key: 'hardMax', label: 'Hard cap (ugnot)', type: 'number', defaultValue: '2000000' },
      { key: 'windowBlocks', label: 'Window blocks', type: 'number', defaultValue: '100' },
      { key: 'windowBudget', label: 'Window budget (ugnot)', type: 'number', defaultValue: '2500000' },
      { key: 'recipientsCSV', label: 'Allowed recipients CSV (optional)', type: 'text', defaultValue: '' },
      { key: 'actionsCSV', label: 'Allowed action tags CSV', type: 'text', defaultValue: 'ops_spend,bounty_payout' },
      { key: 'escalateNewRecipient', label: 'Escalate new recipients (true/false)', type: 'text', defaultValue: 'true' },
      { key: 'expiryHeight', label: 'Expiry block height (0 = none)', type: 'number', defaultValue: '0' },
    ],
  },
  RevokeMandate: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'agent', label: 'Agent address to revoke', type: 'text', defaultValue: 'g1...' },
    ],
  },
  ExecuteSpend: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'recipient', label: 'Recipient address', type: 'text', defaultValue: 'g1...' },
      { key: 'amount', label: 'Amount (ugnot)', type: 'number', defaultValue: '250000' },
      { key: 'actionTag', label: 'Action tag', type: 'text', defaultValue: 'ops_spend' },
      { key: 'memo', label: 'Memo', type: 'text', defaultValue: 'RPC node invoice' },
    ],
  },
  ApproveEscalation: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'escID', label: 'Escalation ID', type: 'text', defaultValue: 'e1' },
    ],
  },
  RejectEscalation: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'escID', label: 'Escalation ID', type: 'text', defaultValue: 'e1' },
      { key: 'note', label: 'Rejection note', type: 'text', defaultValue: 'unverified recipient' },
    ],
  },
  CancelEscalation: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'escID', label: 'Escalation ID', type: 'text', defaultValue: 'e1' },
    ],
  },
  PruneExpiredEscalation: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'escID', label: 'Escalation ID', type: 'text', defaultValue: 'e1' },
    ],
  },
  SetGuardian: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'guardian', label: 'Watchtower guardian address (blank to clear)', type: 'text', defaultValue: '' },
    ],
  },
  SetEscalationTTL: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'ttlBlocks', label: 'Escalation TTL (blocks; 0 = no expiry)', type: 'number', defaultValue: '17280' },
    ],
  },
  EmergencyFreeze: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
    ],
  },
  UnfreezeVault: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
    ],
  },
  Withdraw: {
    send: false,
    fields: [
      { key: 'vaultID', label: 'Vault ID', type: 'text', defaultValue: 'v1' },
      { key: 'amount', label: 'Amount (ugnot)', type: 'number', defaultValue: '500000' },
    ],
  },
};

function shQuote(val) {
  return `"${String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function buildGnokeyCommand({ keyName, chainId, rpcUrl, realmPath, method, args, send }) {
  const argFlags = args.map((a) => `  -args ${shQuote(a)}`).join(' \\\n');
  const sendLine = send ? `  -send ${shQuote(send)} \\\n` : '';
  return [
    `gnokey maketx call \\`,
    `  -pkgpath ${shQuote(realmPath)} \\`,
    `  -func ${shQuote(method)} \\`,
    argFlags ? argFlags + ' \\' : null,
    sendLine ? sendLine.trimEnd() : null,
    `  -max-deposit "5000000ugnot" \\`,
    `  -gas-fee "1000000ugnot" \\`,
    `  -gas-wanted "15000000" \\`,
    `  -chainid ${shQuote(chainId)} \\`,
    `  -remote ${shQuote(rpcUrl)} \\`,
    `  -broadcast \\`,
    `  ${shQuote(keyName)}`,
  ].filter(Boolean).join('\n');
}

export function buildAdenaPayload({ caller, realmPath, method, args, send }) {
  return {
    messages: [
      {
        type: '/vm.m_call',
        value: {
          caller: caller || '<connected-adena-address>',
          send: send || '',
          pkg_path: realmPath,
          func: method,
          args: args.map((a) => String(a)),
        },
      },
    ],
    memo: `Mandate: ${method}`,
  };
}
