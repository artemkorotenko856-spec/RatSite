'use strict';
const crypto = require('node:crypto');
const store = require('./store');
const auth = require('./auth');

// ======================================================================
//  ПОСТОЯННЫЕ АККАУНТЫ
//  Живут в коде: пересоздаются при каждом старте, переживают любой деплой
//  и рестарт, удалить через панель нельзя.
//  ЭТАЛОН — эта таблица. Смена пароля/роли в UI действует до ближайшего
//  рестарта, после чего вернётся то, что написано здесь.
//  Формат: { name: 'логин', pass: 'пароль', premium: true|false, admin: true|false }
// ======================================================================
const ACCOUNTS = [
  { name: 'dodo_paca', pass: 'dodo5103467', premium: true, admin: true },
  { name: 'ITTM20230', pass: 'ITTM20230', premium: true, admin: false },
  { name: 'improve', pass: 'KrutoiPacik777', premium: true, admin: false },
  { name: 'sn3yt', pass: 'pidorik123', premium: true, admin: false },
];

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';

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
  return users.map(({ id, login, role, premium, locked, createdAt }) =>
    ({ id, login, role, premium, locked: !!locked, createdAt }));
}

function admins() {
  return users.filter((u) => u.role === 'admin');
}

function create(login, hash, saltValue, extra = {}) {
  const user = {
    id: crypto.randomBytes(8).toString('hex'),
    login, hash, salt: saltValue,
    premium: false, role: 'user',
    accent: '#8a8a8a', snow: true,
    createdAt: Date.now(),
    ...extra
  };
  users.push(user);
  persist();
  return user;
}

function activate(user) { user.premium = true; persist(); }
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
  if (user.role === 'admin') user.premium = true;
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
  const list = ACCOUNTS.filter((a) => a && a.name && String(a.pass || '').length >= 4);

  if (!list.length) {
    if (!findByLogin(ADMIN_LOGIN)) {
      const s = salt();
      create(ADMIN_LOGIN, auth.hash(ADMIN_PASSWORD, s), s, { premium: true, role: 'admin', locked: true });
      console.log(`+ постоянный админ из env: ${ADMIN_LOGIN}`);
    }
    return;
  }

  for (const entry of list) {
    const login = String(entry.name).trim();
    const pass = String(entry.pass);
    const role = entry.admin ? 'admin' : 'user';
    const premium = !!entry.premium || role === 'admin';
    const existing = findByLogin(login);

    if (!existing) {
      const s = salt();
      create(login, auth.hash(pass, s), s, { role, premium, locked: true });
      console.log(`+ постоянный аккаунт: ${login}`);
      continue;
    }

    let dirty = false;
    if (existing.locked !== true) { existing.locked = true; dirty = true; }
    if (existing.login !== login) { existing.login = login; dirty = true; }
    if (existing.role !== role) { existing.role = role; dirty = true; }
    if (existing.premium !== premium) { existing.premium = premium; dirty = true; }
    if (!matches(existing, pass)) {
      const s = salt();
      existing.salt = s;
      existing.hash = auth.hash(pass, s);
      dirty = true;
    }
    if (dirty) persist();
  }
}

function flush() { save.flush(); saveAliases.flush(); }

ensureAccounts();

module.exports = {
  findByLogin, findById, all, admins, create, activate, setAccent, setSnow,
  setPassword, setRole, remove, resolveOwner, aliasOwner, flush
};
