import { NETWORKS, fetchChainStatus, abciQEval, formatUGNOT, shortAddr } from './rpc.js';
import { TX_METHODS, buildGnokeyCommand, buildAdenaPayload } from './txbuilder.js';

const SAMPLE_OVERVIEW = {
  height: 18420,
  realmBalance: 3750000,
  vaultCount: 1,
  totalAudits: 7,
  totalEscalations: 1,
  totalFrozenEvents: 0,
  vaults: [
    {
      id: 'v1',
      label: 'Operations Treasury (Sample)',
      owner: 'g1sampleowner000000000000000000000000000001',
      balance: 3750000,
      totalDeposited: 5000000,
      totalSpent: 1250000,
      frozen: false,
      mandateCount: 1,
      pendingCount: 1,
      auditCount: 7,
    },
  ],
};

const SAMPLE_VAULT = {
  id: 'v1',
  label: 'Operations Treasury (Sample)',
  owner: 'g1sampleowner000000000000000000000000000001',
  balance: 3750000,
  totalDeposited: 5000000,
  totalSpent: 1250000,
  frozen: false,
  createdHeight: 18400,
  height: 18420,
  pendingCount: 1,
  mandates: [
    {
      agent: 'g1sampleagent000000000000000000000000000002',
      label: 'Ops Runner Agent',
      revoked: false,
      autoApproveMax: 500000,
      hardCapMax: 2000000,
      windowBlocks: 100,
      windowBudget: 2500000,
      windowUsed: 1250000,
      windowRemaining: 1250000,
      escalateNewRecipient: true,
      expiryHeight: 0,
      totalExecuted: 1250000,
      txCount: 2,
      allowedRecipients: ['g1samplevendor00000000000000000000000000003'],
      allowedActions: ['ops_spend', 'bounty_payout'],
    },
  ],
  escalations: [
    {
      id: 'e1',
      agent: 'g1sampleagent000000000000000000000000000002',
      recipient: 'g1samplevendor00000000000000000000000000003',
      amount: 1200000,
      actionTag: 'ops_spend',
      memo: 'Indexer GPU cluster invoice',
      reasonCode: 'EXCEEDS_AUTO_APPROVE',
      callerRealm: '',
      status: 'PENDING',
      createdHeight: 18418,
      resolvedHeight: 0,
      resolutionNote: '',
    },
  ],
  audits: [
    {
      id: 'a7',
      height: 18419,
      actor: 'g1sampleagent000000000000000000000000000002',
      recipient: 'g1samplevendor00000000000000000000000000003',
      amount: 3000000,
      actionTag: 'ops_spend',
      outcome: 'DENY',
      reasonCode: 'EXCEEDS_HARD_CAP',
      memo: 'Rogue cap test',
      callerRealm: '',
    },
    {
      id: 'a6',
      height: 18418,
      actor: 'g1sampleagent000000000000000000000000000002',
      recipient: 'g1samplevendor00000000000000000000000000003',
      amount: 1200000,
      actionTag: 'ops_spend',
      outcome: 'ESCALATE_PENDING',
      reasonCode: 'EXCEEDS_AUTO_APPROVE',
      memo: 'Indexer GPU cluster invoice [esc:e1]',
      callerRealm: '',
    },
    {
      id: 'a5',
      height: 18415,
      actor: 'g1sampleagent000000000000000000000000000002',
      recipient: 'g1samplevendor00000000000000000000000000003',
      amount: 250000,
      actionTag: 'ops_spend',
      outcome: 'ALLOW_INSTANT',
      reasonCode: 'OK',
      memo: 'Telemetry RPC quota',
      callerRealm: '',
    },
  ],
};

const state = {
  networkKey: 'mainnet',
  realmPath: 'gno.land/r/nym-terrakin009/mandate',
  selectedVaultId: 'v1',
  adenaAddress: '',
  isSample: false,
  overview: null,
  vault: null,
};

const el = (id) => document.getElementById(id);

function currentNet() {
  return NETWORKS[state.networkKey];
}

