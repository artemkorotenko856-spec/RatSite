'use strict';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const head = (title) => `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css"></head>`;

function authPage(mode, error) {
  const reg = mode === 'register';
  return head(reg ? 'регистрация' : 'вход') + `<body><div class="auth">
<form class="card" method="post" action="/api/${reg ? 'register' : 'login'}">
  <div class="auth-logo">webrat</div>
  <div class="auth-sub">${reg ? 'создание аккаунта' : 'вход в панель'}</div>
  ${error ? `<div class="err">${esc(error)}</div>` : ''}
  <label class="fld"><span>логин</span><input name="login" required minlength="3" maxlength="32" autocomplete="username"></label>
  <label class="fld"><span>пароль</span><input name="password" type="password" required minlength="4" autocomplete="${reg ? 'new-password' : 'current-password'}"></label>
  <button class="btn pri wide">${reg ? 'зарегистрироваться' : 'войти'}</button>
  <div class="alt">${reg ? 'есть аккаунт — <a href="/login">войти</a>' : 'нет аккаунта — <a href="/register">создать</a>'}</div>
</form></div></body></html>`;
}

function sidebar(user, active) {
  const item = (key, label, href, count) =>
    `<a class="nav-item${active === key ? ' active' : ''}" href="${href}">${label}${count !== undefined ? `<i>${count}</i>` : ''}</a>`;
  return `<aside><div class="logo">webrat<span>panel v0.2</span></div><nav>
${item('clients', 'клиенты', '/app', 0)}
${item('builder', 'builder', '/app/builder')}
${item('settings', 'настройки', '/app/settings')}
<form method="post" action="/api/logout"><button class="nav-item" type="submit">выход</button></form>
</nav><div class="side-foot">${esc(user.login)}<br>премиум: ${user.premium ? 'активен' : 'нет'}</div></aside>`;
}

function emptyState() {
  return `<div class="empty"><div class="empty-i">0</div><h3>клиентов нет</h3>
<p>Собери билд в разделе builder и запусти на машине — она появится здесь.</p>
<a class="btn" href="/app/client/demo">открыть демо-клиент</a></div>`;
}

function appPage(user) {
  return head('клиенты') + `<body><div class="app">${sidebar(user, 'clients')}<main>
<header class="top"><input class="search" placeholder="поиск по host / ip / тегу">
<span class="pill"><i class="dot on"></i>0 online</span></header>
<div class="content">
<div class="bar"><h2>userlist / 0</h2><button class="btn">обновить</button><button class="btn dg">убить</button></div>
${emptyState()}</div></main></div>${user.premium ? '' : paywall()}</body></html>`;
}

function builderPage(user) {
  return head('builder') + `<body><div class="app">${sidebar(user, 'builder')}<main>
<header class="top"><span class="pill">0 online</span></header>
<div class="content">
<div class="bar"><h2>builder</h2><button class="btn pri">собрать</button></div>
<div class="builder">
  <div class="card">
    <h3>параметры сборки</h3>
    <label class="fld"><span>имя сборки</span><input type="text" value="build_001"></label>
    <label class="fld"><span>тег / группа</span><input type="text" value="default"></label>
    <label class="fld"><span>c2 адрес</span><input type="text" value="https://webrat-panel.onrender.com"></label>
    <h3 style="margin-top:14px">функции</h3>
    <div class="opts">
      <label class="opt"><input class="chk" type="checkbox" checked>автозапуск</label>
      <label class="opt"><input class="chk" type="checkbox" checked>persistence</label>
      <label class="opt"><input class="chk" type="checkbox" checked>скриншоты</label>
      <label class="opt"><input class="chk" type="checkbox">вебкамера</label>
      <label class="opt"><input class="chk" type="checkbox">кейлоггер</label>
      <label class="opt"><input class="chk" type="checkbox">прокси</label>
    </div>
  </div>
  <div class="card">
    <h3>результат</h3>
    <div class="out">статус: <b>ожидание</b><br>файл: —<br>размер: —<br>подпись: нет</div>
    <button class="btn pri wide" style="margin-top:10px">скачать</button>
  </div>
</div></div></main></div>${user.premium ? '' : paywall()}</body></html>`;
}

