'use strict';
const crypto = require('node:crypto');
const store = require('./store');

const TTL = 864e5;
const save = store.writer('sessions.json', 300);

const sessions = new Map();
for (const [t, s] of Object.entries(store.read('sessions.json', {}))) {
  if (s && s.userId && Number(s.exp) > Date.now()) {
    sessions.set(t, { userId: String(s.userId), exp: Number(s.exp) });
  }
}

const dump = () => save(Object.fromEntries(sessions));

function hash(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verify(password, user) {
  const a = Buffer.from(hash(password, user.salt), 'hex');
  const b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createSession(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { userId, exp: Date.now() + TTL });
  dump();
  return token;
}

function getSession(token) {
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (s.exp < Date.now()) { sessions.delete(token); dump(); return null; }
  return s;
}

function destroy(token) {
  if (sessions.delete(token)) dump();
}

module.exports = { hash, verify, createSession, getSession, destroy };