function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function outcomeBadgeClass(outcome) {
  if (outcome === 'ALLOW_INSTANT' || outcome === 'APPROVED_EXECUTED' || outcome === 'APPROVED' || outcome === 'ACTIVE') {
    return 'badge-ok';
  }
  if (outcome === 'ESCALATE_PENDING' || outcome === 'PENDING') {
    return 'badge-warn';
  }
  if (outcome === 'DENY' || outcome === 'ADMIN_FREEZE' || outcome === 'FROZEN' || outcome === 'REJECTED' || outcome === 'ESCALATION_REJECTED' || outcome === 'EXPIRED' || outcome === 'ESCALATION_EXPIRED') {
    return 'badge-danger';
  }
  return 'badge-neutral';
}

function setBanner(msg, show = true) {
  const b = el('noticeBanner');
  if (!show || !msg) {
    b.classList.add('hidden');
    b.textContent = '';
    return;
  }
  b.textContent = msg;
  b.classList.remove('hidden');
}

async function syncChain() {
  const net = currentNet();
  state.realmPath = el('realmInput').value.trim() || 'gno.land/r/nym-terrakin009/mandate';
  el('chainIdTag').textContent = net.id;
  const relPath = state.realmPath.replace(/^gno\.land\//, '');
  el('gnowebLink').href = `${net.gnoweb}/${relPath}`;
  const demoEl = el('demoGnowebLink');
  if (demoEl) demoEl.href = `${net.gnoweb}/${relPath}_demo`;
  el('connDot').className = 'dot dot-warn';
  el('connText').textContent = `Querying ${net.rpc}...`;
  el('sampleBadge').classList.add('hidden');
  el('loadSampleBtn').classList.add('hidden');
  el('switchLocalBtn').classList.add('hidden');
  setBanner('', false);

  try {
    const st = await fetchChainStatus(net.rpc);
    el('blockHeight').textContent = `Block #${st.height.toLocaleString('en-US')}`;
    el('chainIdTag').textContent = st.network || net.id;

    const overviewRaw = await abciQEval(net.rpc, state.realmPath, 'GetOverviewJSON()');
    const overview = JSON.parse(overviewRaw);
    state.isSample = false;
    state.overview = overview;

    if (overview.vaults && overview.vaults.length > 0) {
      if (!overview.vaults.some((v) => v.id === state.selectedVaultId)) {
        state.selectedVaultId = overview.vaults[0].id;
      }
      const vaultRaw = await abciQEval(net.rpc, state.realmPath, `GetVaultJSON(${JSON.stringify(state.selectedVaultId)})`);
      state.vault = JSON.parse(vaultRaw);
    } else {
      state.vault = null;
    }

    el('connDot').className = 'dot dot-ok';
    el('connText').textContent = `Connected · ${net.label}`;
    renderDashboard();
  } catch (err) {
    el('connDot').className = 'dot dot-err';
    el('connText').textContent = `RPC check failed: ${err.message}`;
    el('loadSampleBtn').classList.remove('hidden');
    if (state.networkKey !== 'local') {
      el('switchLocalBtn').classList.remove('hidden');
    }
    setBanner(`Could not load "${state.realmPath}" from ${net.rpc} (${err.message}). If running locally, switch to Local gnodev or inspect the labeled sample preview.`);
    if (!state.overview) {
      loadSamplePreview();
    }
  }
}

function loadSamplePreview() {
  state.isSample = true;
  state.overview = SAMPLE_OVERVIEW;
  state.vault = SAMPLE_VAULT;
  state.selectedVaultId = 'v1';
  el('sampleBadge').classList.remove('hidden');
  el('blockHeight').textContent = `Sample #${SAMPLE_OVERVIEW.height}`;
  renderDashboard();
}

function renderDashboard() {
  const ov = state.overview;
  if (!ov) return;

  el('kpiCustody').textContent = formatUGNOT(ov.realmBalance);
  el('kpiVaults').textContent = String(ov.vaultCount ?? 0);
  const pendingSum = (ov.vaults || []).reduce((acc, v) => acc + Number(v.pendingCount || 0), 0);
  el('kpiPending').textContent = String(pendingSum);
  el('kpiAudits').textContent = String(ov.totalAudits ?? 0);

  const sel = el('vaultSelect');
  sel.innerHTML = '';
  if (!ov.vaults || ov.vaults.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No vaults yet';
    sel.appendChild(opt);
  } else {
    for (const v of ov.vaults) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = `${v.id} — ${v.label} (${formatUGNOT(v.balance)})`;
      opt.selected = v.id === state.selectedVaultId;
      sel.appendChild(opt);
    }
  }

  const v = state.vault;
  if (!v || v.error) {
    el('vaultStatusBadge').textContent = 'EMPTY';
    el('vaultStatusBadge').className = 'badge badge-neutral';
    el('vaultBalanceText').textContent = 'Balance: —';
    el('vaultOwnerText').textContent = 'Owner: —';
    if (el('vaultGuardianText')) el('vaultGuardianText').textContent = 'Guardian: —';
    el('mandatesList').innerHTML = '<div class="muted">Create a vault in Transaction Builder to begin.</div>';
    el('escalationsList').innerHTML = '<div class="muted">No escalations.</div>';
    el('auditTableBody').innerHTML = '';
    return;
  }

  el('vaultStatusBadge').textContent = v.frozen ? 'FROZEN' : 'ACTIVE';
  el('vaultStatusBadge').className = `badge ${v.frozen ? 'badge-danger' : 'badge-ok'}`;
  el('vaultBalanceText').textContent = `Balance: ${formatUGNOT(v.balance)}`;
  el('vaultOwnerText').textContent = `Owner: ${shortAddr(v.owner)}`;
  if (el('vaultGuardianText')) {
    el('vaultGuardianText').textContent = `Guardian: ${v.guardian ? shortAddr(v.guardian) : 'None'}`;
  }
  el('freezeQuickBtn').textContent = v.frozen ? 'Unfreeze vault' : 'Emergency freeze';

  // Populate simulator defaults from first mandate if empty
  if (v.mandates && v.mandates.length > 0) {
    if (!el('simAgent').value) el('simAgent').value = v.mandates[0].agent;
    if (!el('simRecipient').value && v.mandates[0].allowedRecipients?.length > 0) {
      el('simRecipient').value = v.mandates[0].allowedRecipients[0];
    }
  }

  renderMandates(v);
  renderEscalations(v);
  renderAudits(v);
}

