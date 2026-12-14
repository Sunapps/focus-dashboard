'use strict';
const $ = (id) => document.getElementById(id);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);

const settings = Object.assign({ focus: 25, short: 5, long: 15, auto: false, sound: true, theme: 'dark', bg: 'off', volume: 0.4, bgOnlyFocus: true, goal: 8 }, load('settings', {}));
let todos = load('todos', []);
let history = load('history', {}); // { 'YYYY-MM-DD': { count, minutes } }
let selectedId = load('selected', null);
let license = load('license', null); // { key, plan }
const saveSettings = () => save('settings', settings);
const isPro = () => !!license;

const LABEL = { focus: '집중', short: '짧은 휴식', long: '긴 휴식' };
let mode = 'focus', remaining = settings.focus * 60, endAt = null, ticker = null, focusRound = 0;

// ---------- Timer ----------
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
function render() {
  $('time').textContent = fmt(remaining);
  document.title = endAt ? `${fmt(remaining)} · ${LABEL[mode]}` : '집중 대시보드 - 뽀모도로 타이머와 할 일';
  $('startBtn').textContent = endAt ? '일시정지' : (remaining < settings[mode] * 60 ? '계속' : '시작');
  document.body.classList.toggle('rest', mode !== 'focus');
  document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  const t = todos.find((x) => x.id === selectedId);
  $('currentTask').textContent = t ? `지금: ${t.text}` : (mode === 'focus' ? '할 일을 골라 집중을 시작하세요' : '잠깐 쉬어가세요');
  renderPip();
  syncBgSound();
}
function setMode(m) { stop(); mode = m; remaining = settings[m] * 60; render(); }
function start() {
  if (window.Notification && Notification.permission === 'default') Notification.requestPermission();
  endAt = Date.now() + remaining * 1000;
  ticker = setInterval(tick, 250);
  render();
}
function stop() { clearInterval(ticker); ticker = null; endAt = null; }
function tick() {
  remaining = Math.max(0, Math.round((endAt - Date.now()) / 1000));
  if (remaining === 0) finish();
  render();
}
function finish() {
  stop();
  if (mode === 'focus') {
    const k = dayKey(); const h = history[k] || { count: 0, minutes: 0 };
    h.count++; h.minutes += settings.focus; history[k] = h; save('history', history);
    const t = todos.find((x) => x.id === selectedId);
    if (t) { t.pomos = (t.pomos || 0) + 1; t.minutes = (t.minutes || 0) + settings.focus; save('todos', todos); }
    focusRound++;
    const goalHit = h.count === settings.goal;
    notify(goalHit ? `오늘 목표 ${settings.goal}개 달성! 🎉` : '집중 완료! 잠깐 쉬세요.');
    mode = focusRound % 4 === 0 ? 'long' : 'short';
  } else {
    notify('휴식 끝! 다시 집중해볼까요?');
    mode = 'focus';
  }
  remaining = settings[mode] * 60;
  renderTodos(); renderStats();
  if (settings.auto) start();
}
function notify(msg) {
  if (settings.sound) beep();
  if (window.Notification && Notification.permission === 'granted') {
    navigator.serviceWorker?.getRegistration().then((r) => r ? r.showNotification('집중 대시보드', { body: msg, icon: 'icons/icon-192.png' }) : new Notification('집중 대시보드', { body: msg }));
  }
}
let audioCtx = null;
const ctx = () => (audioCtx ||= new (window.AudioContext || window.webkitAudioContext)());
function beep() {
  try {
    const c = ctx();
    [0, 0.35, 0.7].forEach((t) => {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(c.destination);
      g.gain.setValueAtTime(0.2, c.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + t + 0.3);
      o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.3);
    });
  } catch {}
}
$('startBtn').onclick = () => (endAt ? (stop(), render()) : start());
$('resetBtn').onclick = () => setMode(mode);
$('skipBtn').onclick = () => { stop(); mode = mode === 'focus' ? 'short' : 'focus'; remaining = settings[mode] * 60; render(); };
document.querySelectorAll('.mode').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
document.addEventListener('keydown', (e) => { if (e.code === 'Space' && e.target === document.body) { e.preventDefault(); $('startBtn').click(); } });

// ---------- Settings ----------
[['setFocus', 'focus'], ['setShort', 'short'], ['setLong', 'long']].forEach(([id, k]) => {
  $(id).value = settings[k];
  $(id).onchange = () => { settings[k] = Math.min(120, Math.max(1, +$(id).value || 1)); $(id).value = settings[k]; saveSettings(); if (!endAt && mode === k) { remaining = settings[k] * 60; render(); } };
});
[['setAuto', 'auto'], ['setSound', 'sound'], ['soundOnlyFocus', 'bgOnlyFocus']].forEach(([id, k]) => {
  $(id).checked = settings[k]; $(id).onchange = () => { settings[k] = $(id).checked; saveSettings(); syncBgSound(); };
});

