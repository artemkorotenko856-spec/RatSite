'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const auth = require('./auth');

const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DIR, 'users.json');
const OWNERS = path.join(DIR, 'owners.json');

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';

function loadJson(file, fallback) {
  try {
    const p = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(fallback)) return Array.isArray(p) ? p : fallback;
    return p && typeof p === 'object' && !Array.isArray(p) ? p : fallback;
  } catch { return fallback; }
}

let users = loadJson(FILE, []);
let aliases = loadJson(OWNERS, {});

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(users, null, 2));
}

function saveAliases() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(OWNERS, JSON.stringify(aliases, null, 2));
}

function resolveOwner(id) {
  let cur = String(id || '');
  const seen = new Set();
  while (aliases[cur] && !seen.has(cur)) { seen.add(cur); cur = aliases[cur]; }
  return cur;
}

function aliasOwner(from, to) {
  if (!from || !to || from === to) return;
  aliases[from] = to;
  saveAliases();
}

function findByLogin(login) {
  const l = String(login).toLowerCase();
  return users.find((u) => u.login.toLowerCase() === l) || null;
}

function findById(id) {
  return users.find((u) => u.id === id) || null;
}

function all() {
  return users.map(({ id, login, role, premium, createdAt }) => ({ id, login, role, premium, createdAt }));
}

function admins() {
  return users.filter((u) => u.role === 'admin');
}

function create(login, hash, salt, extra = {}) {
  const user = {
    id: crypto.randomBytes(8).toString('hex'),
    login, hash, salt,
    premium: false, role: 'user',
    accent: '#8a8a8a', snow: true,
    createdAt: Date.now(),
    ...extra
  };
  users.push(user);
  save();
  return user;
}

function activate(user) { user.premium = true; save(); }
function setAccent(user, color) { user.accent = color; save(); }
function setSnow(user, on) { user.snow = !!on; save(); }

function setPassword(user, hash, salt) {
  user.hash = hash;
  user.salt = salt;
  save();
}

function setRole(user, role) {
  user.role = role === 'admin' ? 'admin' : 'user';
  if (user.role === 'admin') user.premium = true;
  save();
}

function remove(id, receiverId) {
  const i = users.findIndex((u) => u.id === id);
  if (i < 0) return null;
  const [gone] = users.splice(i, 1);
  if (receiverId) aliasOwner(gone.id, receiverId);
  save();
  return gone;
}

function seedAdmin() {
  if (users.length) return null;
  const salt = crypto.randomBytes(16).toString('hex');
  const admin = create(ADMIN_LOGIN, auth.hash(ADMIN_PASSWORD, salt), salt, { premium: true, role: 'admin' });
  console.log(`seeded admin account: ${ADMIN_LOGIN}`);
  return admin;
}

seedAdmin();

module.exports = {
  findByLogin, findById, all, admins, create, activate, setAccent, setSnow,
  setPassword, setRole, remove, resolveOwner, aliasOwner
};
