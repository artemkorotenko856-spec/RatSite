'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('./db');
const auth = require('./auth');
const pages = require('./pages');

const PORT = Number(process.env.PORT) || 3000;
const KEY = process.env.ACTIVATION_KEY || '123';
const ROOT = __dirname;
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8'
};

const CLIENTS = [];
const DEMO = { id: 'demo', host: 'DEMO-PC', os: 'win 11 x64', ip: '127.0.0.1', geo: '— —', status: 'off' };

function getCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

const secure = (req) => req.headers['x-forwarded-proto'] === 'https';
const cookieStr = (t, req) => `sid=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400${secure(req) ? '; Secure' : ''}`;

function currentUser(req) {
  const s = auth.getSession(getCookie(req, 'sid'));
  return s ? db.findById(s.userId) : null;
}

function html(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

function redirect(res, to, headers = {}) {
  res.writeHead(303, { Location: to, ...headers });
  res.end();
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(JSON.parse(raw)); }
      catch { resolve(Object.fromEntries(new URLSearchParams(raw))); }
    });
  });
}

function notFound(res) {
  html(res, 404, '<h1 style="font:500 14px monospace;color:#888">404</h1>');
}

function serveStatic(res, p) {
  const full = path.join(ROOT, path.normalize(p).replace(/^(\.\.[\\/])+/, ''));
  if (!full.startsWith(ROOT)) return notFound(res);
  fs.readFile(full, (err, buf) => {
    if (err) return notFound(res);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const STATIC_EXT = new Set(Object.keys(TYPES));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const user = currentUser(req);

  if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }

  if (req.method === 'GET' && STATIC_EXT.has(path.extname(p))) return serveStatic(res, p);

  if (p === '/' && req.method === 'GET') return redirect(res, user ? '/app' : '/login');

  if (p === '/login' && req.method === 'GET') return html(res, 200, pages.authPage('login'));
  if (p === '/register' && req.method === 'GET') return html(res, 200, pages.authPage('register'));

  if (p === '/api/register' && req.method === 'POST') {
    const { login = '', password = '' } = await readBody(req);
    const name = String(login).trim();
    if (name.length < 3) return html(res, 400, pages.authPage('register', 'логин от 3 символов'));
    if (String(password).length < 4) return html(res, 400, pages.authPage('register', 'пароль от 4 символов'));
    if (db.findByLogin(name)) return html(res, 400, pages.authPage('register', 'логин занят'));
    const salt = crypto.randomBytes(16).toString('hex');
    const created = db.create(name, auth.hash(String(password), salt), salt);
    return redirect(res, '/app', { 'Set-Cookie': cookieStr(auth.createSession(created.id), req) });
  }

  if (p === '/api/login' && req.method === 'POST') {
    const { login = '', password = '' } = await readBody(req);
    const found = db.findByLogin(String(login).trim());
    if (!found || !auth.verify(String(password), found)) {
      return html(res, 401, pages.authPage('login', 'неверный логин или пароль'));
    }
    return redirect(res, '/app', { 'Set-Cookie': cookieStr(auth.createSession(found.id), req) });
  }

  if (p === '/api/logout' && req.method === 'POST') {
    auth.destroy(getCookie(req, 'sid'));
    return redirect(res, '/login', { 'Set-Cookie': 'sid=; HttpOnly; Path=/; Max-Age=0' });
  }

  if (p === '/api/activate' && req.method === 'POST') {
    if (!user) return redirect(res, '/login');
    const { key = '' } = await readBody(req);
    if (String(key).trim() !== KEY) return html(res, 400, pages.settingsPage(user, 'ключ не подошёл', ''));
    db.activate(user);
    return redirect(res, '/app');
  }

  if (p === '/api/clients' && req.method === 'GET') {
    if (!user) { res.writeHead(401); return res.end('{"error":"auth"}'); }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(CLIENTS));
  }

  if (p === '/app' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    return html(res, 200, pages.appPage(user));
  }

  if (p === '/app/builder' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    return html(res, 200, pages.builderPage(user));
  }

  if (p === '/app/settings' && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    return html(res, 200, pages.settingsPage(user, '', ''));
  }

  if (p.startsWith('/app/client/') && req.method === 'GET') {
    if (!user) return redirect(res, '/login');
    const id = p.slice('/app/client/'.length);
    const client = id === 'demo' ? DEMO : CLIENTS.find((c) => c.id === id);
    if (!client) return notFound(res);
    return html(res, 200, pages.clientPage(user, client, url.searchParams.get('tab') === 'fm' ? 'fm' : 'rd'));
  }

  return notFound(res);
});

server.listen(PORT, '0.0.0.0', () => console.log(`webrat panel -> :${PORT}`));