// ---------- Background sound (generated, no audio files) ----------
let bg = null; // { src, gain, type }
function noiseBuffer(type) {
  const c = ctx(), len = c.sampleRate * 4, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  let last = 0, b = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (type === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    else if (type === 'pink' || type === 'rain') {
      b[0] = 0.99886 * b[0] + w * 0.0555179; b[1] = 0.99332 * b[1] + w * 0.0750759; b[2] = 0.969 * b[2] + w * 0.153852;
      b[3] = 0.8665 * b[3] + w * 0.3104856; b[4] = 0.55 * b[4] + w * 0.5329522; b[5] = -0.7616 * b[5] - w * 0.016898;
      d[i] = (b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362) * 0.11; b[6] = w * 0.115926;
      if (type === 'rain' && Math.random() < 0.0004) d[i] += (Math.random() - 0.5) * 1.2; // droplets
    } else d[i] = w * 0.5;
  }
  return buf;
}
function stopBg() { if (bg) { try { bg.src.stop(); } catch {} bg = null; } }
function syncBgSound() {
  const want = settings.bg !== 'off' && !!endAt && (!settings.bgOnlyFocus || mode === 'focus');
  if (!want) return stopBg();
  if (bg && bg.type === settings.bg) { bg.gain.gain.value = settings.volume; return; }
  stopBg();
  try {
    const c = ctx(); const src = c.createBufferSource(); src.buffer = noiseBuffer(settings.bg); src.loop = true;
    const gain = c.createGain(); gain.gain.value = settings.volume;
    let node = src;
    if (settings.bg === 'rain') { const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 400; src.connect(f); node = f; }
    node.connect(gain); gain.connect(c.destination); src.start(); bg = { src, gain, type: settings.bg };
  } catch {}
}
$('soundSel').value = settings.bg; $('volume').value = settings.volume;
$('soundSel').onchange = () => { settings.bg = $('soundSel').value; saveSettings(); syncBgSound(); };
$('volume').oninput = () => { settings.volume = +$('volume').value; saveSettings(); if (bg) bg.gain.gain.value = settings.volume; };

// ---------- Theme ----------
function applyTheme() {
  if (!isPro() && !['dark', 'light'].includes(settings.theme)) settings.theme = 'dark';
  document.documentElement.dataset.theme = settings.theme; $('themeSel').value = settings.theme;
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
}
$('themeSel').onchange = () => {
  const v = $('themeSel').value;
  if ($('themeSel').selectedOptions[0].hasAttribute('data-pro') && !isPro()) { $('themeSel').value = settings.theme; return openPro(); }
  settings.theme = v; saveSettings(); applyTheme();
};

// ---------- Mini mode (always-on-top window where supported) ----------
let pipWin = null;
function renderPip() {
  if (!pipWin) return;
  pipWin.document.getElementById('t').textContent = fmt(remaining);
  pipWin.document.getElementById('m').textContent = LABEL[mode];
  pipWin.document.getElementById('b').textContent = endAt ? '일시정지' : '시작';
  pipWin.document.body.style.setProperty('--accent', getComputedStyle(document.body).getPropertyValue('--accent'));
}
$('miniBtn').onclick = async () => {
  if ('documentPictureInPicture' in window) {
    if (pipWin) return pipWin.close();
    pipWin = await documentPictureInPicture.requestWindow({ width: 240, height: 150 });
    const cs = getComputedStyle(document.documentElement);
    pipWin.document.body.innerHTML = `<style>body{margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;font-family:system-ui,sans-serif;background:${cs.getPropertyValue('--bg')};color:${cs.getPropertyValue('--text')}}#t{font-size:52px;font-weight:700;font-variant-numeric:tabular-nums}#m{font-size:12px;opacity:.7}button{margin-top:6px;border:0;border-radius:8px;padding:6px 18px;background:var(--accent);color:#fff;font:inherit;font-weight:700;cursor:pointer}</style><div id="m"></div><div id="t"></div><button id="b"></button>`;
    pipWin.document.getElementById('b').onclick = () => $('startBtn').click();
    pipWin.addEventListener('pagehide', () => { pipWin = null; });
    renderPip();
  } else {
    document.body.classList.add('mini'); $('exitMini').hidden = false;
    try { window.resizeTo(300, 260); } catch {}
  }
};
$('exitMini').onclick = () => { document.body.classList.remove('mini'); $('exitMini').hidden = true; try { window.resizeTo(1200, 800); } catch {} };

