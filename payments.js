'use strict';
const crypto = require('node:crypto');
const store = require('./store');
const db = require('./db');

const TOKEN = String(process.env.CB_TOKEN || '').trim();
const API = 'https://pay.crypt.bot/api';
const FIAT = String(process.env.PAY_FIAT || 'RUB').trim().toUpperCase();
const ASSET = String(process.env.PAY_ASSET || '').trim().toUpperCase();
const DAY = 864e5;
const KEEP = 500;
const TTL = 3600e3;

const PLANS = {
  start: { key: 'start', title: 'start', price: Math.max(1, Number(process.env.PAY_PRICE_START) || 149), days: 30 },
  pro:   { key: 'pro',   title: 'pro',   price: Math.max(1, Number(process.env.PAY_PRICE_PRO) || 299),   days: 30 }
};

let orders = store.read('orders.json', []).filter((o) => o && o.id);
const saveOrders = store.writer('orders.json', 300);

const enabled = () => !!TOKEN;
const plans = () => Object.values(PLANS).map(({ key, title, price, days }) => ({ key, title, price, days }));
const get = (id) => orders.find((o) => o.id === id) || null;
const mine = (user, id) => {
  const o = get(String(id || ''));
  return o && user && o.user === user.id ? o : null;
};
const openOf = (user) => orders.find((o) => o.user === user.id && o.status === 'new') || null;

async function api(method, body) {
  const r = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'Crypto-Pay-API-Token': TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(20000)
  });
  const j = await r.json().catch(() => null);
  if (!j || !j.ok) throw new Error((j && j.error && (j.error.description || j.error.name)) || `api ${r.status}`);
  return j.result;
}

function markPaid(o) {
  if (!o || o.status === 'paid') return false;
  const user = db.findById(o.user);
  if (!user) { o.status = 'orphan'; saveOrders(orders); return false; }
  const base = Math.max(Date.now(), Number(user.premiumUntil) || 0);
  db.setPremiumUntil(user, base + (o.days || 30) * DAY);
  db.setPlan(user, o.plan);
  o.status = 'paid';
  o.paidAt = Date.now();
  saveOrders(orders);
  return true;
}

async function create(user, key) {
  if (!enabled()) throw new Error('оплата не настроена');
  const plan = PLANS[String(key)] || PLANS.start;
  const id = 'wr' + crypto.randomBytes(8).toString('hex');

  const body = {
    description: `webrat · подписка ${plan.title} на ${plan.days} дней`,
    payload: id,
    expires_in: Math.round(TTL / 1000),
    allow_comments: false,
    allow_anonymous: false
  };
  if (ASSET) { body.asset = ASSET; body.amount = String(plan.price); }
  else { body.currency_type = 'fiat'; body.fiat = FIAT; body.amount = String(plan.price); }

  const inv = await api('createInvoice', body);
  const url = inv.bot_invoice_url || inv.mini_app_invoice_url || inv.web_app_invoice_url;
  if (!url) throw new Error('бот не дал ссылку на оплату');

  const o = {
    id, user: user.id, login: user.login, plan: plan.key, days: plan.days,
    amount: plan.price, status: 'new', at: Date.now(), expires: Date.now() + TTL,
    invoice: String(inv.invoice_id), url,
    app: String(inv.mini_app_invoice_url || inv.web_app_invoice_url || '')
  };
  orders.unshift(o);
  if (orders.length > KEEP) orders.length = KEEP;
  saveOrders(orders);
  return o;
}

async function poll(only) {
  if (!enabled()) return false;
  const from = Date.now() - 3 * 3600e3;
  const list = (only ? [only] : orders)
    .filter((o) => o && o.status === 'new' && o.invoice && o.at > from)
    .slice(0, 20);
  if (!list.length) return false;

  let got = null;
  try {
    const r = await fetch(`${API}/getInvoices?invoice_ids=${list.map((o) => o.invoice).join(',')}`, {
      headers: { 'Crypto-Pay-API-Token': TOKEN },
      signal: AbortSignal.timeout(15000)
    });
    const j = await r.json().catch(() => null);
    if (!j || !j.ok) return false;
    got = j.result.items || [];
  } catch { return false; }

  let any = false;
  for (const inv of got) {
    const o = list.find((x) => x.invoice === String(inv.invoice_id));
    if (!o) continue;
    if (inv.status === 'paid') { if (markPaid(o)) any = true; }
    else if (inv.status === 'expired') { o.status = 'expired'; saveOrders(orders); }
  }
  return any;
}

const checkUser = (user) => poll(orders.find((o) => o.user === user.id && o.status === 'new'));

const lastStatus = (user) => {
  const o = orders.find((x) => x.user === user.id);
  return o ? o.status : 'none';
};

module.exports = { enabled, plans, create, get, mine, openOf, poll, checkUser, lastStatus };
