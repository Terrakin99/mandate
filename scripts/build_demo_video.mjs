#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const EDGE_PATH = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const FFMPEG_CANDIDATE = path.join(
  os.homedir(),
  'tools',
  'ffmpeg',
  'ffmpeg-9.1-essentials_build',
  'bin',
  'ffmpeg.exe'
);

const DEFAULT_OWNER = 'g1fmkr62s0wypgpn9fdztr6jtnl7rs2gwwdgqpfr';
const DEFAULT_AGENT = 'g1jsjk0am8wugqpspe5tr9nreqxk20f7h5z9am4y';

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) {
        flags[k] = true;
      } else {
        flags[k] = v;
        i++;
      }
    }
  }
  return flags;
}

function findFfmpeg() {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }
  if (fs.existsSync(FFMPEG_CANDIDATE)) {
    return FFMPEG_CANDIDATE;
  }
  return 'ffmpeg';
}

function escapeHTML(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function runCliSimulate(rpc, realm, vaultId, agent, to, amount, action) {
  const cliPath = path.join(REPO_ROOT, 'cli', 'mandate-cli.mjs');
  const args = [
    cliPath,
    'simulate',
    '--rpc', rpc,
    '--realm', realm,
    '--vault', vaultId,
    '--agent', agent,
    '--to', to,
    '--amount', String(amount),
    '--action', action,
  ];
  const res = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 20000 });
  const raw = (res.stdout || res.stderr || '').trim();
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = { raw };
  }
  return {
    amount,
    exitCode: res.status ?? -1,
    parsed,
  };
}

