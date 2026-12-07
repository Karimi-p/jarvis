(function () {
  'use strict';
  var API = 'https://karimi-w.app.n8n.cloud/webhook/baraza-app';
  var SALT = 'baraza-app-v1:';
  var $ = function (id) { return document.getElementById(id); };

  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  var key = store.get('bz-key', null);
  var session = store.get('bz-session', null) || newSession();
  var history = store.get('bz-history', []);
  var busy = false;

  function newSession() {
    var s = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    store.set('bz-session', s);
    return s;
  }

  async function sha(text) {
    var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SALT + text));
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  async function call(body, timeoutMs) {
    var ctrl = new AbortController();
    var t = setTimeout(function () { ctrl.abort(); }, timeoutMs || 90000);
    try {
      var res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
      var data = {};
      try { data = await res.json(); } catch (e) {}
      return { status: res.status, data: data };
    } finally { clearTimeout(t); }
  }

  /* ---------- Gate ---------- */
  var mode = 'login';
  async function showGate(msg) {
    $('app').hidden = true; $('gate').hidden = false;
    $('gate-form').hidden = true;
    $('gate-lead').textContent = 'Checking…';
    var claimed = true;
    try {
      var r = await call({ action: 'status', key: await sha('status') }, 20000);
      if (r.status === 200) claimed = !!r.data.claimed;
      else if (r.status === 429) { $('gate-lead').textContent = r.data.reply || 'Too many tries. Wait a bit.'; return; }
    } catch (e) {
      $('gate-lead').textContent = 'Can’t reach Baraza. Check your connection and reopen the app.'; return;
    }
    mode = claimed ? 'login' : 'claim';
    $('gate-lead').textContent = msg || (claimed ? 'Enter your passcode.' : 'First time here. Choose a passcode of at least 6 characters. Only this passcode will open Baraza.');
    $('pass-label').textContent = claimed ? 'Passcode' : 'New passcode';
    $('pass').autocomplete = claimed ? 'current-password' : 'new-password';
    $('confirm-wrap').hidden = claimed;
    $('pass2').required = !claimed;
    $('gate-btn').textContent = claimed ? 'Open Baraza' : 'Set passcode';
    $('gate-error').textContent = '';
    $('gate-form').hidden = false;
    $('pass').value = ''; $('pass2').value = '';
    $('pass').focus();
  }

  $('gate-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var p = $('pass').value;
    if (p.length < 6) { $('gate-error').textContent = 'Use at least 6 characters.'; return; }
    if (mode === 'claim' && p !== $('pass2').value) { $('gate-error').textContent = 'The two passcodes don’t match.'; return; }
    $('gate-btn').disabled = true; $('gate-error').textContent = '';
    try {
      var k = await sha(p);
      var r = await call({ action: mode, key: k }, 20000);
      if (r.status === 200) { key = k; store.set('bz-key', k); openApp(); }
      else { $('gate-error').textContent = (r.data && r.data.reply) || 'That didn’t work. Try again.'; if (r.status === 409) setTimeout(function () { showGate(); }, 1200); }
    } catch (err) { $('gate-error').textContent = 'Can’t reach Baraza. Check your connection.'; }
    finally { $('gate-btn').disabled = false; }
  });

  /* ---------- Markdown (safe subset) ---------- */
  function esc(s) { return s.replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function inline(s) {
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
    return s;
  }
  function md(text) {
    var lines = String(text || '').replace(/\r/g, '').split('\n');
    var html = '', list = null, para = [];
    function flushPara() { if (para.length) { html += '<p>' + para.map(inline).join('<br>') + '</p>'; para = []; } }
    function flushList() { if (list) { html += '</' + list + '>'; list = null; } }
    lines.forEach(function (raw) {
      var line = raw.replace(/\s+$/, '');
      var ul = /^\s*[-*•]\s+(.*)$/.exec(line), ol = /^\s*\d+[.)]\s+(.*)$/.exec(line), h = /^#{1,4}\s+(.*)$/.exec(line);
      if (!line.trim()) { flushPara(); flushList(); return; }
      if (h) { flushPara(); flushList(); html += '<h3>' + inline(h[1]) + '</h3>'; return; }
      if (ul || ol) {
        flushPara();
        var want = ul ? 'ul' : 'ol';
        if (list !== want) { flushList(); html += '<' + want + '>'; list = want; }
        html += '<li>' + inline((ul || ol)[1]) + '</li>'; return;
      }
      flushList(); para.push(line);
    });
    flushPara(); flushList();
    return html;
  }

  /* ---------- Chat ---------- */
  var log = $('log');
  function scrollDown() { log.scrollTop = log.scrollHeight; }
  function bubble(role, text, extraClass) {
    var d = document.createElement('div');
    d.className = 'msg ' + (role === 'me' ? 'me' : 'bot') + (extraClass ? ' ' + extraClass : '');
    if (role === 'me') d.textContent = text; else d.innerHTML = md(text);
    log.appendChild(d); scrollDown();
    return d;
  }
  function renderAll() {
    log.innerHTML = '';
    if (!history.length) {
      var e = document.createElement('div');
      e.className = 'empty';
      var h = new Date().getHours();
      e.innerHTML = '<strong>' + (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + ', Karimi.</strong>Ask where a project stands, what to do today, or tell me something to remember.';
      log.appendChild(e);
    }
    history.forEach(function (m) { bubble(m.role, m.text); });
    $('chips').hidden = history.length > 0;
  }
  function save() { store.set('bz-history', history.slice(-60)); }

  async function send(text) {
    text = String(text || '').trim();
    if (!text || busy) return;
    busy = true; $('send').disabled = true;
    if (!history.length) log.innerHTML = '';
    $('chips').hidden = true;
    history.push({ role: 'me', text: text }); save();
    bubble('me', text);
    var wait = bubble('bot', ''); wait.innerHTML = '<span class="typing" aria-label="Baraza is thinking"><i></i><i></i><i></i></span>';
    try {
      var r = await call({ action: 'chat', key: key, sessionId: session, message: text }, 120000);
      wait.remove();
      if (r.status === 200 && r.data.reply) {
        history.push({ role: 'bot', text: r.data.reply }); save();
        bubble('bot', r.data.reply);
      } else if (r.status === 401 || r.status === 409) {
        store.del('bz-key'); key = null; showGate('Your passcode changed or was reset. Enter it again.');
      } else {
        failed(text, (r.data && r.data.reply) || 'Something went wrong.');
      }
    } catch (e) {
      wait.remove();
      failed(text, e && e.name === 'AbortError' ? 'That took too long.' : 'You seem to be offline.');
    } finally { busy = false; $('send').disabled = false; }
  }
  function failed(text, why) {
    var d = bubble('bot', why + ' Your message was not answered.', 'err');
    var b = document.createElement('button'); b.className = 'retry'; b.type = 'button'; b.textContent = 'Try again';
    b.onclick = function () { d.remove(); history.pop(); save(); renderAll(); send(text); };
    d.appendChild(b);
  }

  var ta = $('msg');
  function grow() { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; }
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); $('compose').requestSubmit(); }
  });
  $('compose').addEventListener('submit', function (e) { e.preventDefault(); var t = ta.value; ta.value = ''; grow(); send(t); });
  $('chips').addEventListener('click', function (e) { var q = e.target.closest('button'); if (q) send(q.dataset.q); });
  $('new-chat').addEventListener('click', function () { if (busy) return; history = []; save(); session = newSession(); renderAll(); ta.focus(); });
  $('lock').addEventListener('click', function () { store.del('bz-key'); key = null; showGate(); });

  /* ---------- Voice input ---------- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    var mic = $('mic'), rec = null;
    mic.hidden = false;
    mic.addEventListener('click', function () {
      if (rec) { rec.stop(); return; }
      rec = new SR(); rec.lang = 'en-KE'; rec.interimResults = true; rec.continuous = false;
      var base = ta.value ? ta.value.replace(/\s*$/, ' ') : '';
      rec.onresult = function (ev) {
        var t = ''; for (var i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript;
        ta.value = base + t; grow();
      };
      rec.onend = function () { mic.classList.remove('listening'); mic.setAttribute('aria-label', 'Speak'); rec = null; ta.focus(); };
      rec.onerror = function () {};
      mic.classList.add('listening'); mic.setAttribute('aria-label', 'Stop listening');
      try { rec.start(); } catch (e) { rec = null; mic.classList.remove('listening'); }
    });
  }

  /* ---------- Install ---------- */
  var deferred = null;
  var standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; if (!standalone) $('install').hidden = false; });
  $('install').addEventListener('click', async function () {
    if (deferred) { deferred.prompt(); await deferred.userChoice; deferred = null; $('install').hidden = true; }
    else $('ios-tip').hidden = false;
  });
  $('ios-tip-close').addEventListener('click', function () { $('ios-tip').hidden = true; store.set('bz-ios-tip', 1); });
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isIOS && !standalone) $('install').hidden = false;

  if ('serviceWorker' in navigator) window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });

  function openApp() {
    $('gate').hidden = true; $('app').hidden = false;
    renderAll();
    var q = new URLSearchParams(location.search).get('q');
    if (q) { window.history.replaceState(null, '', '/'); send(q); }
  }

  if (key) openApp(); else showGate();
})();
