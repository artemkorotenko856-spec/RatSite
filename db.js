'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const auth = require('./auth');

const DIR = path.join(__dirname, 'data');
const FILE = path.join(DIR, 'users.json');

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';

function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

let users = load();

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(users, null, 2));
}

function findByLogin(login) {
  const l = String(login).toLowerCase();
  return users.find((u) => u.login.toLowerCase() === l) || null;
}

function findById(id) {
  return users.find((u) => u.id === id) || null;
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

function activate(user) {
  user.premium = true;
  save();
}

function setAccent(user, color) {
  user.accent = color;
  save();
}

function setSnow(user, on) {
  user.snow = !!on;
  save();
}

function seedAdmin() {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = auth.hash(ADMIN_PASSWORD, salt);
  const existing = findByLogin(ADMIN_LOGIN);

  if (existing) {
    existing.hash = hash;
    existing.salt = salt;
    existing.premium = true;
    existing.role = 'admin';
    save();
    return existing;
  }

  const admin = create(ADMIN_LOGIN, hash, salt, { premium: true, role: 'admin' });
  console.log(`seeded admin account: ${ADMIN_LOGIN}`);
  return admin;
}

seedAdmin();

module.exports = { findByLogin, findById, create, activate, setAccent, setSnow };