function startStaticServer(dir) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  };
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.join(dir, rel);
      if (!full.startsWith(dir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full);
      res.writeHead(200, {
        'Content-Type': mime[ext] || 'application/octet-stream',
        'Connection': 'close',
      });
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function screenshotUrl(url, outPng, width = 1920, height = 960, waitMs = 2500) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mandate-edge-'));
  try {
    await execFileAsync(EDGE_PATH, [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${userDataDir}`,
      `--window-size=${width},${height}`,
      `--virtual-time-budget=${waitMs}`,
      `--screenshot=${outPng}`,
      url,
    ], { timeout: 35000 });
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function renderHtmlCard(htmlBody, outPng) {
  const tmpHtml = path.join(REPO_ROOT, 'demo', 'frames', '_slide.html');
  fs.writeFileSync(tmpHtml, htmlBody, 'utf8');
  const fileUrl = 'file:///' + tmpHtml.replace(/\\/g, '/');
  await screenshotUrl(fileUrl, outPng, 1920, 1080, 1200);
}

function frameWrapper({ step, title, caption, imagePath, customBodyHTML }) {
  const imgTag = imagePath
    ? `<img src="file:///${imagePath.replace(/\\/g, '/')}" alt="${escapeHTML(title)}" />`
    : customBodyHTML;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 1920px; height: 1080px; overflow: hidden;
    background: #F5F6F3; color: #111716;
    font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
  }
  .stage {
    width: 1920px; height: 956px; display: flex; align-items: center; justify-content: center;
    background: #EAECE8; overflow: hidden;
  }
  .stage img {
    width: 1920px; height: 956px; object-fit: cover; object-position: top center; display: block;
  }
  .caption-bar {
    height: 124px; width: 1920px; background: #111716; color: #F5F6F3;
    border-top: 3px solid #0F6A4A;
    padding: 0 56px; display: flex; align-items: center; gap: 28px;
  }
  .step-pill {
    background: #0F6A4A; color: #FFFFFF; font-weight: 700; font-size: 20px;
    padding: 8px 18px; border-radius: 6px; white-space: nowrap;
    font-family: 'Consolas', monospace;
  }
  .cap-text { display: flex; flex-direction: column; gap: 4px; }
  .cap-title { font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
  .cap-sub { font-size: 21px; color: #C6D0CB; }
</style>
</head>
<body>
  <div class="stage">${imgTag}</div>
  <div class="caption-bar">
    <span class="step-pill">${escapeHTML(step)}</span>
    <div class="cap-text">
      <div class="cap-title">${escapeHTML(title)}</div>
      <div class="cap-sub">${escapeHTML(caption)}</div>
    </div>
  </div>
</body>
</html>`;
}

function titleSlideHTML(networkLabel, realmPath) {
  return frameWrapper({
    step: '01 / OVERVIEW',
    title: 'Mandate: Spending Caps and Approval Queues on Gno.land',
    caption: 'Treasury ugnot stays in the vault realm while agent keys only carry gas.',
    customBodyHTML: `
      <div style="width:1920px;height:956px;background:#F5F6F3;padding:86px 110px;display:flex;flex-direction:column;justify-content:space-between;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div style="display:flex;align-items:center;gap:16px;">
            <div style="width:44px;height:44px;border-radius:8px;background:#0F6A4A;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:24px;">M</div>
            <span style="font-size:32px;font-weight:700;letter-spacing:-0.03em;">Mandate</span>
          </div>
          <span style="font-family:Consolas,monospace;font-size:20px;background:#E7F5EF;color:#0B5B3F;padding:8px 16px;border-radius:6px;font-weight:600;">${escapeHTML(networkLabel)} | ${escapeHTML(realmPath)}</span>
        </div>
        <div>
          <h1 style="font-size:62px;line-height:1.08;letter-spacing:-0.03em;margin:0 0 24px 0;max-width:1420px;">
            Keep treasury funds in custody while AI agents pay within bounds.
          </h1>
          <p style="font-size:27px;color:#4A5652;max-width:1300px;margin:0;line-height:1.45;">
            Owners deposit ugnot into a Mandate vault and bind agent addresses to per-tx auto-approve caps, hard caps, block-height sliding windows, recipient/action allowlists, and a 1-tx freeze switch.
          </p>
        </div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:22px;">
          ${[
            ['p/.../policy', 'Pure Policy Engine', 'Returns ALLOW_INSTANT, ESCALATE_PENDING, or DENY with sliding window tracking'],
            ['r/.../mandate', 'Vault & Audit Realm', 'chain/banker custody, approval queue, 1-tx freeze, AVL audit log'],
            ['r/.../mandate_demo', 'Cross-Realm Consumer', 'Bounty registry enforcing payouts via mandate.AuthorizeAction'],
            ['web/ + cli/', 'Console & Agent CLI', 'Zero-gas vm/qeval simulator, Adena + gnokey tx builder'],
          ].map(([tag, h, d]) => `
            <div style="background:#fff;border:1px solid #DCE1DC;border-radius:10px;padding:24px;">
              <div style="font-family:Consolas,monospace;font-size:17px;color:#0F6A4A;font-weight:700;margin-bottom:8px;">${escapeHTML(tag)}</div>
              <div style="font-size:23px;font-weight:700;margin-bottom:8px;">${escapeHTML(h)}</div>
              <div style="font-size:18px;color:#4A5652;line-height:1.4;">${escapeHTML(d)}</div>
            </div>
          `).join('')}
        </div>
      </div>
    `,
  });
}

function cliSimSlideHTML(networkLabel, vaultId, results) {
  const blocks = results.map((r) => {
    const color =
      r.parsed?.outcome === 'ALLOW_INSTANT' ? '#5BE4A8'
      : r.parsed?.outcome === 'ESCALATE_PENDING' ? '#F5C451'
      : '#F27D72';
    const cmd = `$ node cli/mandate-cli.mjs simulate --vault ${vaultId} --amount ${r.amount} --action ops_spend`;
    const body = JSON.stringify(r.parsed, null, 2);
    return `
      <div style="background:#141B19;border:1px solid #26332F;border-radius:10px;padding:20px 24px;display:flex;flex-direction:column;gap:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
          <span style="font-family:Consolas,monospace;font-size:17px;color:#B8D4C7;">${escapeHTML(cmd)}</span>
          <span style="font-family:Consolas,monospace;font-size:16px;font-weight:700;color:${color};white-space:nowrap;">exit ${r.exitCode} | ${escapeHTML(r.parsed?.outcome || 'ERROR')}</span>
        </div>
        <pre style="margin:0;color:#E6F2EC;font-family:Consolas,monospace;font-size:16px;line-height:1.38;white-space:pre-wrap;">${escapeHTML(body)}</pre>
      </div>
    `;
  }).join('');

  return frameWrapper({
    step: '02 / LIVE CLI CHECK',
    title: 'Zero-Gas SimulateSpend Dry Runs via ABCI vm/qeval',
    caption: 'Agents query vault policy before signing: instant allow (exit 0), queue escalation (exit 3), or hard deny (exit 2).',
    customBodyHTML: `
      <div style="width:1920px;height:956px;background:#F5F6F3;padding:44px 86px;display:flex;flex-direction:column;gap:18px;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h2 style="margin:0;font-size:34px;letter-spacing:-0.02em;">Live ${escapeHTML(networkLabel)} RPC Policy Simulation</h2>
          <span style="font-family:Consolas,monospace;font-size:19px;background:#E7F5EF;color:#0B5B3F;padding:8px 16px;border-radius:6px;font-weight:700;">vault=${escapeHTML(vaultId)} | 0 gas</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:18px;flex:1;align-items:stretch;">
          ${blocks}
        </div>
      </div>
    `,
  });
}

function closingSlideHTML(gnowebUrl, webUrl, repoUrl) {
  return frameWrapper({
    step: '08 / VERIFIED ARTIFACTS',
    title: 'Mandate Deployed on onyx-1 with 24/24 Automated Tests Passing',
    caption: '14 policy unit tests, 6 mandate realm tests, 1 cross-realm test, 3 CLI tests, and 12 live onyx-1 transactions.',
    customBodyHTML: `
      <div style="width:1920px;height:956px;background:#F5F6F3;padding:84px 110px;display:flex;flex-direction:column;justify-content:space-between;">
        <div>
          <span style="font-family:Consolas,monospace;font-size:20px;background:#E7F5EF;color:#0B5B3F;padding:8px 16px;border-radius:6px;font-weight:700;">GNO.LAND ONYX-1 | NYM-TERRAKIN009</span>
          <h2 style="font-size:54px;margin:24px 0 16px;letter-spacing:-0.03em;">Verify Every Agent Spend Before Funds Move</h2>
          <p style="font-size:24px;color:#4A5652;max-width:1180px;margin:0;line-height:1.45;">
            MIT-licensed policy package, custody and escalation realm, 3-line cross-realm integration hook, CLI, and static web inspector.
          </p>
        </div>
        <div style="display:grid;grid-template-columns:1fr;gap:18px;">
          ${[
            ['GitHub Repository', repoUrl],
            ['Live gnoweb Core Realm', gnowebUrl],
            ['Companion Web Console', webUrl],
          ].map(([k, v]) => `
            <div style="background:#fff;border:1px solid #DCE1DC;border-radius:10px;padding:24px 30px;display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:24px;font-weight:700;">${escapeHTML(k)}</span>
              <span style="font-family:Consolas,monospace;font-size:23px;color:#0F6A4A;font-weight:600;">${escapeHTML(v)}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `,
  });
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const mode = flags.mode || 'local';
  const rpcUrl = (flags.rpc || (mode === 'onyx' ? 'https://rpc.onyx.testnets.gno.land:443' : 'http://127.0.0.1:26657')).replace(/\/$/, '');
  const gnowebBase = (flags.gnoweb || (mode === 'onyx' ? 'https://onyx.testnets.gno.land' : 'http://127.0.0.1:8888')).replace(/\/$/, '');
  const realm = flags.realm || 'gno.land/r/nym-terrakin009/mandate';
  const demoRealm = flags.demoRealm || 'gno.land/r/nym-terrakin009/mandate_demo';
  const vaultId = flags.vault || 'v1';
  const realmRel = realm.replace(/^gno\.land\//, '');
  const demoRel = demoRealm.replace(/^gno\.land\//, '');
  const outMp4 = flags.out || path.join(REPO_ROOT, 'demo', mode === 'onyx' ? 'mandate_demo.mp4' : 'mandate_demo_local.mp4');

  const framesDir = path.join(REPO_ROOT, 'demo', 'frames');
  fs.mkdirSync(path.dirname(outMp4), { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });

  let staticSrv = null;
  let webUrl = flags.web || '';
  if (!webUrl) {
    staticSrv = await startStaticServer(path.join(REPO_ROOT, 'web'));
    webUrl = staticSrv.url;
  }

  try {
    const scenes = [];

    // Scene 1: Title
    const s1 = path.join(framesDir, 'slide_01.png');
    await renderHtmlCard(titleSlideHTML(mode === 'onyx' ? 'onyx-1' : 'local gnodev', realm), s1);
    scenes.push({ png: s1, duration: 8 });

    // Scene 2: Live CLI SimulateSpend results
    const simResults = [
      runCliSimulate(rpcUrl, realm, vaultId, DEFAULT_AGENT, DEFAULT_OWNER, 250000, 'ops_spend'),
      runCliSimulate(rpcUrl, realm, vaultId, DEFAULT_AGENT, DEFAULT_OWNER, 1200000, 'ops_spend'),
      runCliSimulate(rpcUrl, realm, vaultId, DEFAULT_AGENT, DEFAULT_OWNER, 3000000, 'ops_spend'),
    ];
    const s2 = path.join(framesDir, 'slide_02.png');
    await renderHtmlCard(cliSimSlideHTML(mode === 'onyx' ? 'onyx-1' : 'local gnodev', vaultId, simResults), s2);
    scenes.push({ png: s2, duration: 12 });

    // Scene 3: gnoweb Vault Detail
    const raw3 = path.join(framesDir, 'raw_03.png');
    const s3 = path.join(framesDir, 'slide_03.png');
    await screenshotUrl(`${gnowebBase}/${realmRel}:vault/${vaultId}`, raw3, 1920, 956, 3500);
    await renderHtmlCard(frameWrapper({
      step: '03 / VAULT VIEW',
      title: 'Native gnoweb Vault Page: Caps, Rolling Budget, and Freeze Control',
      caption: 'Shows custody ugnot balance, block-window utilization bar, active mandates, and 1-tx EmergencyFreeze txlinks.',
      imagePath: raw3,
    }), s3);
    scenes.push({ png: s3, duration: 13 });

    // Scene 4: gnoweb Audit Ledger
    const raw4 = path.join(framesDir, 'raw_04.png');
    const s4 = path.join(framesDir, 'slide_04.png');
    await screenshotUrl(`${gnowebBase}/${realmRel}:audit/${vaultId}`, raw4, 1920, 956, 3500);
    await renderHtmlCard(frameWrapper({
      step: '04 / AUDIT LEDGER',
      title: 'On-Chain AVL Audit Log Recording Allowed, Blocked, and Frozen Events',
      caption: 'Every ExecuteSpend and AuthorizeAction writes an AuditReceipt, including denied spends with 0 coins moved.',
      imagePath: raw4,
    }), s4);
    scenes.push({ png: s4, duration: 13 });

    // Scene 5: gnoweb Escalation Queue
    const raw5 = path.join(framesDir, 'raw_05.png');
    const s5 = path.join(framesDir, 'slide_05.png');
    await screenshotUrl(`${gnowebBase}/${realmRel}:queue/${vaultId}`, raw5, 1920, 956, 3500);
    await renderHtmlCard(frameWrapper({
      step: '05 / ESCALATION QUEUE',
      title: 'Human Approval Queue with Direct Approve and Reject txlinks',
      caption: 'Transfers above AutoApproveMax or to unlisted addresses wait in the queue for an owner signature.',
      imagePath: raw5,
    }), s5);
    scenes.push({ png: s5, duration: 13 });

    // Scene 6: gnoweb Cross-Realm Demo
    const raw6 = path.join(framesDir, 'raw_06.png');
    const s6 = path.join(framesDir, 'slide_06.png');
    await screenshotUrl(`${gnowebBase}/${demoRel}`, raw6, 1920, 956, 3500);
    await renderHtmlCard(frameWrapper({
      step: '06 / CROSS-REALM',
      title: 'Cross-Realm Bounty Registry Using mandate.AuthorizeAction',
      caption: 'External realms enforce vault spend rules in 3 lines of Go before releasing bounty payouts.',
      imagePath: raw6,
    }), s6);
    scenes.push({ png: s6, duration: 12 });

    // Scene 7: Companion Web Console
    const raw7 = path.join(framesDir, 'raw_07.png');
    const s7 = path.join(framesDir, 'slide_07.png');
    const consoleUrl = mode === 'local' ? `${webUrl}/?net=local&vault=${vaultId}` : `${webUrl}/?vault=${vaultId}`;
    await screenshotUrl(consoleUrl, raw7, 1920, 956, 4500);
    await renderHtmlCard(frameWrapper({
      step: '07 / WEB CONSOLE',
      title: 'Static Web Console Querying Live onyx-1 ABCI State',
      caption: 'Inspects vaults, runs zero-gas SimulateSpend dry runs, and builds gnokey or Adena DoContract transactions.',
      imagePath: raw7,
    }), s7);
    scenes.push({ png: s7, duration: 13 });

    // Scene 8: Closing Links
    const s8 = path.join(framesDir, 'slide_08.png');
    await renderHtmlCard(closingSlideHTML(
      `${gnowebBase}/${realmRel}`,
      flags.publicWeb || 'https://terrakin99.github.io/mandate',
      'https://github.com/Terrakin99/mandate'
    ), s8);
    scenes.push({ png: s8, duration: 9 });

    // Stitch with ffmpeg xfade transitions (0.5s fade)
    const ffmpeg = findFfmpeg();
    const inputs = [];
    for (const sc of scenes) {
      inputs.push('-loop', '1', '-t', String(sc.duration), '-i', sc.png);
    }

    const fade = 0.5;
    let offset = 0;
    const filters = [];
    for (let i = 0; i < scenes.length; i++) {
      filters.push(`[${i}:v]fps=30,format=yuv420p,setsar=1[v${i}]`);
    }
    let prev = 'v0';
    for (let i = 1; i < scenes.length; i++) {
      offset += scenes[i - 1].duration - fade;
      const outLabel = i === scenes.length - 1 ? 'vout' : `vx${i}`;
      filters.push(`[${prev}][v${i}]xfade=transition=fade:duration=${fade}:offset=${offset.toFixed(2)}[${outLabel}]`);
      prev = outLabel;
    }

    const ffArgs = [
      '-y',
      ...inputs,
      '-filter_complex', filters.join(';'),
      '-map', '[vout]',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outMp4,
    ];
    execFileSync(ffmpeg, ffArgs, { stdio: 'inherit', timeout: 120000 });
    const sizeMB = (fs.statSync(outMp4).size / (1024 * 1024)).toFixed(2);
    console.log(`Generated ${outMp4} (${sizeMB} MB, ~${offset + scenes[scenes.length - 1].duration}s)`);
  } finally {
    if (staticSrv) staticSrv.server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
