'use strict';
const crypto = require('node:crypto');

const sessions = new Map();
const TTL = 864e5;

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
  return token;
}

function getSession(token) {
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (s.exp < Date.now()) { sessions.delete(token); return null; }
  return s;
}

function destroy(token) {
  sessions.delete(token);
}

module.exports = { hash, verify, createSession, getSession, destroy };