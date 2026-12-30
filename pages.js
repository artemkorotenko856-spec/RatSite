'use strict';
const crypto = require('node:crypto');
const store = require('./store');
const auth = require('./auth');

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
    ({ id, login, role, premium: !!premium, locked: !!locked, createdAt }));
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
function setPremium(user, on) { user.premium = !!on; persist(); }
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

module.exports = {
  findByLogin, findById, all, admins, create, activate, setPremium,
  setAccent, setSnow, setPassword, setRole, remove, resolveOwner, aliasOwner, flush
};
