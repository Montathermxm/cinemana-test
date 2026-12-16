/* سينمانا TV — مبلّغ أعطال صغير لـ Sentry (ES5، بلا مكتبة).
 * ما يسوي أي شي إلا من يصير خطأ: ماكو تتبّع أداء ولا تسجيل شاشة، حتى التلفزيون ما يبطأ.
 * الـ DSN ما بهذا الملف: يجي من sentrydsn.js (التلفزيون والأندرويد، ريبو خاص) أو من رمز الإعداد بالويب (localStorage sentryDsn).
 * window.__report(رسالة أو Error، تفاصيل، مستوى) للتبليغ اليدوي (مثل «ابعث التشخيص»). */
(function () {
  'use strict';
  var MAX = 10, sent = 0, seen = {}, t0 = Date.now();

  function dsn() {
    var d = window.CINEMANA_SENTRY_DSN;
    if (!d) { try { d = JSON.parse(localStorage.getItem('sentryDsn') || 'null'); } catch (e) { d = null; } }
    var m = d && String(d).match(/^https:\/\/([0-9a-f]+)@([^\/]+)\/(\d+)$/);
    return m ? { url: 'https://' + m[2] + '/api/' + m[3] + '/envelope/?sentry_key=' + m[1] + '&sentry_version=7&sentry_client=cinemana-mini%2F1.0', raw: d } : null;
  }
  function hex(n) { var s = ''; while (s.length < n) s += Math.floor(Math.random() * 16).toString(16); return s; }
  function plat() {
    var ua = navigator.userAgent;
    if (window.AndroidBridge) { var tv = false; try { tv = window.AndroidBridge.isTv(); } catch (e) { /* */ } return tv ? 'android-tv' : 'android-tab'; }
    if (/iPhone|iPod/.test(ua)) return 'web-iphone';
    if (/iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return 'web-ipad';
    if (window.tizen || /Tizen/i.test(ua)) return 'samsung-tv';
    if (/Web0S|webOS|NetCast/i.test(ua) || location.protocol === 'file:') return 'lg-tv';
    return 'web';
  }
  // اسم الملف بدون المسار و ?v= حتى الأعطال نفسها تتجمع بكل الأجهزة
  function file(u) { u = String(u || '').split('?')[0].split('#')[0]; return 'app:///' + (u.substring(u.lastIndexOf('/') + 1) || 'index.html'); }
  function frames(stack) {
    var out = [], lines = String(stack || '').split('\n'), i, m, l;
    for (i = 0; i < lines.length && out.length < 40; i++) {
      l = lines[i];
      m = l.match(/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/) ||      // كروم / webOS / أندرويد
          l.match(/^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/);                       // سفاري
      if (m) out.push({ 'function': m[1] || '?', abs_path: file(m[2]), filename: file(m[2]), lineno: +m[3], colno: +m[4], in_app: true });
    }
    return out.reverse();   // Sentry يريد الأقدم أول
  }
  // وين چان المستخدم وقت الخطأ (يتحسب بس وقت الخطأ، ما يكلّف شي بالتصفح)
  function where() {
    var o = {};
    try {
      var nav = document.querySelector('#menu-nav .nav.on, #menu-nav .nav.active');
      if (nav) o.tab = nav.getAttribute('data-tab');
      var h = document.querySelector('#view .page-title, #view h1, #view h2');
      if (h) o.page = String(h.textContent).slice(0, 80);
      var p = document.getElementById('player'); o.player = !!(p && !p.hidden);
      if (o.player) { var t = document.getElementById('osdTitle'); if (t) o.playing = String(t.textContent).slice(0, 80); }
      var a = document.activeElement; if (a && a !== document.body) o.focus = (a.id ? '#' + a.id : a.className ? '.' + String(a.className).split(' ')[0] : a.tagName) + ' ' + String(a.textContent || '').slice(0, 40);
    } catch (e) { /* */ }
    return o;
  }
  function post(url, body, fail) {
    try {
      var x = new XMLHttpRequest();
      x.open('POST', url, true);
      x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');   // بلا preflight
      x.onerror = fail; x.ontimeout = fail; x.timeout = 15000;
      x.send(body);
    } catch (e) { fail(); }
  }
  // إذا ماكو نت: آخر 3 تنحفظ وتنبعث بالفتحة الجاية
  function queue(body) { try { var q = JSON.parse(localStorage.getItem('sentryQ') || '[]'); q.push(body); localStorage.setItem('sentryQ', JSON.stringify(q.slice(-3))); } catch (e) { /* */ } }
  function send(ev) {
    var d = dsn(); if (!d) return false;
    ev.event_id = hex(32);
    ev.timestamp = Date.now() / 1000;
    ev.platform = 'javascript';
    ev.release = 'cinemana-tv@' + (window.__ver || '?');
    ev.environment = plat();
    ev.tags = ev.tags || {};
    ev.tags.device = ev.environment;
    if (window.__webBuild) ev.tags.webBuild = window.__webBuild;
    ev.contexts = { app: { app_start_time: new Date(t0).toISOString(), app_version: window.__ver }, where: where() };
    ev.request = { url: String(location.href).split('#')[0].split('?')[0], headers: { 'User-Agent': navigator.userAgent } };
    var body = JSON.stringify({ event_id: ev.event_id, sent_at: new Date().toISOString(), dsn: d.raw }) + '\n' +
      JSON.stringify({ type: 'event' }) + '\n' + JSON.stringify(ev) + '\n';
    post(d.url, body, function () { queue(body); });
    return true;
  }
  function capture(err, msg, extra, level, manual) {
    if (!manual && sent >= MAX) return false;
    var stack = err && err.stack, type = (err && err.name) || 'Error', value = (err && err.message) || String(msg || err || '');
    if (!stack && /^Script error\.?$/.test(value)) return false;   // خطأ من مصدر ثاني بلا تفاصيل
    var fr = frames(stack), top = fr[fr.length - 1];
    var key = type + value + (top ? top.lineno : '');
    if (!manual) { if (seen[key]) return false; seen[key] = 1; sent++; }
    var ev = { level: level || 'error', extra: extra || {} };
    if (err && typeof err === 'object' && err.message !== undefined) {
      ev.exception = { values: [{ type: type, value: value, stacktrace: fr.length ? { frames: fr } : undefined, mechanism: { type: (extra && extra.mechanism) || 'generic', handled: !(extra && extra.mechanism) } }] };
      if (!fr.length && stack) ev.extra.stack = String(stack).slice(0, 4000);
    } else {
      ev.message = { formatted: String(msg || err).slice(0, 8000) };
    }
    // نأخر الإرسال شوية حتى ما يزاحم الضغطة اللي صار بيها الخطأ
    setTimeout(function () { send(ev); }, 1500);
    return !!dsn();
  }

  window.addEventListener('error', function (e) {
    if (!e || (e.target && e.target !== window)) return;   // أخطاء الصور/الفيديو مو أعطال كود
    var err = e.error;
    if (!err) { err = new Error(e.message || 'Script error'); err.stack = e.filename ? 'at ' + e.filename + ':' + (e.lineno || 0) + ':' + (e.colno || 0) : ''; }
    capture(err, null, { mechanism: 'onerror' });
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    if (!r || !r.message) r = new Error('Promise رفض بدون سبب: ' + String(r).slice(0, 200));
    capture(r, null, { mechanism: 'onunhandledrejection' });
  });

  // تبليغ يدوي: __report(Error أو نص، تفاصيل {}، 'info'/'warning'/'error')
  window.__report = function (what, extra, level) {
    if (typeof what === 'string') return capture(null, what, extra, level || 'info', true);
    return capture(what, null, extra, level, true);
  };
  window.__sentryOn = function () { return !!dsn(); };

  // بعد 8 ثواني من الفتح: نبعث اللي ما وصل، وأي تعطّل بتطبيق الأندرويد نفسه (Java) من المرة اللي فاتت
  setTimeout(function () {
    var d = dsn(); if (!d) return;
    try {
      var q = JSON.parse(localStorage.getItem('sentryQ') || '[]');
      localStorage.removeItem('sentryQ');
      for (var i = 0; i < q.length; i++) post(d.url, q[i], function () { /* نتركه */ });
    } catch (e) { /* */ }
    try {
      var c = window.AndroidBridge && window.AndroidBridge.lastCrash && window.AndroidBridge.lastCrash();
      if (c) {
        var lines = String(c).split('\n'), head = lines[0].match(/^([\w.$]+)(?::\s*(.*))?$/) || [0, 'JavaCrash', lines[0]];
        var fr = [];
        for (var j = 1; j < lines.length && fr.length < 50; j++) {
          var m = lines[j].match(/^\s*at ([\w.$<>]+)\.([\w$<>]+)\(([^:)]*)(?::(\d+))?\)/);
          if (m) fr.push({ module: m[1], 'function': m[2], filename: m[3], lineno: m[4] ? +m[4] : undefined, in_app: /^com\.home\./.test(m[1]) });
        }
        send({ level: 'fatal', exception: { values: [{ type: head[1], value: head[2] || '', stacktrace: fr.length ? { frames: fr.reverse() } : undefined, mechanism: { type: 'android-uncaught', handled: false } }] }, extra: { java: String(c).slice(0, 6000) } });
      }
    } catch (e) { /* */ }
  }, 8000);
})();