// ---------- Todos ----------
function renderTodos() {
  const ul = $('todoList'); ul.innerHTML = '';
  todos.forEach((t) => {
    const li = document.createElement('li');
    li.className = (t.done ? 'done ' : '') + (t.id === selectedId ? 'selected' : '');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = t.done;
    cb.onclick = (e) => { e.stopPropagation(); t.done = cb.checked; if (t.done && selectedId === t.id) selectedId = null; persist(); };
    const txt = document.createElement('span'); txt.className = 'txt'; txt.textContent = t.text;
    const pomo = document.createElement('span'); pomo.className = 'pomo'; pomo.textContent = t.pomos ? `🍅 ${t.pomos}` : '';
    const del = document.createElement('button'); del.className = 'del'; del.textContent = '×'; del.title = '삭제';
    del.onclick = (e) => { e.stopPropagation(); todos = todos.filter((x) => x.id !== t.id); if (selectedId === t.id) selectedId = null; persist(); };
    li.onclick = () => { selectedId = selectedId === t.id ? null : t.id; persist(); };
    li.append(cb, txt, pomo, del); ul.append(li);
  });
}
function persist() { save('todos', todos); save('selected', selectedId); renderTodos(); render(); if (!$('detailCard').hidden) renderDetail(); }
$('todoForm').onsubmit = (e) => {
  e.preventDefault(); const v = $('todoInput').value.trim(); if (!v) return;
  const t = { id: Date.now().toString(36), text: v, done: false, pomos: 0, minutes: 0 };
  todos.push(t); if (!selectedId) selectedId = t.id; $('todoInput').value = ''; persist();
};
$('clearDone').onclick = () => { todos = todos.filter((t) => !t.done); persist(); };

// ---------- Stats & goal ----------
function streakDays() {
  let s = 0; const d = new Date();
  if (!history[dayKey(d)]) d.setDate(d.getDate() - 1);
  while (history[dayKey(d)]?.count) { s++; d.setDate(d.getDate() - 1); }
  return s;
}
function renderStats() {
  const today = history[dayKey()] || { count: 0, minutes: 0 };
  $('todayCount').textContent = today.count; $('todayMin').textContent = today.minutes; $('streak').textContent = streakDays();
  $('goalText').textContent = `${today.count} / ${settings.goal}`;
  $('goalBar').style.width = `${Math.min(100, (today.count / settings.goal) * 100)}%`;
  const days = []; for (let i = 6; i >= 0; i--) { const x = new Date(); x.setDate(x.getDate() - i); days.push(x); }
  const max = Math.max(settings.focus * 4, ...days.map((x) => history[dayKey(x)]?.minutes || 0));
  $('weekChart').innerHTML = '';
  days.forEach((x) => {
    const m = history[dayKey(x)]?.minutes || 0;
    const col = document.createElement('div'); col.title = `${dayKey(x)}: ${m}분`;
    const bar = document.createElement('i'); bar.style.height = `${(m / max) * 80}%`;
    const lab = document.createElement('span'); lab.textContent = '일월화수목금토'[x.getDay()];
    col.append(m ? `${m}` : '', bar, lab); $('weekChart').append(col);
  });
}
$('goalInput').value = settings.goal;
$('goalInput').onchange = () => { settings.goal = Math.min(30, Math.max(1, +$('goalInput').value || 1)); $('goalInput').value = settings.goal; saveSettings(); renderStats(); };

