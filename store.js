'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Каталог данных выбирается один раз при старте:
// DATA_DIR -> /var/data (если примонтирован и доступен) -> ./data
function pickDir() {
  const fromEnv = (process.env.DATA_DIR || '').trim();
  const candidates = [];
  if (fromEnv) candidates.push(path.resolve(fromEnv));
  if (process.platform !== 'win32') candidates.push('/var/data');
  candidates.push(path.join(__dirname, 'data'));

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch (e) {
      console.error(`[store] каталог данных недоступен: ${dir} (${e.message})`);
    }
  }
  return path.join(__dirname, 'data');
}

const BASE = pickDir();
const file = (n) => path.join(BASE, n);
const tmpFile = (n) => path.join(BASE, `.${n}.tmp`);
const bakFile = (n) => path.join(BASE, `.${n}.bak`);

// Чтение: сначала основной файл, при ошибке разбора или отсутствии — .bak
function read(name, fallback) {
  for (const f of [file(name), bakFile(name)]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(fallback)) return Array.isArray(parsed) ? parsed : fallback;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
    } catch {}
  }
  return fallback;
}

// Атомарная запись: tmp -> fsync -> бэкап прежней версии -> rename
function write(name, data) {
  const target = file(name);
  const t = tmpFile(name);
  const fd = fs.openSync(t, 'w');
  try {
    fs.writeSync(fd, JSON.stringify(data, null, 2));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    if (fs.existsSync(target)) fs.copyFileSync(target, bakFile(name));
  } catch {}
  fs.renameSync(t, target);
}

// Дебаунс записи + возможность сбросить очередь синхронно (flush)
function writer(name, ms) {
  let timer = null;
  let pending;

  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (pending === undefined) return;
    const data = pending;
    pending = undefined;
    try { write(name, data); }
    catch (e) { console.error(`[store] не сохранено ${name}: ${e.message}`); }
  };

  const save = (data) => {
    pending = data;
    if (timer) return;
    timer = setTimeout(flush, ms);
    timer.unref?.();
  };

  save.flush = flush;
  return save;
}

function writable() {
  try { fs.accessSync(BASE, fs.constants.W_OK); return true; } catch { return false; }
}

module.exports = { BASE, read, write, writer, writable };
