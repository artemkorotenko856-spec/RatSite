'use strict';
const store = require('./store');

const ID = String(process.env.DA_CLIENT_ID || '').trim();
const SECRET = String(process.env.DA_CLIENT_SECRET || '').trim();
const PAGE = String(process.env.DONATE_ALERTS_URL || 'https://www.donationalerts.com/r/dodo_paca').trim();
const TOKEN_URL = 'https://www.donationalerts.com/oauth/token';
const API = 'https://www.donationalerts.com/api/v1';
const CURRENCY = 'RUB';
const AB = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const PREFIX = 'WR';
const LEN = 10;

let tok = '';
let tokExp = 0;
let lock = null;

const used = new Set(store.read('da-used.json', []).map(String));
const saveUsed = store.writer('da-used.json', 200);

const enabled = () => !!(ID && SECRET);
const page = () => PAGE;
const min = () => Math.max(1, Number(process.env.PAY_DA_MIN) || 50);
const max = () => Math.max(min(), Number(process.env.PAY_DA_MAX) || 100000);

// таймаут запроса: AbortSignal.timeout есть только с node 17.3+
function timeout(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const c = new AbortController();
  setTimeout(() => { try { c.abort(); } catch {} }, ms).unref?.();
  return c.signal;
}

function rnd(n) {
  let c = '';
  for (let i = 0; i < n; i++) c += AB[Math.floor(Math.random() * AB.length)];
  return c;
}

// 12 символов, ~33^10 вариантов — коллизии практически исключены
function mkCode(taken) {
  for (let i = 0; i < 500; i++) {
    const c = PREFIX + rnd(LEN);
    if (!taken || !taken.has(c)) return c;
  }
  return PREFIX + rnd(LEN + 4);
}

function norm(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// ссылка на страницу доната: сумма и код в поле сообщения
function link(amount, code) {
  const base = page();
  const q = [];
  const sum = Number(amount);
  if (Number.isFinite(sum) && sum > 0) q.push('amount=' + encodeURIComponent(sum.toFixed(2)));
  if (code) q.push('message=' + encodeURIComponent(String(code)));
  if (!q.length) return base;
  return base + (base.includes('?') ? '&' : '?') + q.join('&');
}

async function token() {
  if (tok && Date.now() < tokExp - 60000) return tok;
  if (lock) return lock;
  lock = (async () => {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: ID,
      client_secret: SECRET,
      scope: 'oauth-user-show oauth-donation-index'
    });
    const r = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
      signal: timeout(15000)
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || !j.access_token) {
      throw new Error('donationalerts: ' + ((j && (j.message || j.error_description)) || ('token ' + r.status)));
    }
    tok = String(j.access_token);
    tokExp = Date.now() + (Number(j.expires_in) || 3600) * 1000;
    return tok;
  })().finally(() => { lock = null; });
  return lock;
}

async function list() {
  const at = await token();
  const r = await fetch(`${API}/alerts/donations`, {
    headers: { authorization: 'Bearer ' + at, accept: 'application/json' },
    signal: timeout(15000)
  });
  const j = await r.json().catch(() => null);
  if (r.status === 401) { tok = ''; tokExp = 0; throw new Error('donationalerts: токен отклонён'); }
  if (!r.ok || !j) throw new Error('donationalerts: список донатов не получен');
  const data = j.data || j.donations || j;
  return Array.isArray(data) ? data : [];
}

function at(ms) {
  const d = new Date(Number(ms) || 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function stamp(d) {
  const raw = String(d.created_at || d.createdAt || '');
  if (!raw) return 0;
  const iso = raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z';
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

// возвращает { hit, exact }: exact=false — код сошёлся, а сумма нет
function match(items, order) {
  const from = Number(order.at) - 120e3;
  const pool = (items || [])
    .filter((d) => d && d.id != null && !used.has(String(d.id)))
    .filter((d) => String(d.currency || CURRENCY).toUpperCase() === CURRENCY)
    .filter((d) => stamp(d) >= from);

  const code = norm(order.code);
  const want = Number(order.amount) || 0;
  const near = (d) => Math.abs((Number(d.amount) || 0) - want) < 0.02;

  // 1) код из сообщения — но сумма должна сойтись
  if (code) {
    const byCode = pool.filter(
      (d) => norm(d.message).includes(code) || norm(d.message_type).includes(code)
    );
    const exact = byCode.find(near);
    if (exact) return { hit: exact, exact: true };
    if (byCode.length) return { hit: byCode[0], exact: false };
  }

  // 2) резерв: сумма с уникальными копейками
  if (!want) return null;
  const hit = pool.find(near);
  return hit ? { hit, exact: true } : null;
}

function use(id) {
  if (id == null) return;
  used.add(String(id));
  const arr = [...used];
  saveUsed(arr.slice(-400));
  if (arr.length > 400) { used.clear(); for (const x of arr.slice(-400)) used.add(x); }
}

async function find(order) {
  const m = match(await list(), order);
  if (!m) return null;
  use(m.hit.id);
  return m.hit;
}

module.exports = { enabled, page, min, max, list, match, use, find, at, mkCode, norm, link };