// ---------- Pro ----------
function openPro() { $('licenseMsg').textContent = ''; $('proDialog').showModal(); }
const requirePro = (fn) => () => (isPro() ? fn() : openPro());
$('proBtn').onclick = openPro;
$('closePro').onclick = () => $('proDialog').close();
// License keys are issued by Polar (config.js). Validation needs no secret, so it runs in the browser.
async function verifyLicense(key) {
  if (isLocal && key === 'DEV-PRO') return { key, plan: 'dev', checked: Date.now() };
  const cfg = window.APP_CONFIG || {};
  if (!cfg.polarOrgId) return null;
  try {
    const r = await fetch('https://api.polar.sh/v1/customer-portal/license-keys/validate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, organization_id: cfg.polarOrgId }),
    });
    if (r.status === 404 || r.status === 422) return null;
    if (!r.ok) throw new Error('network');
    const d = await r.json();
    if (d.status !== 'granted' || (d.expires_at && new Date(d.expires_at) < new Date())) return null;
    return { key, plan: d.benefit_id, checked: Date.now() };
  } catch { return 'offline'; }
}
// Re-check every 3 days so cancelled subscriptions lose Pro; keep Pro while offline.
async function recheckLicense() {
  if (!license || license.plan === 'dev' || Date.now() - (license.checked || 0) < 3 * 864e5) return;
  const lic = await verifyLicense(license.key);
  if (lic === 'offline') return;
  license = lic; lic ? save('license', lic) : localStorage.removeItem('license'); applyPro();
}
(() => {
  const links = (window.APP_CONFIG || {}).checkout || {};
  [['buyMonthly', 'monthly'], ['buyYearly', 'yearly'], ['buyLifetime', 'lifetime']].forEach(([id, k]) => {
    if (links[k]) $(id).href = links[k]; else $(id).removeAttribute('href');
  });
  if (links.monthly) $('priceText').textContent = '요금제를 눌러 결제하면 이메일로 라이선스 키가 와요. 아래에 입력하세요.';
})();
$('licenseForm').onsubmit = async (e) => {
  e.preventDefault(); const key = $('licenseInput').value.trim(); if (!key) return;
  const lic = await verifyLicense(key);
  if (lic === 'offline') { $('licenseMsg').textContent = '인터넷 연결을 확인하고 다시 시도해 주세요.'; return; }
  if (!lic) { $('licenseMsg').textContent = '유효하지 않은 키예요. 결제 후 받은 키를 확인해 주세요.'; return; }
  license = lic; save('license', license); applyPro(); $('licenseMsg').textContent = 'Pro가 활성화됐어요!';
};
function applyPro() {
  $('proBadge').hidden = !isPro(); $('proBtn').hidden = isPro();
  document.querySelectorAll('.pro-actions em').forEach((x) => (x.hidden = isPro()));
  applyTheme();
}
function renderDetail() {
  const hm = $('heatmap'); hm.innerHTML = '';
  const start = new Date(); start.setDate(start.getDate() - start.getDay() - 7 * 11);
  const end = new Date();
  const max = Math.max(1, ...Object.values(history).map((h) => h.minutes));
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const m = history[dayKey(d)]?.minutes || 0; const cell = document.createElement('span');
    if (m) { cell.style.background = 'var(--accent)'; cell.style.opacity = 0.25 + 0.75 * (m / max); }
    cell.title = `${dayKey(d)}: ${m}분`; hm.append(cell);
  }
  const list = $('taskStats'); list.innerHTML = '';
  const ranked = todos.filter((t) => t.minutes).sort((a, b) => b.minutes - a.minutes);
  const top = ranked[0]?.minutes || 1;
  if (!ranked.length) { const li = document.createElement('li'); li.textContent = '아직 할 일에 기록된 집중이 없어요.'; li.className = 'muted'; list.append(li); }
  ranked.forEach((t) => {
    const li = document.createElement('li'); const n = document.createElement('span'); n.className = 'txt'; n.textContent = t.text;
    const bar = document.createElement('div'); bar.className = 'bar'; const i = document.createElement('i'); i.style.width = `${(t.minutes / top) * 100}%`; bar.append(i);
    const v = document.createElement('span'); v.textContent = `${t.minutes}분`; li.append(n, bar, v); list.append(li);
  });
}
$('detailBtn').onclick = requirePro(() => { $('detailCard').hidden = !$('detailCard').hidden; if (!$('detailCard').hidden) { renderDetail(); $('detailCard').scrollIntoView({ behavior: 'smooth' }); } });
function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
$('csvBtn').onclick = requirePro(() => {
  const rows = [['날짜', '집중 횟수', '집중 분'], ...Object.keys(history).sort().map((k) => [k, history[k].count, history[k].minutes])];
  download(`focus-log-${dayKey()}.csv`, new Blob(['﻿' + rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' }));
});
$('shareBtn').onclick = requirePro(() => {
  const cs = getComputedStyle(document.body), c = document.createElement('canvas'); c.width = c.height = 1080; const g = c.getContext('2d');
  const today = history[dayKey()] || { count: 0, minutes: 0 };
  g.fillStyle = cs.getPropertyValue('--bg'); g.fillRect(0, 0, 1080, 1080);
  g.fillStyle = cs.getPropertyValue('--accent'); g.fillRect(90, 90, 12, 120);
  g.fillStyle = cs.getPropertyValue('--text'); g.font = 'bold 64px system-ui, sans-serif'; g.fillText('오늘의 집중', 130, 175);
  g.font = 'bold 220px system-ui, sans-serif'; g.fillText(`${Math.floor(today.minutes / 60)}h ${today.minutes % 60}m`, 90, 520);
  g.fillStyle = cs.getPropertyValue('--muted'); g.font = '52px system-ui, sans-serif';
  g.fillText(`🍅 ${today.count}회 · 🔥 ${streakDays()}일 연속`, 95, 640);
  g.font = '40px system-ui, sans-serif'; g.fillText(`${dayKey()} · 집중 대시보드`, 95, 980);
  c.toBlob((b) => download(`focus-${dayKey()}.png`, b), 'image/png');
});

// ---------- PWA ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; $('installBtn').hidden = false; });
$('installBtn').onclick = async () => { if (!deferredPrompt) return; deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; $('installBtn').hidden = true; };

applyPro(); render(); renderTodos(); renderStats(); recheckLicense();
