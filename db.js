'use strict';
const crypto = require('node:crypto');
const store = require('./store');
const auth = require('./auth');

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
const MONTH = 30 * 864e5;

let users = store.read('users.json', []).filter((u) => u && u.id && u.login);
let aliases = store.read('owners.json', {});

const save = store.writer('users.json', 150);
const saveAliases = store.writer('owners.json', 150);

const persist = () => save(users);
const salt = () => crypto.randomBytes(16).toString('hex');

function resolveOwner(id) {
  let cur = String(id || '');
  const seen = new Set();
  while (aliases[cur] && !seen.has(cur)) { seen.add(cur); cur = aliases[cur]; }
  return cur;
}

function aliasOwner(from, to) {
  if (!from || !to || from === to) return;
  aliases[from] = to;
  saveAliases(aliases);
}

function findByLogin(login) {
  const l = String(login).toLowerCase();
  return users.find((u) => u.login.toLowerCase() === l) || null;
}

function findById(id) {
  return users.find((u) => u.id === id) || null;
}

function all() {
  return users.map(({ id, login, role, premium, premiumUntil, plan, locked, createdAt }) =>
    ({ id, login, role, premium: !!premium, premiumUntil: premiumUntil || 0, plan: plan || '', locked: !!locked, createdAt }));
}

function admins() {
  return users.filter((u) => u.role === 'admin');
}

function create(login, hash, saltValue, extra = {}) {
  const user = {
    id: crypto.randomBytes(8).toString('hex'),
    login, hash, salt: saltValue,
    premium: false, premiumUntil: 0, plan: '',
    role: 'user',
    accent: '#8a8a8a', snow: true,
    createdAt: Date.now(),
    ...extra
  };
  if (user.premium && !user.premiumUntil) user.premiumUntil = Date.now() + MONTH;
  users.push(user);
  persist();
  return user;
}

function setPremiumUntil(user, until) {
  user.premiumUntil = Number(until) || 0;
  user.premium = user.premiumUntil > Date.now();
  if (!user.premium) { user.premiumUntil = 0; user.plan = ''; }
  persist();
}

function setPlan(user, plan) {
  user.plan = String(plan || '').slice(0, 12);
  persist();
}

function activate(user) {
  setPremiumUntil(user, Math.max(Date.now(), user.premiumUntil || 0) + MONTH);
  setPlan(user, 'start');
}

// выдача конкретного тарифа на срок: остаток не сгорает, дни прибавляются
function grantPremium(user, plan, days) {
  const d = Math.min(3650, Math.max(1, Number(days) || 30));
  setPremiumUntil(user, Math.max(Date.now(), user.premiumUntil || 0) + d * 864e5);
  setPlan(user, plan === 'pro' ? 'pro' : 'start');
}

function setPremium(user, on) {
  if (on) {
    setPremiumUntil(user, Math.max(Date.now(), user.premiumUntil || 0) + MONTH);
    setPlan(user, user.plan || 'start');
  } else {
    user.premium = false;
    user.premiumUntil = 0;
    user.plan = '';
    persist();
  }
}

function syncPremium() {
  const now = Date.now();
  let n = 0;
  for (const u of users) {
    if (u.premium && !u.premiumUntil) { u.premiumUntil = now + MONTH; n++; }
    else if (u.premium && u.premiumUntil <= now) {
      u.premium = false;
      u.premiumUntil = 0;
      u.plan = '';
      n++;
    }
  }
  if (n) persist();
}

function setAccent(user, color) { user.accent = color; persist(); }
function setSnow(user, on) { user.snow = !!on; persist(); }

function setPassword(user, hash, saltValue) {
  user.hash = hash;
  user.salt = saltValue;
  persist();
}

function setRole(user, role) {
  if (user.locked) return;
  user.role = role === 'admin' ? 'admin' : 'user';
  if (user.role === 'admin') {
    user.premium = true;
    if (!user.premiumUntil) user.premiumUntil = Date.now() + MONTH;
  }
  persist();
}

function remove(id, receiverId) {
  const i = users.findIndex((u) => u.id === id);
  if (i < 0) return null;
  if (users[i].locked) return null;
  const [gone] = users.splice(i, 1);
  if (receiverId) aliasOwner(gone.id, receiverId);
  persist();
  return gone;
}

function matches(user, pass) {
  try { return auth.verify(pass, user); } catch { return false; }
}

function ensureAccounts() {
  if (users.length) return;
  const s = salt();
  create(ADMIN_LOGIN, auth.hash(ADMIN_PASSWORD, s), s, {
    premium: true,
    role: 'admin',
    locked: true
  });
  console.log(`+ начальный админ из env: ${ADMIN_LOGIN}`);
}

function flush() { save.flush(); saveAliases.flush(); }

ensureAccounts();
syncPremium();

module.exports = {
  findByLogin, findById, all, admins, create, activate, setPremium, setPremiumUntil, setPlan, grantPremium,
  syncPremium, setAccent, setSnow, setPassword, setRole, remove, resolveOwner, aliasOwner, flush
};