function settingsPage(user, error, ok) {
  return head('настройки') + `<body><div class="app">${sidebar(user, 'settings')}<main>
<header class="top"><span class="pill">аккаунт</span></header>
<div class="content">
<div class="bar"><h2>подписка</h2></div>
<div class="card" style="max-width:420px">
  <h3>премиум</h3>
  <div class="out">статус: <b>${user.premium ? 'активен' : 'не активирован'}</b></div>
  ${error ? `<div class="err" style="margin-top:10px">${esc(error)}</div>` : ''}
  ${ok ? `<div class="ok" style="margin-top:10px">${esc(ok)}</div>` : ''}
  <form method="post" action="/api/activate" style="margin-top:12px">
    <label class="fld"><span>ключ активации</span><input name="key" placeholder="xxxx" autocomplete="off"></label>
    <button class="btn pri wide">активировать</button>
  </form>
</div></div></main></div>${user.premium ? '' : paywall()}</body></html>`;
}

function paywall() {
  return `<div class="gate"><form class="card" method="post" action="/api/activate">
<div class="auth-logo">премиум</div>
<div class="auth-sub">панель работает по ключу</div>
<p class="gate-text">Магазин ещё не подключён. Введи ключ активации — доступ откроется сразу.</p>
<label class="fld"><span>ключ активации</span><input name="key" placeholder="xxxx" autocomplete="off" autofocus></label>
<button class="btn pri wide">активировать</button>
<button class="btn wide" type="button" disabled style="margin-top:6px">купить — скоро</button>
<div class="alt">тестовый ключ: <b>123</b></div>
</form></div>`;
}

function clientPage(user, c, tab) {
  const rd = `<div class="rd-bar">
  <span class="pill"><i class="dot ${c.status === 'on' ? 'on' : ''}"></i>${c.status === 'on' ? 'online' : 'offline'}</span>
  <button class="btn">качество</button><button class="btn">fps</button><button class="btn">снимок</button><button class="btn">полный экран</button></div>
<div class="rd"><div class="rd-ph">поток не подключён<br><span>клиент офлайн · ${esc(c.ip)}</span></div></div>`;

  const fm = `<div class="crumb">C:\ &nbsp;/&nbsp; Users &nbsp;/&nbsp; user &nbsp;/&nbsp; Desktop</div>
<table><thead><tr><th>имя</th><th>размер</th><th>изменён</th><th></th></tr></thead><tbody>
<tr><td>отчёт.docx</td><td>88.4 kb</td><td>сегодня 03:41</td><td><button class="mini">скачать</button></td></tr>
<tr><td>заметки.txt</td><td>1.2 kb</td><td>вчера 19:02</td><td><button class="mini">скачать</button></td></tr>
</tbody></table>`;

  return head(c.host) + `<body><div class="app">${sidebar(user, 'clients')}<main>
<header class="top"><a class="btn" href="/app">назад</a>
<span class="pill">${esc(c.host)}</span><span class="pill">${esc(c.os)}</span><span class="pill">${esc(c.geo)}</span></header>
<div class="content">
<div class="tabs"><a class="tab${tab === 'rd' ? ' active' : ''}" href="/app/client/${esc(c.id)}">remote desktop</a><a class="tab${tab === 'fm' ? ' active' : ''}" href="/app/client/${esc(c.id)}?tab=fm">file manager</a></div>
${tab === 'fm' ? fm : rd}</div></main></div>${user.premium ? '' : paywall()}</body></html>`;
}

module.exports = { authPage, appPage, builderPage, settingsPage, clientPage };