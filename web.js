/* سينمانا TV — طبقة الويب (Safari بالآيفون): لمس، زر رجوع، حجم الشاشة، والمفاتيح محفوظة بالجهاز مو بالملفات */
(function () {
  var touch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
  var standalone = window.navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  document.documentElement.className += ' web' + (touch ? ' web-touch' : '') + (standalone ? ' web-app' : '');

  // ---- المفاتيح: من رابط الإعداد (#k=…) أو من رمز يلصقه المستخدم، وتنحفظ بالجهاز ----
  function saveCode(code) {
    try {
      var o = JSON.parse(decodeURIComponent(escape(atob(String(code).trim()))));
      if (o.t) localStorage.setItem('tmdbKey', JSON.stringify(o.t));
      if (o.o) localStorage.setItem('osKey', JSON.stringify(o.o));
      return !!(o.t || o.o);
    } catch (e) { return false; }
  }
  try {
    var m = location.hash.match(/[#&]k=([^&]+)/);
    if (m && saveCode(m[1])) history.replaceState(null, '', location.pathname + location.search);
  } catch (e) { /* */ }
  window.__webSetup = function () {
    var c = prompt('الصق رمز الإعداد اللي وصلك (مرة وحدة بس)');
    if (c && saveCode(c)) location.reload(); else if (c) alert('الرمز مو صحيح');
  };

  // ---- حجم الشاشة: التصميم مال تلفزيون (1920×1080). بالموبايل نختار «شاشة افتراضية» أصغر حتى الكتابات والأزرار تطلع بحجم مناسب للإصبع ----
  // بالطول: العرض 760 والطول على قد الشاشة. بالعرض: الطول 760 والعرض على قد الشاشة. والتابلت/الحاسبة يبقون 1920.
  var vp = document.querySelector('meta[name="viewport"]'), phone = Math.min(screen.width, screen.height) < 600 || /[?&]phone\b/.test(location.search), port = false, VW = 1920, VH = 1080;
  var tab = touch && !phone, INS = 0;   // tab = آيباد/تابلت
  function fit() {
    var landscape = innerWidth >= innerHeight;
    var aspect = Math.max(innerWidth, innerHeight) / Math.min(innerWidth, innerHeight);
    // من الشاشة الرئيسية: الآيفون يعطي طول ناقص (بدون منطقة الساعة) → ناخذ أبعاد الشاشة الحقيقية
    if (window.navigator.standalone && screen.width && screen.height) aspect = Math.max(screen.width, screen.height) / Math.min(screen.width, screen.height);
    port = (phone || tab) && !landscape;
    if (port) { VW = phone ? 760 : 1280; VH = Math.round(VW * aspect); }   // الآيباد واقف: أعرض شوية حتى تطلع أعمدة أكثر
    else if (phone) { VH = 760; VW = Math.round(760 * aspect); }
    else { VW = Math.max(1920, Math.round(1080 * aspect)); VH = Math.round(VW / aspect); }
    // من الشاشة الرئيسية: شريط الساعة/البطارية فوك المحتوى → المشغل المدوّر ينزل تحته حتى ما ينكص ولا يختفي زر الرجوع
    var sw = Math.min(screen.width, screen.height) || 390, sh = Math.max(screen.width, screen.height) || 844;
    INS = (standalone && port) ? Math.round((phone ? (sh >= 812 ? 50 : 22) : 26) * VW / sw) : 0;
    if (vp) vp.setAttribute('content', 'width=' + VW + ', user-scalable=no, viewport-fit=cover');
    document.documentElement.style.width = document.body.style.width = VW + 'px';
    document.documentElement.style.height = document.body.style.height = VH + 'px';
    var R = document.documentElement.classList;
    R.toggle('port', port); R.toggle('land', phone && !port); R.toggle('phone', phone); R.toggle('tab', tab);
    document.documentElement.style.setProperty('--ins', INS + 'px');
    // مناطق الساعة/النوتش/شريط الهوم: Safari يرجّع env(safe-area-inset-*) بنقاط الشاشة الحقيقية، والصفحة مكبّرة/مصغّرة (العرض الافتراضي VW)
    // فنحوّلها لبكسلات الصفحة ونحطها بمتغيرات CSS (--sat/--sab/--sal/--sar) بدل env() المباشر اللي يطلع أصغر من اللازم
    var SA = safeArea(), k = VW / ((landscape ? sh : sw) || VW);
    ['t', 'b', 'l', 'r'].forEach(function (s) { document.documentElement.style.setProperty('--sa' + s, Math.round(SA[s] * k) + 'px'); });
    var vb = document.getElementById('vbox'), pl = document.getElementById('player');
    if (port) {   // مدوّر: الحجم من CSS (الشاشة الظاهرة فعلاً) مو من الحساب
      if (pl) { pl.style.width = pl.style.height = pl.style.top = ''; }
      if (vb) { vb.style.width = vb.style.height = ''; }
    } else {
      var ps = window.__playerSize();
      if (vb) { vb.style.width = ps.w + 'px'; vb.style.height = ps.h + 'px'; }
      if (pl) { pl.style.width = ps.w + 'px'; pl.style.height = ps.h + 'px'; pl.style.top = ''; }
    }
    if (pl && !pl.hidden) window.dispatchEvent(new Event('resize-player'));
  }
  var saProbe = null;
  function safeArea() {
    if (!saProbe) { saProbe = document.createElement('div'); saProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'; document.body.appendChild(saProbe); }
    var cs = getComputedStyle(saProbe);
    return { t: parseFloat(cs.paddingTop) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0 };
  }
  // المشغل دائماً بالعرض: إذا الموبايل واقف ندوّره 90° (Safari ما يسمح للموقع يدوّر الموبايل نفسه)
  window.__playerSize = function () {
    if (!port) return { w: VW, h: VH };
    var pl = document.getElementById('player'), r = pl && !pl.hidden && pl.getBoundingClientRect();
    if (r && r.width > 50 && r.height > 50) return { w: Math.round(r.height), h: Math.round(r.width) };   // نقيس المشغل المدوّر نفسه
    return { w: VH, h: VW };
  };
  window.__rotated = function () { return port; };
  window.__fireKey = function (k) {
    var e = document.createEvent('Event'); e.initEvent('keydown', true, true);
    try { Object.defineProperty(e, 'keyCode', { get: function () { return k; } }); Object.defineProperty(e, 'which', { get: function () { return k; } }); } catch (x) { e.keyCode = k; }
    (document.activeElement || document.body).dispatchEvent(e);
  };
  try { if (touch && localStorage.getItem('ptrOsd') == null) localStorage.setItem('ptrOsd', '"always"'); } catch (e) { /* */ }

  window.addEventListener('resize', function () { setTimeout(fit, 60); });
  window.addEventListener('orientationchange', function () { setTimeout(fit, 300); });
  document.addEventListener('DOMContentLoaded', function () {
    fit();
    // الفيديو داخل الصفحة مو بمشغل الآيفون (حتى تطلع ترجمتنا وأزرارنا)
    var vid = document.getElementById('video');
    if (vid) { vid.setAttribute('playsinline', ''); vid.setAttribute('webkit-playsinline', ''); vid.playsInline = true; }
    // الآيفون يسمح بتشغيل الفيديو بالكود بس إذا انلمس قبل؛ أول لمسة «تفتح» عنصر الفيديو
    var primed = false;
    document.addEventListener('touchend', function () {
      if (primed || !vid) return; primed = true;
      try { var hadSrc = vid.getAttribute('src'); if (!hadSrc) { vid.muted = true; var pp = vid.play(); if (pp && pp.catch) pp.catch(function () {}); vid.pause(); vid.muted = false; } } catch (e) { /* */ }
    }, true);
    if (!localStorage.getItem('tmdbKey')) {
      var k = document.createElement('button'); k.id = 'webKeys'; k.textContent = '🔑 إعداد المفاتيح (مرة وحدة)';
      k.onclick = window.__webSetup; document.body.appendChild(k);
    }
    // الموبايل: الفيديو يملي الشاشة افتراضياً (شاشة الآيفون أعرض من الأفلام، فـ«عادي» يخلي سواد بالجوانب). يرجع من «حجم الصورة» أو بقرصة
    try { if (phone && window.__fit && window.__fit() == null) window.__fit('cover'); } catch (e) { /* */ }
    if (!touch) return;

    // زر الرجوع الأحمر
    var bk = document.createElement('button');
    bk.id = 'touchBack'; bk.setAttribute('aria-label', 'رجوع');
    bk.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    bk.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); window.__fireKey(461); });
    document.body.appendChild(bk);
    var pl = document.getElementById('player');
    var sync = function () { var inP = pl && !pl.hidden; bk.hidden = inP; var wk = document.getElementById('webKeys'); if (wk) wk.style.display = inP ? 'none' : ''; };
    if (pl) new MutationObserver(sync).observe(pl, { attributes: true, attributeFilter: ['hidden'] });
    sync();

    // زر رجوع داخل المشغل (يتدوّر وياه ويطلع ويا الشريط): يسكّر القائمة إذا مفتوحة، وإلا يطلع من الفيديو
    var pb = document.createElement('button');
    pb.id = 'playerBack'; pb.setAttribute('aria-label', 'رجوع');
    pb.innerHTML = bk.innerHTML;
    var pbGo = function (e) {
      e.preventDefault(); e.stopPropagation();
      var m = document.getElementById('menu'), nc = document.getElementById('nextCard');
      if ((m && !m.hidden) || (nc && !nc.hidden)) window.__fireKey(461); else if (window.__closePlayer) window.__closePlayer();
    };
    pb.addEventListener('touchend', pbGo, { passive: false });
    pb.addEventListener('click', pbGo);
    if (pl) pl.appendChild(pb);

    // خانة البحث: كيبورد الآيفون
    document.addEventListener('click', function (e) {
      var qb = e.target.closest && e.target.closest('#qbox'); if (!qb) return;
      var vin = document.getElementById('vin'); if (!vin) return;
      vin.value = qb.querySelector('.ph-t') ? '' : (qb.textContent || '');
      vin.classList.add('on'); qb.style.display = 'none'; vin.focus();
    }, true);

    // لمس الفيديو: ضغطة تطلّع/تخفي الشريط، ضغطتين يمين/يسار ±10، ضغطة برا القائمة تسكّرها
    var player = pl;
    if (player) {
      var tapT = 0, lastTap = { t: 0, side: '' }, streak = 0, rip = null, ripT = 0, CTRL = 'button, #seekbar, #menu, .pick-in';
      var sideOf = function (x, y) {
        var r = window.__rotated(), v = r ? y : x, w = r ? window.innerHeight : window.innerWidth;   // مدوّر: يسار الفيديو = فوك الشاشة
        return v < w * 0.38 ? 'left' : v > w * 0.62 ? 'right' : 'mid';
      };
      var ripple = function (side, n) {
        if (!rip) { rip = document.createElement('div'); rip.className = 'tap-seek'; player.appendChild(rip); }
        rip.className = 'tap-seek on ' + side; rip.textContent = (side === 'right' ? '⏩ ' : '⏪ ') + (10 * n) + ' ثانية';
        clearTimeout(ripT); ripT = setTimeout(function () { rip.className = 'tap-seek'; streak = 0; }, 700);
      };
      var act = function (a) { var b = player.querySelector('[data-act="' + a + '"]'); if (b) b.click(); };
      // قرصة بإصبعين: تبعيد = ملء الشاشة، تقريب = الصورة كاملة (مثل مشغل الآيفون)
      var pinch0 = 0, pinchDone = false;
      var dist = function (t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); };
      player.addEventListener('touchstart', function (e) { if (e.touches.length === 2) { pinch0 = dist(e.touches); pinchDone = false; } }, { passive: true });
      player.addEventListener('touchmove', function (e) {
        if (e.touches.length !== 2 || !pinch0 || pinchDone || !window.__fit) return;
        e.preventDefault();
        var r = dist(e.touches) / pinch0;
        if (r > 1.25 || r < 0.8) {
          pinchDone = true; var f = r > 1 ? 'cover' : 'contain';
          if ((window.__fit() || 'contain') !== f) window.__fit(f);
          if (!rip) { rip = document.createElement('div'); rip.className = 'tap-seek'; player.appendChild(rip); }
          rip.className = 'tap-seek on mid'; rip.textContent = f === 'cover' ? 'ملء الشاشة' : 'الصورة كاملة';
          clearTimeout(ripT); ripT = setTimeout(function () { rip.className = 'tap-seek'; }, 900);
        }
      }, { passive: false });
      player.addEventListener('touchend', function (e) {
        if (pinch0) { if (e.touches.length === 0) { pinch0 = 0; lastTap = { t: 0, side: '' }; } return; }
        if (e.target.closest && e.target.closest(CTRL)) return;
        if (e.changedTouches.length !== 1) return;
        e.preventDefault();
        var t = Date.now(), side = sideOf(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
        var menu = document.getElementById('menu'), nc = document.getElementById('nextCard');
        if ((menu && !menu.hidden) || (nc && !nc.hidden)) { clearTimeout(tapT); window.__fireKey(461); lastTap = { t: 0, side: '' }; return; }
        if (t - lastTap.t < 320 && side === lastTap.side) {
          clearTimeout(tapT); lastTap.t = t;
          if (side === 'mid') { act('play'); return; }
          streak++; act(side === 'right' ? 'fwd10' : 'back10'); ripple(side, streak); player.classList.remove('osd'); return;
        }
        lastTap = { t: t, side: side };
        if (streak && side !== 'mid') { streak++; act(side === 'right' ? 'fwd10' : 'back10'); ripple(side, streak); player.classList.remove('osd'); return; }
        clearTimeout(tapT);
        tapT = setTimeout(function () {
          if (player.classList.contains('osd')) { player.classList.remove('osd'); if (document.activeElement) document.activeElement.blur(); }
          else window.__fireKey(38);
        }, 300);
      }, { passive: false });
    }
    // شريط الوقت باللمس (يحسب الاتجاه الصح حتى لو المشغل مدوّر)
    var sb = document.getElementById('seekbar');
    if (sb) {
      var drag = false, lastF = 0;
      var frac = function (t) {
        var r = sb.getBoundingClientRect();
        return Math.max(0, Math.min(1, window.__rotated() ? (t.clientY - r.top) / r.height : (t.clientX - r.left) / r.width));
      };
      var live = function (f) { lastF = f; var fl = document.getElementById('barFill'), kn = document.getElementById('barKnob'); if (fl) fl.style.width = (f * 100) + '%'; if (kn) kn.style.left = (f * 100) + '%';
        var tip = document.getElementById('seektip'), v = document.getElementById('video');
        if (tip && v && v.duration) { var s2 = Math.floor(f * v.duration), h = Math.floor(s2 / 3600), m2 = Math.floor(s2 % 3600 / 60), x = s2 % 60; tip.hidden = false; tip.style.left = (f * 100) + '%'; tip.textContent = (h ? h + ':' + (m2 < 10 ? '0' : '') : '') + m2 + ':' + (x < 10 ? '0' : '') + x; } };
      sb.addEventListener('touchstart', function (e) { drag = true; live(frac(e.touches[0])); e.preventDefault(); e.stopPropagation(); }, { passive: false });
      sb.addEventListener('touchmove', function (e) { if (!drag) return; live(frac(e.touches[0])); e.preventDefault(); e.stopPropagation(); }, { passive: false });
      sb.addEventListener('touchend', function (e) {
        if (!drag) return; drag = false; e.preventDefault(); e.stopPropagation();
        var v = document.getElementById('video'); if (v && v.duration) v.currentTime = lastF * v.duration;
        var tip = document.getElementById('seektip'); setTimeout(function () { if (tip) tip.hidden = true; }, 900);
      }, { passive: false });
    }
    // نوافذ الاختيار: ضغطة على الخلفية تسكّرها
    var pk = document.getElementById('pick');
    if (pk) pk.addEventListener('click', function (e) { if (e.target === pk) { e.preventDefault(); window.__fireKey(461); } });
    // نخفي إعدادات LG الخاصة
    var hideLg = function () {
      var st = document.querySelector('.settings'); if (!st || st._lg) return; st._lg = 1;
      ['dv', 'po'].forEach(function (g) {
        var b = st.querySelector('[data-g="' + g + '"]'); if (!b) return;
        var box = b.parentNode, el = box.previousElementSibling; box.style.display = 'none';
        while (el && el.tagName !== 'H2') { el.style.display = 'none'; el = el.previousElementSibling; }
        if (el) el.style.display = 'none';
      });
      var p = document.createElement('div'); p.className = 'chips'; p.innerHTML = '<button class="f chip" id="webKeyBtn">🔑 إعداد / تغيير المفاتيح</button>';
      st.insertBefore(p, st.querySelector('h2')); p.querySelector('button').onclick = window.__webSetup;
    };
    new MutationObserver(hideLg).observe(document.getElementById('view'), { childList: true });
  });
})();
