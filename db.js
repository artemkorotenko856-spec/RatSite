'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'users.json');

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; }
}

let users = load();

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(users, null, 2));
}

function findByLogin(login) {
  const l = login.toLowerCase();
  return users.find((u) => u.login.toLowerCase() === l) || null;
}

function findById(id) {
  return users.find((u) => u.id === id) || null;
}

function create(login, hash, salt) {
  const user = { id: crypto.randomBytes(8).toString('hex'), login, hash, salt, premium: false, createdAt: Date.now() };
  users.push(user);
  save();
  return user;
}

function activate(user) {
  user.premium = true;
  save();
}

module.exports = { findByLogin, findById, create, activate };