export const NETWORKS = {
  mainnet: {
    id: 'gnoland-1',
    label: 'Gno.land Mainnet (gnoland-1)',
    rpc: 'https://rpc.gno.land:443',
    gnoweb: 'https://gno.land',
  },
  onyx: {
    id: 'onyx-1',
    label: 'Onyx Testnet (onyx-1)',
    rpc: 'https://rpc.onyx.testnets.gno.land:443',
    gnoweb: 'https://onyx.testnets.gno.land',
  },
  local: {
    id: 'dev',
    label: 'Local gnodev (127.0.0.1:26657)',
    rpc: 'http://127.0.0.1:26657',
    gnoweb: 'http://127.0.0.1:8888',
  },
};

function toHex(str) {
  const bytes = new TextEncoder().encode(str);
  let out = '0x';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

function decodeBase64UTF8(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

// Extract the string literal from Gno vm/qeval return format: ("..." string)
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

export async function fetchChainStatus(rpcUrl) {
  const res = await fetch(`${rpcUrl}/status`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`RPC status HTTP ${res.status}`);
  const json = await res.json();
  return {
    network: json.result.node_info.network,
    height: Number(json.result.sync_info.latest_block_height),
  };
}

export async function abciQEval(rpcUrl, pkgPath, expr) {
  const payload = `${pkgPath}.${expr}`;
  const url = `${rpcUrl}/abci_query?path=%22vm/qeval%22&data=${toHex(payload)}`;
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`ABCI HTTP ${res.status}`);
  const json = await res.json();
  const resp = json?.result?.response;
  const base = resp?.ResponseBase || resp;
  if (base?.Error) {
    throw new Error(base.Log || JSON.stringify(base.Error));
  }
  if (!base?.Data) {
    throw new Error(base?.Log || 'Empty ABCI response');
  }
  return parseQEvalString(decodeBase64UTF8(base.Data));
}

export function formatUGNOT(ugnot) {
  const n = Number(ugnot || 0);
  const gnot = n / 1_000_000;
  return `${gnot.toLocaleString('en-US', { maximumFractionDigits: 6 })} GNOT`;
}

export function shortAddr(addr) {
  if (!addr || addr.length <= 16) return addr || '—';
  return `${addr.slice(0, 8)}...${addr.slice(-4)}`;
}