function renderMandates(v) {
  const list = el('mandatesList');
  const mandates = v.mandates || [];
  el('mandateCountTag').textContent = `${mandates.length} agent(s)`;
  if (mandates.length === 0) {
    list.innerHTML = '<div class="muted">No agent mandates issued for this vault.</div>';
    return;
  }

  list.innerHTML = mandates.map((m) => {
    const pct = m.windowBudget > 0 ? Math.min(100, Math.round((m.windowUsed / m.windowBudget) * 100)) : 0;
    const isExpired = m.expiryHeight > 0 && v.height > m.expiryHeight;
    const status = m.revoked ? 'REVOKED' : isExpired ? 'EXPIRED' : v.frozen ? 'PAUSED' : 'ACTIVE';
    const badgeCls = m.revoked || isExpired || v.frozen ? 'badge-danger' : 'badge-ok';
    return `
      <div class="item-box">
        <div class="item-top">
          <div>
            <strong>${escapeHTML(m.label)}</strong>
            <span class="mono muted">${escapeHTML(shortAddr(m.agent))}</span>
          </div>
          <span class="badge ${badgeCls}">${status}</span>
        </div>
        <div class="item-meta mono">
          <span>Auto: ${formatUGNOT(m.autoApproveMax)}</span>
          <span>Hard: ${formatUGNOT(m.hardCapMax)}</span>
          <span>Window: ${formatUGNOT(m.windowUsed)} / ${formatUGNOT(m.windowBudget)} (${m.windowBlocks} blk)</span>
        </div>
        <div class="meter"><div class="meter-fill" style="width:${pct}%"></div></div>
        <div class="item-meta">
          <span>Actions: <code class="mono">${escapeHTML((m.allowedActions || []).join(', ') || '*')}</code></span>
          <span>Executed: <code class="mono">${formatUGNOT(m.totalExecuted)}</code> (${m.txCount} txs)</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderEscalations(v) {
  const list = el('escalationsList');
  const escs = v.escalations || [];
  el('queueCountTag').textContent = `${escs.length} item(s)`;
  if (escs.length === 0) {
    list.innerHTML = '<div class="muted">No escalated transactions.</div>';
    return;
  }

  list.innerHTML = escs.map((e) => {
    const isExpired = e.status === 'PENDING' && Boolean(e.expired);
    const actionsHTML = e.status === 'PENDING'
      ? (isExpired
        ? `<div class="btn-row" style="margin-top:0.5rem">
             <button class="btn btn-danger-outline btn-sm" data-esc-act="PruneExpiredEscalation" data-esc-id="${escapeHTML(e.id)}">Prune expired</button>
           </div>`
        : `<div class="btn-row" style="margin-top:0.5rem">
             <button class="btn btn-primary btn-sm" data-esc-act="ApproveEscalation" data-esc-id="${escapeHTML(e.id)}">Approve</button>
             <button class="btn btn-danger-outline btn-sm" data-esc-act="RejectEscalation" data-esc-id="${escapeHTML(e.id)}">Reject</button>
             <button class="btn btn-ghost btn-sm" data-esc-act="CancelEscalation" data-esc-id="${escapeHTML(e.id)}">Cancel</button>
           </div>`)
      : '';
    const displayStatus = isExpired ? 'EXPIRED' : e.status;
    return `
      <div class="item-box">
        <div class="item-top">
          <span class="mono"><strong>${escapeHTML(e.id)}</strong> · ${formatUGNOT(e.amount)}</span>
          <span class="badge ${outcomeBadgeClass(displayStatus)}">${escapeHTML(displayStatus)}</span>
        </div>
        <div class="item-meta mono">
          <span>Agent: ${escapeHTML(shortAddr(e.agent))}</span>
          <span>To: ${escapeHTML(shortAddr(e.recipient))}</span>
          <span>Reason: ${escapeHTML(e.reasonCode)}</span>
          ${e.expiresHeight ? `<span>TTL: #${escapeHTML(e.expiresHeight)}</span>` : ''}
        </div>
        <div class="item-meta" style="margin-top:0.25rem">
          <span>${escapeHTML(e.memo || '—')}</span>
          ${e.callerRealm ? `<span class="mono">via ${escapeHTML(e.callerRealm)}</span>` : ''}
        </div>
        ${actionsHTML}
      </div>
    `;
  }).join('');

  list.querySelectorAll('[data-esc-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-esc-act');
      const escId = btn.getAttribute('data-esc-id');
      switchTab('builder');
      el('txMethod').value = act;
      renderTxFields();
      const vInput = el('txField_vaultID');
      const eInput = el('txField_escID');
      if (vInput) vInput.value = state.selectedVaultId;
      if (eInput) eInput.value = escId;
      updateTxPreview();
    });
  });
}

function renderAudits(v) {
  const tbody = el('auditTableBody');
  const filter = el('auditOutcomeFilter').value;
  const rows = (v.audits || []).filter((a) => !filter || a.outcome === filter);
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="muted">No matching audit entries.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map((a) => `
    <tr>
      <td class="mono">${escapeHTML(a.id)}</td>
      <td class="mono">${escapeHTML(a.height)}</td>
      <td><span class="badge ${outcomeBadgeClass(a.outcome)}">${escapeHTML(a.outcome)}</span></td>
      <td class="mono">${escapeHTML(a.reasonCode)}</td>
      <td class="mono">${escapeHTML(shortAddr(a.actor))}</td>
      <td class="mono">${escapeHTML(shortAddr(a.recipient))}</td>
      <td class="mono">${formatUGNOT(a.amount)}</td>
      <td class="mono">${escapeHTML(a.actionTag)}</td>
      <td>${escapeHTML(a.callerRealm ? `${a.callerRealm} — ${a.memo}` : a.memo)}</td>
    </tr>
  `).join('');
}

async function runSimulation(e) {
  e.preventDefault();
  const vaultID = el('simVaultId').value.trim();
  const agent = el('simAgent').value.trim();
  const recipient = el('simRecipient').value.trim();
  const amount = Number(el('simAmount').value);
  const tag = el('simAction').value.trim();
  const net = currentNet();
  const t0 = performance.now();

  if (state.isSample) {
    el('simLatency').textContent = 'Sample offline eval';
    const m = SAMPLE_VAULT.mandates[0];
    let outcome = 'ALLOW_INSTANT';
    let code = 'OK';
    let reason = 'within autonomous mandate limits';
    if (amount > m.hardCapMax) {
      outcome = 'DENY';
      code = 'EXCEEDS_HARD_CAP';
      reason = `amount ${amount} exceeds hard cap ${m.hardCapMax}`;
    } else if (amount > m.autoApproveMax) {
      outcome = 'ESCALATE_PENDING';
      code = 'EXCEEDS_AUTO_APPROVE';
      reason = `amount ${amount} exceeds auto-approve cap ${m.autoApproveMax}`;
    }
    renderSimResult({
      ok: outcome === 'ALLOW_INSTANT',
      outcome,
      reasonCode: code,
      reason,
      vaultBalance: SAMPLE_VAULT.balance,
      windowUsed: m.windowUsed,
      windowRemaining: m.windowRemaining,
      height: SAMPLE_VAULT.height,
      vaultFrozen: SAMPLE_VAULT.frozen,
    });
    return;
  }

  try {
    const expr = `SimulateSpend(${JSON.stringify(vaultID)},${JSON.stringify(agent)},${JSON.stringify(recipient)},${amount},${JSON.stringify(tag)})`;
    const raw = await abciQEval(net.rpc, state.realmPath, expr);
    const ms = Math.round(performance.now() - t0);
    el('simLatency').textContent = `${ms} ms (live vm/qeval)`;
    renderSimResult(JSON.parse(raw));
  } catch (err) {
    el('simResultBox').innerHTML = `<div class="notice">Simulation failed: ${escapeHTML(err.message)}</div>`;
  }
}

function renderSimResult(res) {
  const badgeCls = outcomeBadgeClass(res.outcome);
  el('simResultBox').innerHTML = `
    <div class="sim-verdict">
      <div>
        <span class="badge ${badgeCls}">${escapeHTML(res.outcome)}</span>
        <span class="mono muted" style="margin-left:0.5rem">${escapeHTML(res.reasonCode)}</span>
      </div>
      <div>${escapeHTML(res.reason)}</div>
      <div class="item-meta mono">
        <span>Vault balance: ${formatUGNOT(res.vaultBalance)}</span>
        <span>Window used: ${formatUGNOT(res.windowUsed)}</span>
        <span>Window left: ${formatUGNOT(res.windowRemaining)}</span>
      </div>
      <pre class="code-box mono">${escapeHTML(JSON.stringify(res, null, 2))}</pre>
    </div>
  `;
}

function renderTxFields() {
  const method = el('txMethod').value;
  const spec = TX_METHODS[method];
  const wrap = el('txDynamicFields');
  wrap.innerHTML = '';

  for (const f of spec.fields) {
    let val = f.defaultValue;
    if (f.key === 'vaultID' && state.selectedVaultId) val = state.selectedVaultId;
    if (f.key === 'agent' && state.vault?.mandates?.[0]?.agent) val = state.vault.mandates[0].agent;
    if (f.key === 'recipient' && state.vault?.mandates?.[0]?.allowedRecipients?.[0]) {
      val = state.vault.mandates[0].allowedRecipients[0];
    }
    const label = document.createElement('label');
    label.className = 'field';
    label.innerHTML = `
      <span>${escapeHTML(f.label)}</span>
      <input id="txField_${f.key}" type="${f.type}" value="${escapeHTML(val)}" />
    `;
    label.querySelector('input').addEventListener('input', updateTxPreview);
    wrap.appendChild(label);
  }

  if (spec.send) {
    const label = document.createElement('label');
    label.className = 'field';
    label.innerHTML = `
      <span>Attach send coins (-send)</span>
      <input id="txField_send" type="text" value="${escapeHTML(spec.defaultSend)}" />
    `;
    label.querySelector('input').addEventListener('input', updateTxPreview);
    wrap.appendChild(label);
  }
  updateTxPreview();
}

function gatherTxArgs() {
  const method = el('txMethod').value;
  const spec = TX_METHODS[method];
  const args = spec.fields.map((f) => el(`txField_${f.key}`)?.value ?? '');
  const send = spec.send ? (el('txField_send')?.value.trim() ?? '') : '';
  return { method, args, send };
}

function updateTxPreview() {
  const { method, args, send } = gatherTxArgs();
  const net = currentNet();
  const keyName = el('txKeyName').value.trim() || 'terrakin-onyx';
  const cmd = buildGnokeyCommand({
    keyName,
    chainId: net.id,
    rpcUrl: net.rpc,
    realmPath: state.realmPath,
    method,
    args,
    send,
  });
  const adena = buildAdenaPayload({
    caller: state.adenaAddress,
    realmPath: state.realmPath,
    method,
    args,
    send,
  });
  el('gnokeyOutput').textContent = cmd;
  el('adenaOutput').textContent = JSON.stringify(adena, null, 2);
}

async function connectAdena() {
  if (!window.adena) {
    setBanner('Adena wallet extension not detected in this browser. You can still inspect live state, simulate policies, and copy gnokey commands.');
    return;
  }
  try {
    await window.adena.AddEstablish('Mandate Console');
    const acc = await window.adena.GetAccount();
    const addr = acc?.data?.address;
    if (addr) {
      state.adenaAddress = addr;
      el('adenaBtn').textContent = shortAddr(addr);
      updateTxPreview();
    }
  } catch (err) {
    setBanner(`Adena connection failed: ${err.message || err}`);
  }
}

async function executeAdena() {
  if (!window.adena) {
    setBanner('Adena wallet extension is not installed. Copy the gnokey command on the right to execute via CLI.');
    return;
  }
  if (!state.adenaAddress) {
    await connectAdena();
  }
  const { method, args, send } = gatherTxArgs();
  const payload = buildAdenaPayload({
    caller: state.adenaAddress,
    realmPath: state.realmPath,
    method,
    args,
    send,
  });
  const resBox = el('adenaTxResult');
  resBox.classList.remove('hidden');
  resBox.textContent = 'Submitting to Adena...';
  try {
    const res = await window.adena.DoContract(payload);
    resBox.textContent = JSON.stringify(res);
    setTimeout(syncChain, 2500);
  } catch (err) {
    resBox.textContent = `Adena error: ${err.message || err}`;
  }
}

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.getAttribute('data-tab') === name);
  });
  ['inspector', 'simulator', 'builder'].forEach((id) => {
    el(`tab-${id}`).classList.toggle('hidden', id !== name);
  });
}

function init() {
  const params = new URLSearchParams(window.location.search);
  const netParam = params.get('net');
  if (netParam && NETWORKS[netParam]) {
    state.networkKey = netParam;
    el('networkSelect').value = netParam;
  }
  const realmParam = params.get('realm');
  if (realmParam) {
    state.realmPath = realmParam;
    el('realmInput').value = realmParam;
  }
  const vaultParam = params.get('vault');
  if (vaultParam) {
    state.selectedVaultId = vaultParam;
  }

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
  });

  el('networkSelect').addEventListener('change', (e) => {
    state.networkKey = e.target.value;
    syncChain();
  });
  el('refreshBtn').addEventListener('click', syncChain);
  el('adenaBtn').addEventListener('click', connectAdena);
  el('loadSampleBtn').addEventListener('click', loadSamplePreview);
  el('switchLocalBtn').addEventListener('click', () => {
    state.networkKey = 'local';
    el('networkSelect').value = 'local';
    syncChain();
  });

  el('vaultSelect').addEventListener('change', async (e) => {
    state.selectedVaultId = e.target.value;
    if (el('simVaultId') && state.selectedVaultId) el('simVaultId').value = state.selectedVaultId;
    if (!state.isSample && state.selectedVaultId) {
      try {
        const vaultRaw = await abciQEval(currentNet().rpc, state.realmPath, `GetVaultJSON(${JSON.stringify(state.selectedVaultId)})`);
        state.vault = JSON.parse(vaultRaw);
        renderDashboard();
      } catch (err) {
        setBanner(`Failed to load vault "${state.selectedVaultId}": ${err.message}`);
      }
    }
  });

  el('auditOutcomeFilter').addEventListener('change', () => {
    if (state.vault) renderAudits(state.vault);
  });

  el('freezeQuickBtn').addEventListener('click', () => {
    switchTab('builder');
    el('txMethod').value = state.vault?.frozen ? 'UnfreezeVault' : 'EmergencyFreeze';
    renderTxFields();
  });

  el('simForm').addEventListener('submit', runSimulation);
  document.querySelectorAll('[data-preset]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const p = chip.getAttribute('data-preset');
      if (p === 'instant') el('simAmount').value = '250000';
      if (p === 'escalate') el('simAmount').value = '1200000';
      if (p === 'rogue') el('simAmount').value = '3000000';
    });
  });

  el('txMethod').addEventListener('change', renderTxFields);
  el('txKeyName').addEventListener('input', updateTxPreview);
  el('copyCmdBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el('gnokeyOutput').textContent);
      el('txCopyStatus').textContent = 'Copied!';
      setTimeout(() => { el('txCopyStatus').textContent = 'Ready'; }, 1500);
    } catch {
      el('txCopyStatus').textContent = 'Select & copy manually';
    }
  });
  el('execAdenaBtn').addEventListener('click', executeAdena);

  renderTxFields();
  syncChain();
}

init();
