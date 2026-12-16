/* سينمانا TV — تطبيق webOS يستخدم خدمة سينمانا الرسمية من شبكتي */
(function () {
  'use strict';

  var VERSION = '2.10.7';
  window.__ver = VERSION;
  var API_PATH = 'https://cinemana.shabakaty.com/api/android/';
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461, ESC: 27, BKSP: 8,
    PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412, TBACK: 10009 };
  // 2.10.7: تلفزيون سامسونج (Tizen): نفس تطبيق LG، بس زر الرجوع 10009 وأزرار التشغيل لازم تنسجّل
  var TIZEN = !!window.tizen || /Tizen/i.test(navigator.userAgent);
  if (TIZEN) (function () {
    var ks = ['MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
      'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue'];
    try {
      var d = window.tizen && tizen.tvinputdevice; if (!d) return;
      if (d.registerKeyBatch) d.registerKeyBatch(ks, null, function () { ks.forEach(function (k) { try { d.registerKey(k); } catch (e) { /* */ } }); });
      else ks.forEach(function (k) { try { d.registerKey(k); } catch (e) { /* */ } });
    } catch (e) { /* */ }
  })();
  // شاشة التوقف مال سامسونج تطلع فوگ الفيلم إذا ما طفيناها أثناء التشغيل
  function tvSaver(on) {
    if (!TIZEN) return;
    try { var ac = window.webapis && webapis.appcommon; if (ac) ac.setScreenSaver(on ? ac.AppCommonScreenSaverState.SCREEN_SAVER_ON : ac.AppCommonScreenSaverState.SCREEN_SAVER_OFF); } catch (e) { /* */ }
  }
  function appExit() {
    if (TIZEN) { try { tizen.application.getCurrentApplication().exit(); return; } catch (e) { /* */ } }
    window.close();
  }

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var view = $('#view'), side = $('#side');
  var stack = [];        // back stack of render functions
  var current = null;
  var lastBack = 0;

  /* ================= helpers ================= */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(t, ms) {
    var el = $('#toast'); el.textContent = t; el.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(function () { el.hidden = true; }, ms || 3000);
  }
  // كل ملف (profile) عنده بياناته: المشاهدة، قائمتي، الإحصائيات...
  var SCOPED = /^(cw|mylist|stats|searchState|epCount|newEps|pickState|acct|seen)$|^(pos|last|filter|subShift):/;
  var curProf = null;
  function curProfile() { if (curProf) return curProf; try { return (curProf = JSON.parse(localStorage.getItem('profile')) || 1); } catch (e) { return 1; } }
  // كاش بالذاكرة للقراءة: localStorage + JSON.parse بطيئين على التلفزيون (كل كارت جان يقرا newEps مرتين)
  var STM = {};
  function storeFlush() { STM = {}; }
  function store(k, v) {
    if (SCOPED.test(k)) k = 'P' + curProfile() + '|' + k;
    try {
      if (v === undefined) {
        if (STM.hasOwnProperty(k)) return STM[k] == null ? STM[k] : JSON.parse(STM[k]);
        var raw = localStorage.getItem(k); STM[k] = raw;
        return JSON.parse(raw);
      }
      var j = JSON.stringify(v);
      try { localStorage.setItem(k, j); }
      catch (qe) { if (!freeSpace(k)) throw qe; localStorage.setItem(k, j); }   // التخزين امتلى: نمسح الكاش ونعيد، حتى مكان المشاهدة ما يضيع
      STM[k] = j;
    } catch (e) { delete STM[k]; return null; }
  }
  // كاشات نقدر نرجع نجيبها من النت. نمسحها من الأثقل (ترجمات محفوظة، قوائم TMDB، الصفحات) حتى يرجع مكان للبيانات المهمة
  var CACHE_KEYS = /^(osc:|osu:|osuIdx$|tc:|c:|plays|tmCin$|tmMatch$|oscIdx$|actN)/;
  function freeSpace(keep) {
    try {
      var ks = Object.keys(localStorage).filter(function (x) { return x !== keep && CACHE_KEYS.test(x); });
      if (!ks.length) return false;
      ks.sort(function (a, b) { return (localStorage.getItem(b) || '').length - (localStorage.getItem(a) || '').length; });
      var n = 0; ks.slice(0, Math.max(3, Math.ceil(ks.length / 2))).forEach(function (x) { localStorage.removeItem(x); n++; });
      STM = {}; TMM = null; TMC = null;
      return n > 0;
    } catch (e) { return false; }
  }
  (function migrateProfiles() {
    try {
      if (localStorage.getItem('profiles')) return;
      localStorage.setItem('profiles', JSON.stringify([{ id: 1, name: 'أنا', color: 0 }]));
      localStorage.setItem('profile', '1');
      Object.keys(localStorage).forEach(function (k) {
        if (SCOPED.test(k)) { localStorage.setItem('P1|' + k, localStorage.getItem(k)); localStorage.removeItem(k); }
      });
    } catch (e) { /* ignore */ }
  })();
  function xhr(url, type) {
    return new Promise(function (ok, bad) {
      var r = new XMLHttpRequest();
      r.open('GET', url, true);
      r.timeout = 20000;
      if (type) r.responseType = type;
      r.onload = function () { if (r.status >= 200 && r.status < 300) ok(r.response); else bad(new Error('HTTP ' + r.status)); };
      r.onerror = function () { bad(new Error('تعذر الاتصال')); };
      r.ontimeout = function () { bad(new Error('انتهت مهلة الاتصال')); };
      r.send();
    });
  }
  function qs(o) { return Object.keys(o).map(function (k) { return k + '=' + encodeURIComponent(o[k]); }).join('&'); }

  /* ---------- .com / .cc ---------- */
  function mode() { return store('domainMode') || 'auto'; }
  function tld() { var m = mode(); return m === 'auto' ? (store('tld') || 'com') : m; }
  function otherTld(t) { return t === 'com' ? 'cc' : 'com'; }
  function host(url, t) { return String(url || '').replace(/\.shabakaty\.(com|cc)(?=[\/:?#]|$)/i, '.shabakaty.' + (t || tld())); }
  function setTld(t) { if (mode() === 'auto' && t !== store('tld')) { store('tld', t); toast('تم التحويل لسيرفر .' + t); } }
  function fetchJSON(url) {
    return xhr(url).then(function (t) {
      if (typeof t !== 'string') return t;
      if (!t.trim()) throw new Error('رد فارغ من السيرفر');
      try { return JSON.parse(t); } catch (e) { throw new Error('رد غير متوقع من السيرفر'); }
    });
  }
  // إذا السيرفر الأول ما رد خلال 2.5 ثانية نرسل للثاني بنفس الوقت وناخذ الأسرع (قبل جان ينتظر 20 ثانية)
  function withFallback(url, getter) {
    var t = tld();
    if (mode() !== 'auto') return getter(host(url, t));
    var o = otherTld(t);
    return new Promise(function (ok, bad) {
      var done = false, fails = 0, second = false, lastErr;
      var win = function (r, dom) { if (done) return; done = true; if (dom !== t && fails) setTld(dom); ok(r); };   // نبدّل السيرفر بس إذا الأول فشل، مو إذا بطّأ
      var lose = function (e) { lastErr = e; if (++fails >= 2 && !done) { done = true; bad(lastErr); } else fire2(); };
      var fire2 = function () { if (second || done) return; second = true; getter(host(url, o)).then(function (r) { win(r, o); }, lose); };
      getter(host(url, t)).then(function (r) { win(r, t); }, lose);
      setTimeout(fire2, 2500);
    });
  }
  var MEM = {};
  function api(path, ttl) {
    var hit = MEM[path];
    if (hit && (!ttl || Date.now() - hit.t < ttl)) return hit.p;
    var p = withFallback(API_PATH + path, fetchJSON).catch(function (e) {
      if (e && e.message && e.message.indexOf(' — ') < 0) e.message += ' — ' + path.split('?')[0];
      throw e;
    });
    MEM[path] = { t: Date.now(), p: p };
    p.catch(function () { delete MEM[path]; });
    if (++memN > 450) { memN = 0; var ks = Object.keys(MEM); if (ks.length > 400) ks.sort(function (a, b) { return MEM[a].t - MEM[b].t; }).slice(0, ks.length - 300).forEach(function (k) { delete MEM[k]; }); }
    return p;
  }
  var memN = 0;
  // 2.10.2: طلب لسيرفر معيّن (.com أو .cc) بدون تبديل: البحث يسأل الثنين (المخفي ممكن يطلع بواحد بس)
  function apiAt(path, t, ttl) {
    var k = t + '|' + path, hit = MEM[k];
    if (hit && (!ttl || Date.now() - hit.t < ttl)) return hit.p;
    var p = fetchJSON(host(API_PATH + path, t));
    MEM[k] = { t: Date.now(), p: p }; p.catch(function () { delete MEM[k]; });
    return p;
  }
  // كاش دائمي للصفحة الرئيسية: تفتح فوراً من آخر مرة، وتتحدث بالخلفية
  function persisted(key, loader, maxAge) {
    var c = store('c:' + key);
    var fresh = loader().then(function (v) { try { store('c:' + key, { t: Date.now(), v: v }); } catch (e) { /* full */ } return v; });
    if (c && c.v && Date.now() - c.t < (maxAge || 6 * 3600e3)) { fresh.catch(function () {}); return Promise.resolve(c.v); }
    return fresh;
  }
  function slim(it) { var o = {}; for (var k in it) if (k !== 'raw') o[k] = it[k]; o.desc = (o.desc || '').slice(0, 400); return o; }
  function imgErr(img) {
    // الصورة الصغيرة خربانة بالسيرفرين: نجرب الصورة الكاملة قبل ما نخفيها (لا يطلع كرت فارغ)
    if (img.dataset.alt) { var f = img.getAttribute('data-full'); if (f && !img.dataset.fb) { img.dataset.fb = 1; img.removeAttribute('data-alt'); img.src = host(f); return; } if (!img.dataset.tp && tmPosterFix(img)) return; img.style.visibility = 'hidden'; return; }
    img.dataset.alt = 1;
    var m = img.src.match(/\.shabakaty\.(com|cc)/i);
    if (m) img.src = host(img.src, otherTld(m[1].toLowerCase())); else if (img.dataset.tp || !tmPosterFix(img)) img.style.visibility = 'hidden';
  }
  window.__imgErr = imgErr;
  // 2.10.5: صورة سينمانا خربانة بالسيرفرين (يصير ويا بعض الأعمال الجديدة/المخفية): ناخذ البوستر من TMDB بدل كرت فارغ
  var tmPosterC = {};
  function tmPosterFix(img) {
    var card = img.closest && img.closest('[data-nb]'), nb = card && card.getAttribute('data-nb'), it = nb && (cache[nb] || { nb: nb });
    if (!it || !tmOn()) return false;
    img.dataset.tp = 1; img.style.visibility = 'hidden';
    var p = tmPosterC[nb] || (tmPosterC[nb] = (tmRec(it) ? Promise.resolve(tmRec(it)) : (it.title ? tmMatchItem(it) : Promise.resolve(null))).then(function () {
      var r = tmRec(it); if (!r || !r.id) return '';
      return tmdb((r.t === 'tv' ? 'tv/' : 'movie/') + r.id, {}, 7 * 864e5).then(function (d) { return d && d.poster_path ? tmImg(d.poster_path, 'w342') : ''; });
    }).catch(function () { return ''; }));
    p.then(function (u) {
      if (!u) return;
      img.onerror = null; img.src = u; img.style.visibility = '';
      // تابع المشاهدة: نحفظ الصورة حتى ما نعيد كل مرة
      var l = cwList(), ch = false; l.forEach(function (y) { if (y.nb === nb && y.img !== u) { y.img = u; y.thumb = u; ch = true; } }); if (ch) store('cw', l);
    });
    return true;
  }

  function asList(d) {
    if (Array.isArray(d)) return d;
    if (!d || typeof d !== 'object') return [];
    var keys = ['info', 'videos', 'data', 'items', 'result', 'results', 'list'];
    for (var i = 0; i < keys.length; i++) if (Array.isArray(d[keys[i]])) return d[keys[i]];
    for (var k in d) if (Array.isArray(d[k])) return d[k];
    return [];
  }
  function norm(o, forceSeries) {
    o = o || {};
    var kind = String(o.kind || o.videoKind || '');
    var root = o.rootSeries && o.rootSeries !== '0' ? String(o.rootSeries) : null;
    var cats = (o.categories || []).map(function (c) { return c.ar_title || c.en_title; }).filter(Boolean);
    if (!cats.length && o.category_ar_title) cats = [o.category_ar_title];
    return {
      nb: String(o.nb || o.videoNb || o.id || ''),
      title: o.ar_title || o.other_title || o.en_title || o.title || '',
      en: o.en_title || '',
      img: o.imgObjUrl || o.imgMediumThumbObjUrl || o.imgThumbObjUrl || '',
      thumb: o.imgMediumThumbObjUrl || o.imgObjUrl || o.imgThumbObjUrl || '',
      year: o.year && o.year !== '0' ? o.year : '',
      stars: o.stars && o.stars !== '0' ? o.stars : '',
      desc: o.ar_content || o.en_content || '',
      cats: cats,
      root: root, trailer: o.trailer || '',
      season: o.season, ep: o.episodeNummer,
      series: !!forceSeries || kind === '2',
      raw: o
    };
  }
  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x;
  }
  function errorBox(e) {
    return '<div class="msg">ما كدرت أوصل لسينمانا 😕<br>' +
      'تأكد إن إنترنت البيت من <b>إيرثلنك / شبكتي</b> وإن التلفزيون متصل.<br>' +
      '<small>' + esc(e && e.message) + '</small><br><br>' +
      '<button class="f btn" data-retry="1">إعادة المحاولة</button></div>';
  }
  var cache = {};
  var cacheOrder = [];
  function remember(items) {
    items.forEach(function (it) { if (!it.nb) return; if (!cache[it.nb]) cacheOrder.push(it.nb); cache[it.nb] = it; });
    // ما نخلي الذاكرة تكبر بلا حد: نشيل raw من العناصر القديمة
    if (cacheOrder.length > 3000) cacheOrder.splice(0, 1000).forEach(function (nb) { var x = cache[nb]; if (x && x.raw && !x.raw.actorsInfo) x.raw = { categories: x.raw.categories }; });
    return items;
  }
  function mapList(d, forceSeries) {
    return remember(asList(d).map(function (o) { return norm(o, forceSeries); }).filter(function (x) { return x.nb; }));
  }

  /* ================= data sources (same as the official site) ================= */
  var SRC = {
    banner: function () { return api('banner/level/0').then(function (d) { return mapList(d); }); },
    newly: function () { return api('newlyVideosItems/level/0/offset/12/').then(function (d) { return mapList(d); }); },
    groups: function () {
      return api('videoGroups/lang/ar/level/0').then(function (d) {
        return ((d && d.groups) || []).map(function (g) { return { id: g.groupsID, title: g.title, items: mapList(g.content) }; })
          .filter(function (g) { return g.items.length; });
      });
    },
    categories: function () {
      if (SRC._cats) return Promise.resolve(SRC._cats);
      return api('mainCategories?lang=ar').then(function (d) { SRC._cats = asList(d); return SRC._cats; });
    },
    // kind: 1 أفلام، 2 مسلسلات. cat: رقم التصنيف أو فارغ
    list: function (kind, page, cat) {
      var series = kind === 2;
      if (cat) return api('videosByCategory?' + qs({ categoryID: cat, orderby: 'desc', videoKind: kind, offset: 30 * page, level: 0 }))
        .then(function (d) { return mapList(d, series); });
      var primary = series ? 'latestSeries' : 'latestMovies';
      return api(primary + '/level/0/itemsPerPage/24/page/' + page + '/').then(function (d) {
        var l = mapList(d, series); if (!l.length && page === 0) throw new Error('empty'); return l;
      }).catch(function () {
        return api('video/V/2?' + qs({ itemsPerPage: 30, level: 0, videoKind: kind, sortParam: 'desc', pageNumber: page }))
          .then(function (d) { return mapList(d, series); });
      });
    },
    anime: function (kind, page) {
      return api('videosByCategoryAndLanguage?' + qs({ category_id: 57, language_id: 22, orderby: 'desc', videoKind: kind, offset: 30 * page, level: 0 }))
        .then(function (d) { return mapList(d, kind === 2); });
    },
    // الأعلى تقييماً بآخر سنتين (سينمانا ما توفر بيانات المشاهدات، وحتى صفحة "المشهورة" بموقعهم فارغة)
    topRated: function (type) {
      var y = new Date().getFullYear();
      var reqs = [0, 1, 2].map(function (pg) {
        return api('AdvancedSearch?' + qs({ level: 0, videoTitle: '', staffTitle: '', year: (y - 1) + ',' + y, page: pg, type: type, star: 7 }), 60 * 60e3)
          .then(function (d) { return mapList(d, type === 'series'); }).catch(function () { return []; });
      });
      return Promise.all(reqs).then(function (r) {
        var seen = {}, out = [];
        r.forEach(function (l) { l.forEach(function (x) { if (!seen[x.nb] && +x.stars >= 7) { seen[x.nb] = 1; out.push(x); } }); });
        return out.sort(function (a, b) { return (+b.stars || 0) - (+a.stars || 0); }).slice(0, 24);
      });
    },
    search: function (q) {
      var p = function (type) {
        return api('AdvancedSearch?' + qs({ level: 0, videoTitle: q, staffTitle: '', year: '1900,2100', page: 0, type: type }))
          .then(function (d) { return mapList(d, type === 'series'); }).catch(function () { return []; });
      };
      return Promise.all([p('movies'), p('series')]).then(function (r) {
        var seen = {};
        return r[0].concat(r[1]).filter(function (it) { if (seen[it.nb]) return false; seen[it.nb] = 1; return true; });
      });
    }
  };

  /* ================= continue watching ================= */
  function cwList() { return store('cw') || []; }
  function cwSave(item, pos, dur, show) {
    if (!item || !item.nb) return;
    var l = cwList().filter(function (x) { return x.key !== (show ? show.nb : item.nb); });
    var done = dur && pos >= dur - 60;
    if (!done || show) {
      l.unshift({ key: show ? show.nb : item.nb, nb: show ? show.nb : item.nb, series: !!show,
        title: show ? show.title : item.title, img: (show && show.img) || item.img, thumb: (show ? show.thumb : item.thumb) || '', year: (show || item).year,
        stars: (show || item).stars, cats: (show || item).cats || [], pct: dur ? Math.round(pos / dur * 100) : 0,
        sub: show ? item.sub : '' });
    }
    store('cw', l.slice(0, 24));
  }

  /* ================= focus / spatial navigation ================= */
  function layer() {
    if (!$('#trailer').hidden) return $('#trailer');
    if (!$('#pick').hidden) return $('#pick');
    if (!$('#player').hidden) return $('#menu').hidden ? $('#player') : $('#menu');
    return document.body;
  }
  function visible(el) {
    if (el.hidden || el.disabled) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && el.offsetParent !== null && r.bottom > -2000 && r.top < 3200;
  }
  var lastRow = null;
  // التلفزيون: صفوف الكروت تتحرك يمين/يسار بـ transform (طبقة GPU تتزحلق) بدل scrollLeft،
  // لأن scrollLeft بصندوق overflow:hidden يعيد رسم كل صور الصف بكل ضغطة على متصفح التلفزيون
  var TVX = !window.AndroidBridge && !window.__rotated && !/iPhone|iPad|iPod|Android/.test(navigator.userAgent);
  if (TVX) document.documentElement.classList.add('tvx');
  function slideX(cs) { if (cs._x == null) { var m = /translateX\((-?[\d.]+)px\)/.exec(cs.style.transform || ''); cs._x = m ? +m[1] : 0; } return cs._x; }
  function slideMax(cs) {
    var last = cs.lastElementChild; while (last && last.offsetParent === null) last = last.previousElementSibling;
    if (!last) return 0;
    var x = slideX(cs), c = cs.getBoundingClientRect(), padL = parseFloat(getComputedStyle(cs).paddingLeft) || 0;
    var left0 = c.left - x, lastLeft0 = last.getBoundingClientRect().left - x;   // مكانهم بدون إزاحة
    return Math.max(0, Math.round(left0 + padL - lastLeft0));
  }
  function slideTo(cs, nx) {
    var max = slideMax(cs);
    nx = Math.round(Math.max(0, Math.min(max, nx)));
    if (nx === slideX(cs)) return;
    cs._x = nx; cs.style.transform = nx ? 'translateX(' + nx + 'px)' : '';
  }
  function slideRow(cs, el) {
    var box = cs.parentNode.getBoundingClientRect(), r = el.getBoundingClientRect();
    slideTo(cs, slideX(cs) + (box.left + box.right) / 2 - (r.left + r.right) / 2);
  }
  function focus(el, center) {
    if (!el) return;
    el.focus();
    if (side.contains(el)) return;
    if (P && P.el && P.el.contains(el)) { resetScroll(); return; }
    if (el.closest('.hero') || el.closest('.strip')) { if (view.scrollTop) view.scrollTop = 0; }
    else {
      if (PV.el || PV.t) stopPreview();
      var row = el.closest('.row') || el.closest('.eps-wrap');
      // نفس الصف (يمين/يسار): ما نحرك الصفحة عمودياً، بس الصف نفسه بالسطر الجاي (أخف بكثير على التلفزيون)
      if (row !== lastRow && TVX) setTimeout(lazyIdle, 0);
      if (!row || row !== lastRow || center) {
        try { (row || el).scrollIntoView({ block: center || row ? 'center' : 'nearest', inline: 'nearest' }); }
        catch (e) { el.scrollIntoView(false); }
      }
      lastRow = row;
    }
    var cs = el.parentNode;
    if (TVX && cs && cs.classList && cs.classList.contains('cards')) slideRow(cs, el);
    else if (TVX && el.closest('.row')) { /* زر بعنوان الصف («عرض المزيد»): لا نمرر الصف بالعرض، چان يزحلق الكروت ويطلع «عرض المزيد» بالنص */ }
    else try { el.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* old webOS */ }
    var g = el.closest('.grid');
    if (g && g._more && nearEnd(el, g)) g._more();
    if (el._onFocus) el._onFocus();
  }
  // نحمّل الدفعة الجاية من نوصل قبل آخر 3 صفوف، مو آخر صف
  function nearEnd(el, g) {
    var kids = g.children, n = kids.length; if (!n) return false;
    var top0 = kids[0].offsetTop, per = 1; while (per < n && kids[per].offsetTop === top0) per++;
    var i = Array.prototype.indexOf.call(kids, el);
    return i < 0 ? isLastRow(el, g) : i >= n - per * 3;
  }
  function isLastRow(el, g) {
    var last = g.lastElementChild;
    return last && Math.abs(last.getBoundingClientRect().top - el.getBoundingClientRect().top) < 10;
  }
  // نسخة أسرع من focusables() للأسهم: نقرا مكان كل عنصر مرة وحدة بس (قبل جان مرتين لكل كارت بكل ضغطة)
  var rects = [], sideF = [];
  function moveList() {
    var L = layer(), pl = $('#player'), all = $$('.f, input', L), out = [];
    rects = []; sideF = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.hidden || el.disabled) continue;
      if (L === document.body && pl.contains(el)) continue;
      var r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0) || r.bottom < -2000 || r.top > 3200 || el.offsetParent === null) continue;
      out.push(el); rects.push(r); sideF.push(side.contains(el));
    }
    return out;
  }
  // يمين/يسار داخل صف كروت: الجار مباشرة (بدل ما نقيس كل عناصر الصفحة بكل ضغطة)
  function rowNeighbor(cur, dir) {
    var p = cur.parentNode; if (!p || !p.classList || !p.classList.contains('cards')) return null;
    var a = cur.getBoundingClientRect(), cands = [cur.previousElementSibling, cur.nextElementSibling], best = null;
    for (var i = 0; i < 2; i++) {
      var el = cands[i]; if (!el || !el.classList.contains('f') || el.offsetParent === null) continue;
      var r = el.getBoundingClientRect();
      if (Math.abs((r.top + r.bottom) / 2 - (a.top + a.bottom) / 2) > a.height / 2) continue;
      if (dir === 'left' ? r.right <= a.left + 1 : r.left >= a.right - 1) best = el;
    }
    return best;
  }
  // الإعلان وشريطه: حركات ثابتة بدون ما نقيس كل عناصر الصفحة (كانت أبطأ ضغطة بالتلفزيون)
  function heroMove(cur, dir) {
    if (!cur || !cur.closest || !view.contains(cur)) return null;
    var acts = cur.closest('.hero-acts');
    if (acts) {
      if (dir === 'down') return $('.strip .wide.cur') || $('.strip .wide');
      if (dir === 'up') return cur;
      var bs = $$('.f', acts), i = bs.indexOf(cur), n = dir === 'left' ? bs[i + 1] : bs[i - 1];   // RTL: اليسار = اللي بعده
      return n || (dir === 'right' ? null : cur);
    }
    if (dir === 'up' && cur.closest('.strip')) return $('#heroPlay');
    return null;
  }
  function move(dir) {
    var cur0 = document.activeElement;
    var hm = heroMove(cur0, dir); if (hm) { if (hm !== cur0) focus(hm); return; }
    if (dir === 'down' && TVX) lazyNear(true);
    if ((dir === 'left' || dir === 'right') && cur0 && !side.contains(cur0)) { var nb0 = rowNeighbor(cur0, dir); if (nb0) { focus(nb0); return; } }
    var cur = document.activeElement, list = moveList();
    if (!cur || list.indexOf(cur) < 0) { focus(firstContent() || list[0]); return; }
    var inSide = side.contains(cur);
    if (dir === 'left' && inSide) { focus(lastContentFocus && document.body.contains(lastContentFocus) ? lastContentFocus : firstContent()); return; }
    var a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    var best = null, bestScore = Infinity;
    list.forEach(function (el, i) {
      if (el === cur) return;
      var elSide = sideF[i];
      if (inSide && !elSide) return;                    // up/down stays in sidebar
      if (!inSide && elSide && dir !== 'right') return;  // only RIGHT enters sidebar
      var b = rects[i];
      if (!elSide && (b.bottom < a.top - 1400 || b.top > a.bottom + 1400)) return;   // أبعد من شاشة ونص: ما يفيد (أسرع بالشبكات الطويلة)
      var bx = b.left + b.width / 2, by = b.top + b.height / 2;
      var dx = bx - ax, dy = by - ay, main, cross;
      if (dir === 'left') { if (b.right > a.left + 1 && dx >= -1) return; main = -dx; cross = Math.abs(dy); }
      else if (dir === 'right') { if (b.left < a.right - 1 && dx <= 1) return; main = dx; cross = Math.abs(dy); }
      else if (dir === 'up') { if (b.bottom > a.top + 1 && dy >= -1) return; main = -dy; cross = Math.abs(dx); }
      else { if (b.top < a.bottom - 1 && dy <= 1) return; main = dy; cross = Math.abs(dx); }
      if (main <= 0) return;
      var score = main + cross * 3;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    if (dir === 'right' && !inSide && (!best || side.contains(best))) best = $('.nav.on') || $('.nav');
    if (best) focus(best);
  }
  var lastContentFocus = null;
  function firstContent() { return $('.f', view) || $('input', view); }
  document.addEventListener('focusin', function (e) {
    var inSide = side.contains(e.target);
    side.classList.toggle('open', inSide);
    if (!inSide && view.contains(e.target)) lastContentFocus = e.target;
  });
  // 2.10.5: Safari بالآيفون ما يعطي focus للزر من تلمسه، فالرجوع ما چان يعرف وين چنت (يرجع لأول الصفحة). نحفظ آخر شي لمسته
  document.addEventListener('click', function (e) {
    var f = e.target && e.target.closest && e.target.closest('.f');
    if (f && view.contains(f)) lastContentFocus = f;
  }, true);

  /* ================= screens & navigation ================= */
  // صفحات الشبكة (أفلام/مسلسلات/انمي/بحث) نحفظها مثل ما هي، حتى الرجوع يرجعك لنفس المكان والكارت
  function snapView() {
    if (!current || !$('.grid', view) || $('.hero', view)) return null;
    var a = document.activeElement, frag = document.createDocumentFragment();
    var s = { render: current, top: view.scrollTop, focus: view.contains(a) ? a : null, typing: view._typing, micOff: view._micOff, frag: frag };
    while (view.firstChild) frag.appendChild(view.firstChild);
    return s;
  }
  // الصفحات المحفوظة (شبكة كاملة بصورها) تاخذ ذاكرة: نخلي آخر 3 بس كما هي، والأقدم ترجع تنرسم إذا رجعتلها
  function trimStack() {
    var n = 0;
    for (var i = stack.length - 1; i >= 0; i--) if (typeof stack[i] !== 'function' && !stack[i].pos && ++n > 3) stack[i] = stack[i].render;
    dropCardQ();   // كروت الصفحة اللي طلعنا منها: ترجع تنحسب إذا رجعنا إلها
  }
  // الرئيسية ما تنحفظ كما هي (ثقيلة)، فنحفظ وين چنت: اسم الصف + الكارت، وبالرجوع ترتسم وننزل لنفس المكان
  function viewPos() {
    var a = document.activeElement; if (!view.contains(a)) a = lastContentFocus && view.contains(lastContentFocus) ? lastContentFocus : null;
    if (!a) return null;
    var row = a.closest && a.closest('.row'), h = row && $('h2', row);
    return { title: h ? h.textContent : '', nb: a.getAttribute && a.getAttribute('data-nb'), hero: !!(a.closest && (a.closest('.hero') || a.closest('.strip'))), more: a.classList && a.classList.contains('more-card') ? 'card' : a.classList && a.classList.contains('more-btn') ? 'btn' : '', top: view.scrollTop };
  }
  function restorePos(pos, render) {
    if (!pos || pos.hero) return;
    var t0 = Date.now(), k0 = keyAt;
    (function tryIt() {
      if (current !== render || keyAt !== k0 || Date.now() - t0 > 8000) return;   // ضغطت زر أو طلعت: نوقف
      var row = null;
      $$('.row', view).forEach(function (r) { var h = $('h2', r); if (!row && h && h.textContent === pos.title) row = r; });
      if (!row) { setTimeout(tryIt, 300); return; }
      try { row.scrollIntoView({ block: 'center' }); } catch (e) { /* */ }
      lazyNear(false);
      var c = (pos.nb && $('.card[data-nb="' + pos.nb + '"]', row)) || (pos.more && $(pos.more === 'card' ? '.more-card' : '.more-btn', row)) || $('.card', row) || $('.f', row);
      if (c) focus(c);
    })();
  }
  function go(render) {
    stopPreview(); cancelPre(); clearTimeout(heroT); if ($('#heroVid')) $('#heroVid').innerHTML = '';
    if (current) { var sn = snapView(), pos = sn ? null : viewPos(); stack.push(sn || (pos ? { render: current, pos: pos } : current)); }
    trimStack(); current = render; lastContentFocus = null; view._typing = null; render();
  }
  function back() {
    if (!stack.length) return false;
    stopPreview(); cancelPre(); var e = stack.pop(); view._typing = null;
    if (typeof e === 'function') { current = e; current(); return true; }
    if (e.pos) { current = e.render; if (e.pos.nav) setNav(e.pos.nav); current(); restorePos(e.pos, e.render); return true; }
    current = e.render; view.innerHTML = ''; view.appendChild(e.frag);
    view._typing = e.typing || null; view._micOff = e.micOff;
    view.scrollTop = e.top;
    if (e.focus && view.contains(e.focus)) e.focus.focus(); else focus($('.f', view));
    view.scrollTop = e.top;
    tmQueueCards(view);
    return true;
  }
  function setNav(name) { $$('.nav').forEach(function (t) { t.classList.toggle('on', t.getAttribute('data-tab') === name); }); }
  var TABS = {
    home: function () { if (isKids()) renderKidsHome(); else renderHome(); },
    pick: function () { renderPicker(); },
    stats: function () { renderStats(); },
    who: function () { renderWho(); },
    'new': function () { renderNew(); },
    movies: function () { renderBrowse(1, 'الأفلام'); },
    series: function () { renderBrowse(2, 'المسلسلات'); },
    anime: function () { renderAnime(); },
    search: function () { renderSearch(); },
    mylist: function () { renderMyList(); },
    'continue': function () { renderContinue(); },
    settings: function () { renderSettings(); },
    actors: function () { renderActors(); },
    plays: function () { renderPlays(); },
    discover: function () { renderDiscover(); },
    ramadan: function () { renderRamadan(); },
    short: function () { renderShort(); }
  };
  function openTab(name) {
    stopPreview(); cancelPre(); clearTimeout(heroT); stack = []; dropCardQ(); setNav(name); current = TABS[name]; lastContentFocus = null; view._typing = null; $('#pick').hidden = true;
    view.scrollTop = 0; current();
  }

  function cardHTML(it, extra) {
    var cat = (it.cats && it.cats[0]) || (it.series ? 'مسلسل' : 'فلم');
    var meta = '<span class="c">' + esc(cat) + (it.year ? '، ' + esc(it.year) : '') + '</span>' +
      (it.stars ? '<span class="imdb"><b>IMDb</b>' + esc(it.stars) + '</span>' : '') + tmBadge(tmRec(it));
    var ne = newEps()[it.nb];
    return '<button class="f card" data-nb="' + esc(it.nb) + '" data-series="' + (it.series ? 1 : 0) + '">' +
      '<div class="poster"><img loading="lazy" decoding="async" src="' + esc(host(it.thumb || it.img) || 'data:,x') + '"' + (it.thumb && it.img && it.thumb !== it.img ? ' data-full="' + esc(it.img) + '"' : '') + ' onerror="__imgErr(this)">' +
      (it.series ? '<span class="badge">مسلسل</span>' : '') + (ne ? '<span class="newb">🔔 ' + ne.n + ' جديد</span>' : '') + (extra || '') + '</div>' +
      '<div class="t">' + esc(it.title) + '</div><div class="m">' + meta + '</div></button>';
  }
  var MORE = {}, moreSeq = 0;
  // more: اسم قسم (مثل 'movies') أو دالة تجيب صفحات (page => Promise<items>)
  function rowHTML(title, items, more) {
    items = kidsFilter(items);
    if (!items.length) return '';
    var mid = '';
    if (more) {
      mid = 'm' + (++moreSeq); MORE[mid] = { title: title, more: more };
      if (moreSeq % 50 === 0) for (var k in MORE) if (+k.slice(1) < moreSeq - 300) delete MORE[k];   // أزرار صفحات قديمة: ما نخليها تتراكم
    }
    return '<div class="row"><div class="row-h"><h2>' + esc(title) + '</h2>' +
      (mid ? '<button class="f more-btn" data-more="' + mid + '">عرض المزيد ‹</button>' : '') + '</div><div class="cards">' +
      items.map(function (x) { return cardHTML(x); }).join('') +
      (mid ? '<button class="f card more-card" data-more="' + mid + '"><div class="poster more-p"><b>‹</b><span>عرض المزيد</span></div></button>' : '') +
      '</div></div>';
  }
  var LOAD = {
    newly: function (p) { return p ? Promise.resolve([]) : api('latestVideosItems/level/0/offset/120/', 30 * 60e3).then(function (d) { return mapList(d); }); },
    group: function (id) { return function (p) { return api('videoListPagination/groupID/' + id + '/level/0/itemsPerPage/12/page/' + p, 30 * 60e3).then(function (d) { return mapList(d); }); }; },
    top: function (type) {
      return function (p) {
        var y = new Date().getFullYear();
        return api('AdvancedSearch?' + qs({ level: 0, videoTitle: '', staffTitle: '', year: (y - 1) + ',' + y, page: p, type: type, star: 7 }), 60 * 60e3)
          .then(function (d) { return mapList(d, type === 'series').filter(function (x) { return +x.stars >= 7; }); });
      };
    },
    kids: function (kind) { return function (p) { return api('videosByCategory?' + qs({ categoryID: 57, orderby: 'desc', videoKind: kind, offset: 30 * p, level: 0 }), 30 * 60e3).then(function (d) { return mapList(d, kind === 2); }); }; }
  };
  function openMore(mid) {
    var m = MORE[mid]; if (!m) return;
    if (typeof m.more === 'string') { var on = $('.nav.on'); if (TABS[m.more]) { go(TABS[m.more]); setNav(m.more); if (stack.length && stack[stack.length - 1].pos) stack[stack.length - 1].pos.nav = on && on.getAttribute('data-tab'); } else openTab(m.more); return; }   // من الرئيسية: الرجوع يرجّعك لنفس الصف
    go(function () {
      view.innerHTML = '<div class="page"><div class="page-title">' + esc(m.title) + '</div><div class="grid" id="g"></div></div>';
      gridInto($('#g'), m.more, true);
    });
  }

  // 🧱 التلفزيون: صفوف الرئيسية البعيدة تبقى بمكانها وبنفس ارتفاعها، بس كروتها ما ترتسم لحد ما تقرب عليها (صفين قبل)
  // الكروت محفوظة كنص (LZ) حتى لو رجعت للصفحة من الصفحات المحفوظة (snapView)
  var LZ = {}, lzSeq = 0, LZ_AHEAD = 1100;
  function lazyRows(root) {
    if (!TVX) return;
    var lim = window.innerHeight + LZ_AHEAD, cut = [];
    $$('.row > .cards:not(.st-row)', root).forEach(function (cs) {
      if (cs.hasAttribute('data-lz') || $('.colc', cs)) return;
      var r = cs.getBoundingClientRect();
      if (r.top > lim) cut.push([cs, r.height]);
    });
    cut.forEach(function (c) {
      var cs = c[0], id = 'z' + (++lzSeq);
      LZ[id] = cs.innerHTML; cs.setAttribute('data-lz', id); cs.style.height = c[1] + 'px'; cs.innerHTML = '';
    });
    var ks = Object.keys(LZ); if (ks.length > 400) ks.slice(0, ks.length - 400).forEach(function (k) { delete LZ[k]; });
  }
  // نرسم وقت ما توكف (مو بنفس الضغطة)؛ وإذا صف فارغ صار قريب كلش (الضغطة الجاية) نرسمه فوراً
  function lazyIdle() { if (!TVX) return; if (Date.now() - keyAt < 400) { clearTimeout(lazyIdle._t); lazyIdle._t = setTimeout(lazyIdle, 400); return; } lazyNear(); }
  function lazyNear(near) {
    if (!TVX) return;
    var lim = window.innerHeight + (near ? 150 : LZ_AHEAD);
    $$('.cards[data-lz]', view).forEach(function (cs) {
      if (cs.getBoundingClientRect().top > lim) return;
      var id = cs.getAttribute('data-lz'), h = LZ[id];
      cs.removeAttribute('data-lz'); cs.style.height = '';
      if (h == null) return;
      hudMark('رسم صف'); cs.innerHTML = h; bindCards(cs);
    });
  }
  function bindCards(root) {
    $$('[data-more]', root || view).forEach(function (c) {
      if (c._b) return; c._b = 1;
      c.onclick = function () { openMore(c.getAttribute('data-more')); };
    });
    $$('.card', root || view).forEach(function (c) {
      if (c._b) return; c._b = 1;
      c.onclick = function () { openDetails(c.getAttribute('data-nb'), c.getAttribute('data-series') === '1'); };
      if (c.hasAttribute('data-nb')) c._onFocus = cardFocus;
    });
    tmQueueCards(root);
  }
  /* ---- كارت عليه التحديد: نجهّز معلوماته بالخلفية، وبعد شوية تشتغل المعاينة المتحركة من صور المشاهد ---- */
  var cfT = 0, spT = 0, spI = 0, spEl = null;
  function spriteOn() { return !store('noSpritePv'); }
  function stopSprite() { clearTimeout(spT); clearInterval(spI); if (spEl && spEl.parentNode) spEl.parentNode.removeChild(spEl); spEl = null; }
  function cardFocus() {
    var c = this; clearTimeout(cfT); stopSprite();
    cfT = setTimeout(function () {
      if (document.activeElement !== c || Date.now() - keyAt < 900) return;
      hudMark('تجهيز كارت');
      var nb = c.getAttribute('data-nb'), it = cache[nb] || {}, id = it.root || nb, ser = c.getAttribute('data-series') === '1' || !!it.root;
      api('allVideoInfo/id/' + id).catch(function () {});
      if (ser) api('videoSeason/id/' + id).catch(function () {});
      else api('transcoddedFiles/id/' + nb, 10 * 60e3).catch(function () {});
    }, 1000);
    if (spriteOn() && c.getAttribute('data-series') !== '1') spT = setTimeout(function () { if (document.activeElement === c) startSprite(c); }, 1000);
  }
  function startSprite(c) {
    var nb = c.getAttribute('data-nb');
    thumbsOf(nb).then(function (th) {
      if (document.activeElement !== c || !th.length) return;
      var frames = 0; th.forEach(function (sp) { frames += Math.floor(sp.h / 68) * 10; });
      if (frames < 30) return;
      var poster = $('.poster', c); if (!poster) return;
      var w = poster.clientWidth, S = w / 120, fh = Math.round(68 * S);
      var d = document.createElement('div'); d.className = 'sprite-pv';
      d.innerHTML = '<div class="sp-f" style="height:' + fh + 'px"></div><div class="sp-bar"><i></i></div>';
      poster.appendChild(d); spEl = d;
      var f = d.firstChild, bar = $('.sp-bar i', d), step = Math.max(1, Math.floor(frames / 26)), k = Math.floor(step / 2);
      var tick = function () {
        if (!document.body.contains(d) || document.activeElement !== c) { stopSprite(); return; }
        var css = spriteCss(th, k * 10, S); if (css) f.setAttribute('style', 'height:' + fh + 'px;' + css);
        bar.style.width = Math.round(k / frames * 100) + '%';
        k += step; if (k >= frames) k = Math.floor(step / 2);
      };
      tick(); setTimeout(function () { d.classList.add('on'); }, 30);
      spI = setInterval(tick, 450);
    });
  }
  // بالشبكات الطويلة نفرّغ الصور البعيدة (أكثر من 3 شاشات) ونرجعها من نقرب، حتى ذاكرة التلفزيون ما تمتلي
  var trimT = 0;
  function trimImages() {
    var g = $('.grid', view); if (!g || g.children.length < 150) return;
    var H = view.clientHeight, far = H * 3;
    $$('.card img', g).forEach(function (im) {
      var r = im.getBoundingClientRect(), off = r.bottom < -far || r.top > H + far, src = im.getAttribute('src');
      if (off && src) { im.setAttribute('data-src', src); im.removeAttribute('src'); }
      else if (!off && !src && im.getAttribute('data-src')) im.setAttribute('src', im.getAttribute('data-src'));
    });
  }
  view.addEventListener('scroll', function () {
    if (!trimT) trimT = setTimeout(function () { trimT = 0; trimImages(); }, 400);
    // باللمس (التابلت) التحديد ما يتحرك ويا السكرول، فنحمّل الدفعة الجاية من نقرب لآخر الصفحة
    var g = $('.grid', view);
    if (g && g._more && view.scrollTop + view.clientHeight > view.scrollHeight - 1600) g._more();
  });
  function openDetails(nb, series) {
    var it = cache[nb];
    if (it && it.root) { nb = it.root; series = true; }
    go(function () { renderDetails(nb, series); });
  }
  function bindRetry() { var b = $('[data-retry]', view); if (b) { b.onclick = function () { current(); }; focus(b); } }
  function loading() { view.innerHTML = '<div class="msg">جاري التحميل…</div>'; }

  /* ---------- home ---------- */
  function renderHome() {
    var me = current; loading();
    var sl = function (l) { return l.map(slim); };
    var parts = [
      persisted('banner', function () { return SRC.banner().then(function (l) { return sl(l.slice(0, 12)); }); }),
      persisted('newly', function () { return SRC.newly().then(sl); }),
      persisted('groups2', function () { return SRC.groups().then(function (g) { return g.map(function (x) { return { id: x.id, title: x.title, items: sl(x.items) }; }); }); }),
      persisted('lm', function () { return SRC.list(1, 0).then(sl); }),
      persisted('ls', function () { return SRC.list(2, 0).then(sl); }),
      persisted('topm', function () { return SRC.topRated('movies').then(sl); }),
      persisted('tops', function () { return SRC.topRated('series').then(sl); })
    ].map(function (p) { return p.catch(function (e) { return e; }); });
    Promise.all(parts).then(function (r) {
      if (current !== me) return;
      [r[0], r[1], r[3], r[4], r[5], r[6]].forEach(function (l) { if (Array.isArray(l)) remember(l); });
      var topm = Array.isArray(r[5]) ? r[5] : [], tops = Array.isArray(r[6]) ? r[6] : [];
      if (Array.isArray(r[2])) r[2].forEach(function (g) { remember(g.items); });
      var banner = Array.isArray(r[0]) ? r[0].slice(0, 12) : [], newly = Array.isArray(r[1]) ? r[1] : [],
        groups = Array.isArray(r[2]) ? r[2] : [], lm = Array.isArray(r[3]) ? r[3] : [], ls = Array.isArray(r[4]) ? r[4] : [];
      if (!banner.length && !newly.length && !groups.length && !lm.length) { view.innerHTML = errorBox(r[1] || r[0]); bindRetry(); return; }
      var html = '';
      if (banner.length) {
        html += '<section class="hero"><div class="hero-bg" id="heroBg"></div><div id="heroVid"></div><div class="hero-info" id="heroInfo"></div></section>' +
          '<div class="strip"><div class="cards">' + banner.map(function (b, i) {
            return '<button class="f wide" data-i="' + i + '"><img loading="lazy" decoding="async" src="' + esc(host(b.img)) + '" onerror="__imgErr(this)"></button>';
          }).join('') + '</div></div>';
      }
      var ne = newEps(), neItems = Object.keys(ne).map(function (nb) { return cache[nb] || { nb: nb, title: ne[nb].title, series: true, cats: [] }; })
        .filter(function (x) { return x.img; });
      if (neItems.length) html += rowHTML('🔔 حلقات جديدة من مسلسلاتك', neItems);
      var cw = cwList();
      if (cw.length) html += rowHTML('تابع المشاهدة', cw.map(cwItem), 'continue');
      cwThumbs(me);
      html += '<div id="becRows"></div><div id="xRows"></div>';
      if (loggedIn()) html += '<div id="accRows"></div>';
      if (newly.length) html += rowHTML('الإصدارات الجديدة', newly, LOAD.newly);
      html += '<div id="arRows"></div>';
      if (tmOn()) html += studiosRow();   // شريط ثابت: ما يجيب شي لحد ما تختار مجموعة
      if (topm.length) html += rowHTML('🔥 الأفلام الأعلى تقييماً هذا الموسم', topm, LOAD.top('movies'));
      if (tops.length) html += rowHTML('🔥 المسلسلات الأعلى تقييماً هذا الموسم', tops, LOAD.top('series'));
      groups.forEach(function (g) { html += rowHTML(g.title, g.items, g.id ? LOAD.group(g.id) : null); });
      if (lm.length) html += rowHTML('أحدث الأفلام', lm, 'movies');
      if (ls.length) html += rowHTML('أحدث المسلسلات', ls, 'series');
      view.innerHTML = html + '<div style="height:80px"></div>';
      bindCards(); bindStudioTiles(view); lazyRows(view); hudPageAt = performance.now();
      if (window.__homeReady) window.__homeReady();
      becauseRows($('#becRows'), me);
      arabicRows($('#arRows'), me);
      extraHomeRows($('#xRows'), me);
      if (loggedIn()) {
        Promise.all([accContinue().catch(function () { return []; }), accList(KIND.watchlist).catch(function () { return []; }), accList(KIND.favorites).catch(function () { return []; })]).then(function (a) {
          var box = $('#accRows'); if (!box || current !== me) return;
          whenIdle(function () { if (current !== me) return; box.innerHTML = rowHTML('☁️ تابع المشاهدة من حسابك', a[0]) + rowHTML('☁️ المشاهدة لاحقاً', a[1]) + rowHTML('☁️ المفضلة', a[2]); bindCards(box); });
        });
      }
      if (banner.length) {
        var setHero = function (i) {
          var b = banner[i]; hudMark('تبديل الإعلان');
          stripCur(i);
          heroImg(host(b.img));
          var hi = $('#heroInfo'); if (!hi) return;
          if (!$('#heroPlay', hi)) {
            hi.innerHTML = '<div class="hero-tag">الإصدارات الجديدة</div><div class="hero-title"></div><div class="hero-meta"></div><div class="hero-desc"></div>' +
              '<div class="hero-acts"><button class="f btn" id="heroPlay">▶ شاهد الآن</button><button class="f btn alt" id="heroInfoBtn">التفاصيل</button></div>';
          }
          $('.hero-title', hi).textContent = b.title || '';
          $('.hero-meta', hi).innerHTML = (b.stars ? '<span class="imdb"><b>IMDb</b>' + esc(b.stars) + '</span>' : '') +
            (b.year ? '<span>' + esc(b.year) + '</span>' : '') + (b.cats.length ? '<span>' + esc(b.cats.slice(0, 3).join('، ')) + '</span>' : '');
          $('.hero-desc', hi).textContent = b.desc || '';
          $('#heroPlay').onclick = function () { if (b.series || b.root) openDetails(b.nb, true); else play(b, resumePos(b.nb)); };
          $('#heroInfoBtn').onclick = function () { openDetails(b.nb, b.series); };
          schedulePreview(b, $('#heroVid'), 4000);
        };
        var wides = $$('.strip .wide'), curW = -1;
        var stripCur = function (i) { if (curW === i) return; if (wides[curW]) wides[curW].classList.remove('cur'); if (wides[i]) wides[i].classList.add('cur'); curW = i; };
        // صورة الإعلان: نفكها بالخلفية (decode) وبعدين نبدلها، حتى ما توكف الشاشة وقت الرسم
        var heroTok = 0, heroImg = function (url) {
          var tok = ++heroTok, bg = $('#heroBg'); if (!bg) return;
          var im = new Image(); im.decoding = 'async'; im.alt = '';
          var put = function () { if (tok !== heroTok || !document.body.contains(bg)) return; hudMark('صورة الإعلان'); bg.innerHTML = ''; bg.appendChild(im); };
          im.onerror = function () {};
          im.src = url;
          if (im.decode) im.decode().then(put, function () {}); else im.onload = put;
        };
        wides.forEach(function (w) {
          var i = +w.getAttribute('data-i');
          // صورة الخلفية بحجم الشاشة ثقيلة على التلفزيون: الإطار يتحرك فوري، والصورة بعد ما توكف 350ms
          w._onFocus = function () {
            stripCur(i); stopPreview();   // الفيديو الصغير ورا الشريط يثقل كل ضغطة: نوقفه فوراً
            clearTimeout(heroSetT); heroSetT = setTimeout(function () { if (document.activeElement === w) setHero(i); }, 450);
          };
          w.onclick = function () { clearTimeout(heroT); openDetails(banner[i].nb, banner[i].series); };
        });
        setHero(0);
        focus($('#heroPlay'));
      } else focus($('.card', view));
    });
  }
  // تابع المشاهدة القديم محفوظ بالصورة الكاملة بس: نجيب الصورة الصغيرة لكل واحد بالخلفية (وحدة وحدة، وقت ما تضغط)
  function cwThumbs(me) {
    var todo = cwList().filter(function (x) { return (!x.thumb && !x.noThumb) || !x.img; }).slice(0, 24), k = 0;
    if (!todo.length) return;
    function next() {
      if (current !== me || k >= todo.length) return;
      if (Date.now() - keyAt < 900) { setTimeout(next, 1200); return; }
      var x = todo[k++];
      api('allVideoInfo/id/' + x.nb, 60 * 60e3).then(function (r) {
        var o = norm(Array.isArray(r) ? r[0] : r), th = o && o.thumb && o.thumb !== o.img ? o.thumb : '';
        var l = cwList(); l.forEach(function (y) { if (y.nb === x.nb) { if (th) y.thumb = th; else y.noThumb = 1; if (!y.img && o && o.img) y.img = o.img; } }); store('cw', l);
        // كرت انحفظ بلا صورة: نحط الصورة بمكانه هسه بدون ما ننتظر فتحة الصفحة الجاية
        if (o && (th || o.img)) $$('.card[data-nb="' + x.nb + '"] .poster img', view).forEach(function (im) { if (!im.getAttribute('src') || im.style.visibility === 'hidden') { im.style.visibility = ''; im.removeAttribute('data-alt'); im.src = host(th || o.img); } });
      }).catch(function () {}).then(function () { setTimeout(next, 1500); });
    }
    setTimeout(next, 4000);
  }
  function cwItem(x) {
    // الصورة الصغيرة (thumb): قبل چانت تنحفظ بس الصورة الكاملة، وهي ثقيلة كلش على التلفزيون
    if (!x.thumb && cache[x.nb] && cache[x.nb].thumb && cache[x.nb].thumb !== x.img) {   // نصلّح القديم بالمخزن (مرة وحدة)
      var l = cwList(); l.forEach(function (y) { if (y.nb === x.nb) y.thumb = cache[x.nb].thumb; }); store('cw', l);
    }
    var it = { nb: x.nb, title: x.title, img: x.img, thumb: x.thumb || (cache[x.nb] && cache[x.nb].thumb) || '', year: x.year, stars: x.stars, cats: x.cats || [], series: x.series };
    cache[x.nb] = cache[x.nb] || it;
    return it;
  }
  function resumePos(nb) { var p = store('pos:' + nb); return p > 1 ? p : 0; }

  /* ---------- grids ---------- */
  function gridInto(box, loader, first) {
    var me = current, page = 0, busy = false, done = false, had = {}, dupPages = 0;
    box.innerHTML = '<div class="msg grid-wait" style="margin-top:60px">⏳ جاري التحميل…</div>';
    function more() {
      if (busy || done) return;
      busy = true;
      loader(page).then(function (items) {
        // حتى لو طلعنا من الصفحة نكمل نضيف للشبكة (ممكن تكون محفوظة ونرجعلها)
        var rawN = items.length; items = kidsFilter(items);
        // نشيل المكرر: إذا نزلت أعمال جديدة وانت تتصفح، الصفحات تتزحلق ويرجع نفس العمل
        items = items.filter(function (x) { if (had[x.nb]) return false; had[x.nb] = 1; return true; });
        if (!items.length && rawN) { busy = false; page++; if (++dupPages > 8) { done = true; return; } more(); return; }
        dupPages = 0;
        busy = false; page++;
        var w = $('.grid-wait', box); if (w) w.remove();
        if (!items.length) { done = true; if (!box.children.length) box.innerHTML = '<div class="msg" style="margin-top:60px">ماكو نتائج</div>'; return; }
        var wasEmpty = !box.children.length;
        box.insertAdjacentHTML('beforeend', items.map(function (x) { return cardHTML(x); }).join(''));
        bindCards(box);
        if (wasEmpty && first && current === me) focus($('.card', box));
        // إذا النتائج ما مالية الشاشة نجيب الدفعة الجاية بروحنا
        if (box.children.length < 18 && document.body.contains(box)) setTimeout(more, 50);
      }).catch(function (e) {
        busy = false;
        var w2 = $('.grid-wait', box); if (w2) w2.remove();
        if (!box.children.length) { box.innerHTML = errorBox(e); bindRetry(); } else toast('تعذر تحميل المزيد');
      });
    }
    box._more = more; more();
  }
  var SORTS = [['added', 'الأحدث إضافة'], ['year_desc', 'الأحدث سنة'], ['year_asc', 'الأقدم سنة'], ['title', 'أبجدي'], ['stars', 'الأعلى تقييم IMDb']];
  // سنة وحدة بالضبط (مو مدى)
  var YEARS = (function () {
    var l = [['', 'كل السنوات']], y = new Date().getFullYear();
    if (y < 2026) y = 2026;
    for (; y >= 1950; y--) l.push([String(y), String(y)]);
    l.push(['1900,1949', 'قبل 1950']);
    return l;
  })();
  var STARS = [['', 'أي تقييم'], ['5', '+5'], ['6', '+6'], ['7', '+7'], ['8', '+8']];
  // أرقام اللغات حسب سينمانا (categoryLangFreqVideo)
  var EURO = '12,13,24,26,35,36,38,39,40,43,48,56,65,84,86,97';
  var LANGS = [['', 'كل اللغات'], ['9', 'عربي'], ['22', 'ياباني'], ['23', 'كوري'], ['7', 'أمريكي / إنجليزي'], [EURO, 'أوروبي'],
    ['14', 'إسباني'], ['11', 'فرنسي'], ['25', 'تركي'], ['10', 'هندي'], ['21,52', 'صيني']];
  var ANIM_LANGS = ['9', '7', EURO, '23', '14', '11', '25', '10', '21,52'].join(',');   // كل اللغات المعروفة عدا الياباني
  var DUBS = [['', 'الكل'], ['dub', '🗣️ مدبلج'], ['sub', '💬 مترجم']];
  // مدبلج؟ إذا مكتوب (أو عربي)، وإذا سينمانا عطتنا حقول الترجمة وهي فارغة (طلب المستخدم: اللي ماله ترجمة = مدبلج)
  function isDubbed(it) {
    if (speaksArabic(it)) return true;
    var r = (it && it.raw) || {};
    if ('arTranslationFilePath' in r || 'enTranslationFilePath' in r || 'translations' in r) return !collectSubs(r).length;
    return false;
  }
  // صوته عربي؟ (لغة سينمانا 9، أو مكتوب مدبلج)
  function arabicAudio(it) {
    var r = (it && it.raw) || {};
    if (/مدبلج|دبلجة|dubbed/i.test([it.title, it.en, r.other_title, r.ar_title, r.en_title].join(' '))) return true;
    var lang = String(r.langNb || r.language_id || r.language || '').toLowerCase();
    if (lang === '9' || lang === 'ar') return true;
    var vl = r.videoLanguages; return !!(vl && /عرب|arab/i.test(String(vl.ar_title || '') + String(vl.en_title || '')));
  }
  function arabCat(it) {
    var r = (it && it.raw) || {};
    return (it.cats || []).concat((r.categories || []).map(function (c) { return c.ar_title || ''; }))
      .some(function (c) { return /عربي|خليجي|مصري|عراقي|سوري|شامي|لبناني|مسرح|كويتي|سعودي|اردني|أردني|مغربي|تونسي|جزائري|فلسطيني|إماراتي|اماراتي|بحريني|قطري|عماني|يمني|سوداني|ليبي/.test(c); });
  }
  // مدبلج (صارم): مكتوب مدبلج بالعنوان أو التصنيف، أو صوته عربي وأصله أكيد مو عربي (TMDB original_language، أو رسوم/أنمي).
  // اللي ما نعرف أصله ما ينحسب (قبل چان ينحسب، فطلعت أفلام عربية أصلية)
  function dubForeign(it) {
    var r = (it && it.raw) || {};
    var cats = (it.cats || []).concat((r.categories || []).map(function (c) { return (c.ar_title || '') + ' ' + (c.en_title || ''); }));
    if (/مدبلج|دبلجة|dubbed/i.test([it.title, it.en, r.other_title, r.ar_title, r.en_title].join(' ')) || cats.some(function (c) { return /مدبلج|دبلج|dubbed/i.test(c); })) return true;
    if (!arabicAudio(it)) return false;
    if (arabCat(it)) return false;
    var tr = tmRec(it); if (tr && tr.ol) return tr.ol !== 'ar';
    return cats.some(function (c) { return /رسوم|انمي|أنمي|كرتون|Animation|Anime/i.test(c); });
  }
  function labelOf(list, v) { for (var i = 0; i < list.length; i++) if (String(list[i][0]) === String(v || '')) return list[i][1]; return list[0][1]; }
  function yearParam(y) { return !y ? '1900,2100' : (y.indexOf(',') > 0 ? y : y + ',' + y); }
  function yearOk(x, y) {
    if (!y) return true;
    var v = +x.year || 0, r = yearParam(y).split(',');
    return v >= +r[0] && v <= +r[1];
  }
  // نافذة اختيار صغيرة (للفلاتر)
  function pick(title, list, cur, cb, back, cls) {
    var box = $('#pick');
    box.innerHTML = '<div class="pick-in"><h3>' + esc(title) + '</h3><div class="pick-list' + (cls ? ' ' + cls : '') + '">' + list.map(function (o, i) {
      return '<button class="f' + (String(o[0]) === String(cur || '') ? ' on' : '') + '" data-i="' + i + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div></div>';
    box.hidden = false;
    box._close = function () { box.hidden = true; if (back) focus(back); };
    $$('button', box).forEach(function (b) { b.onclick = function () { var o = list[+b.getAttribute('data-i')]; box.hidden = true; cb(o[0]); }; });
    var on = $('button.on', box) || $('button', box);
    focus(on);
    try { on.scrollIntoView({ block: 'center' }); } catch (e) {}
  }
  function sortItems(items, sort) {
    var by = {
      added: function (a, b) { return (+b.nb || 0) - (+a.nb || 0); },
      year_desc: function (a, b) { return (+b.year || 0) - (+a.year || 0); },
      year_asc: function (a, b) { return (+a.year || 9999) - (+b.year || 9999); },
      title: function (a, b) { return String(a.title).localeCompare(String(b.title), 'ar'); },
      stars: function (a, b) { return (+b.stars || 0) - (+a.stars || 0); }
    }[sort];
    return by ? items.slice().sort(by) : items;
  }
  // تشغيل وعود بعدد محدود بنفس الوقت حتى ما نضغط على السيرفر
  function pool(tasks, n) {
    var out = new Array(tasks.length), i = 0;
    function worker() {
      if (i >= tasks.length) return Promise.resolve();
      var k = i++;
      return tasks[k]().then(function (r) { out[k] = r; }, function () { out[k] = []; }).then(worker);
    }
    var ws = []; for (var j = 0; j < Math.min(n, tasks.length); j++) ws.push(worker());
    return Promise.all(ws).then(function () { return out; });
  }
  SRC.langFreq = function () { return api('categoryLangFreqVideo', 6 * 3600e3).then(asList); };
  // محمّل حسب اللغة: سينمانا تفلتر اللغة بس داخل تصنيف، فنجمع كل التصنيفات الي بيها هاللغة
  function langLoader(kind, langs, cat, f) {
    var ids = String(langs).split(','), seen = {}, cursor = 0, pairs = null;
    var fk = kind === 2 ? 'langFreqSeries' : 'langFreq';
    function getPairs() {
      if (pairs) return Promise.resolve(pairs);
      return SRC.langFreq().catch(function () { return []; }).then(function (fr) {
        pairs = [];
        fr.forEach(function (c) {
          if (cat && String(c.nb) !== String(cat)) return;
          (c.langArray || []).forEach(function (l) {
            var n = parseInt(l[fk], 10) || 0;
            if (n > 0 && ids.indexOf(String(l.langNb)) >= 0) pairs.push({ cat: String(c.nb), lang: String(l.langNb), n: n });
          });
        });
        // إذا ما لكينا أرقام (أو التصنيف مو بالقائمة) نجرب مباشرة
        if (!pairs.length && cat) ids.forEach(function (l) { pairs.push({ cat: String(cat), lang: l, n: 1e6 }); });
        pairs.sort(function (a, b) { return b.n - a.n; });
        return pairs;
      });
    }
    function round() {
      var off = 30 * cursor++, live = pairs.filter(function (p) { return p.n > off; });
      if (!live.length) return Promise.resolve(null);
      return pool(live.map(function (p) {
        return function () {
          return api('videosByCategoryAndLanguage?' + qs({ category_id: p.cat, language_id: p.lang, videoKind: kind, orderby: 'desc', level: 0, offset: off }), 20 * 60e3)
            .then(function (d) { var l = mapList(d, kind === 2); if (l.length < 30) p.n = 0; l.forEach(function (x) { if (x.raw && x.raw.langNb == null) x.raw.langNb = p.lang; }); return l; });   // نعرف لغته (عربي = مدبلج للكرتون)
        };
      }), 8).then(function (r) {
        var out = [];
        r.forEach(function (l) { (l || []).forEach(function (x) {
          if (seen[x.nb]) return; seen[x.nb] = 1;
          if (yearOk(x, f.year) && (!f.star || !x.stars || +x.stars >= +f.star)) out.push(x);
        }); });
        return out;
      });
    }
    return function () {
      return getPairs().then(function loop() {
        return round().then(function (out) {
          if (out === null) return [];
          if (!out.length) return loop();
          return sortItems(out, f.sort);
        });
      });
    };
  }
  function yearLabel(v) {
    if (!v) return 'كل السنوات';
    if (v === '1900,1949') return 'قبل 1950';
    var r = String(v).split(',');
    return r.length < 2 || r[0] === r[1] ? r[0] : r[0] + ' – ' + r[1];
  }
  // اختيار السنة: سنة وحدة أو من سنة إلى سنة
  function pickYear(cur, cb, back) {
    var box = $('#pick'), range = String(cur || '').indexOf(',') > 0 && cur !== '1900,1949', first = null;
    var r = range ? String(cur).split(',') : null;
    function draw() {
      var head = range ? (first == null ? 'اختار سنة البداية' : 'من ' + first + ' … هسه اختار سنة النهاية') : 'اختار السنة';
      box.innerHTML = '<div class="pick-in"><h3>' + head + '</h3>' +
        '<div class="chips ymode"><button class="f chip' + (range ? '' : ' on') + '" data-m="one">سنة وحدة</button>' +
        '<button class="f chip' + (range ? ' on' : '') + '" data-m="range">من سنة إلى سنة</button></div>' +
        '<div class="pick-list yrs">' + YEARS.map(function (o, i) {
          var y = +o[0], on;
          if (range) on = first != null ? y === first : (r && y >= +r[0] && y <= +r[1] && o[0].indexOf(',') < 0 && o[0] !== '');
          else on = String(o[0]) === String(cur || '');
          if (range && (o[0] === '' || o[0].indexOf(',') > 0)) return '';
          return '<button class="f' + (on ? ' on' : '') + (range && first != null && y === first ? ' from' : '') + '" data-v="' + o[0] + '">' + esc(o[1]) + '</button>';
        }).join('') + '</div></div>';
      $$('.ymode .chip', box).forEach(function (b) {
        b.onclick = function () { range = b.getAttribute('data-m') === 'range'; first = null; r = null; draw(); focus($('.ymode .chip.on', box)); };
      });
      $$('.pick-list button', box).forEach(function (b) {
        b.onclick = function () {
          var v = b.getAttribute('data-v');
          if (!range) { box.hidden = true; cb(v); return; }
          if (first == null) { first = +v; draw(); focus($('.pick-list button.from', box)); return; }
          var a = Math.min(first, +v), z = Math.max(first, +v);
          box.hidden = true; cb(a === z ? String(a) : a + ',' + z);
        };
      });
    }
    draw();
    box.hidden = false;
    box._close = function () {
      if (range && first != null) { first = null; draw(); focus($('.pick-list button', box)); return; }
      box.hidden = true; if (back) focus(back);
    };
    var on = $('.pick-list button.on', box) || $('.pick-list button', box);
    focus(on); try { on.scrollIntoView({ block: 'center' }); } catch (e) {}
  }
  // اختيار أكثر من تصنيف
  function pickCats(list, sel, modeV, cb, back) {
    var box = $('#pick'), chosen = sel.slice(), m = modeV || 'all';
    function done() { box.hidden = true; cb(chosen, m); }
    function draw(keep) {
      box.innerHTML = '<div class="pick-in"><h3>التصنيف <small>(اختار واحد أو أكثر)</small></h3>' +
        '<div class="chips ymode"><button class="f chip' + (m === 'all' ? ' on' : '') + '" data-m="all">كلهن سوا (مثلاً أكشن + كوميدي)</button>' +
        '<button class="f chip' + (m === 'any' ? ' on' : '') + '" data-m="any">أي واحد منهن</button></div>' +
        '<div class="pick-list">' + list.map(function (o) {
          var on = chosen.indexOf(o[0]) >= 0;
          return '<button class="f' + (on ? ' on' : '') + '" data-v="' + o[0] + '">' + (on ? '✓ ' : '') + esc(o[1]) + '</button>';
        }).join('') + '</div><div class="chips pick-ok"><button class="f chip on" data-x="ok">✓ تم' + (chosen.length ? ' (' + chosen.length + ')' : '') + '</button>' +
        '<button class="f chip" data-x="clr">الكل (بدون تصنيف)</button></div></div>';
      $$('.ymode .chip', box).forEach(function (b) { b.onclick = function () { m = b.getAttribute('data-m'); draw('.ymode .chip[data-m="' + m + '"]'); }; });
      $$('.pick-list button', box).forEach(function (b) {
        b.onclick = function () {
          var v = b.getAttribute('data-v'), i = chosen.indexOf(v);
          if (i >= 0) chosen.splice(i, 1); else chosen.push(v);
          draw('.pick-list button[data-v="' + v + '"]');
        };
      });
      $('.pick-ok [data-x="ok"]', box).onclick = done;
      $('.pick-ok [data-x="clr"]', box).onclick = function () { chosen = []; done(); };
      if (keep) focus($(keep, box));
    }
    draw();
    box.hidden = false;
    box._close = done;   // زر الرجوع يحفظ الاختيار
    focus($('.pick-list button.on', box) || $('.pick-list button', box));
  }
  function normAr(s) { return String(s || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, '').toLowerCase(); }
  SRC.catNamesEn = function () {
    if (SRC._catsEn) return Promise.resolve(SRC._catsEn);
    return api('mainCategories?lang=en', 6 * 3600e3).then(function (d) { var m = {}; asList(d).forEach(function (c) { m[String(c.nb)] = c.title; }); SRC._catsEn = m; return m; }).catch(function () { return {}; });
  };
  var TM_BY_EN = { action: [28, 10759], comedy: [35], horror: [27], drama: [18], romance: [10749], 'science fiction': [878, 10765], 'sci-fi': [878, 10765],
    thriller: [53], mystery: [9648], adventure: [12, 10759], animation: [16], crime: [80], family: [10751], fantasy: [14, 10765], history: [36],
    war: [10752, 10768], documentary: [99], music: [10402], musical: [10402], western: [37] };
  function hasCats(x) { return !!(((x.raw && x.raw.categories) || []).length || (x.cats || []).length); }
  // يتأكد إن العمل من ضمن التصنيفات المطلوبة (كلهن، أو any=أي واحد). العمل اللي ما بيه معلومات تصنيف يعدّي
  function catPred(ids, en, ar, any) {
    var need = ids.map(function (id) { return { id: String(id), en: (en[id] || '').toLowerCase(), ar: normAr(ar[id]) }; });
    return function (x) {
      if (!need.length) return true;
      if (!hasCats(x)) {
        // سينمانا ما عطت تصنيف لهالعمل: نشوف تصنيف TMDB إذا نعرفه
        var tr = tmRec(x); if (!tr || tr.lite || !(tr.g || []).length) return true;
        var tg = function (n) { var ids = TM_BY_EN[n.en] || []; return !ids.length || ids.some(function (g) { return tr.g.indexOf(g) >= 0; }); };
        return any ? need.some(tg) : need.every(tg);
      }
      var rc = (x.raw && x.raw.categories) || [];
      var nbs = rc.map(function (c) { return String(c.nb || c.id || c.category_id || ''); });
      var ens = rc.map(function (c) { return String(c.en_title || '').toLowerCase(); });
      var ars = rc.map(function (c) { return normAr(c.ar_title); }).concat((x.cats || []).map(normAr));
      var has = function (n) { return nbs.indexOf(n.id) >= 0 || (n.en && ens.indexOf(n.en) >= 0) || (n.ar && ars.indexOf(n.ar) >= 0); };
      return any ? need.some(has) : need.every(has);
    };
  }
  // يلف على محمّل صفحات ويشيل اللي مو من التصنيف. إذا السيرفر رجّع قائمة عامة (ولا وحدة من التصنيف) نعتبر التصنيف خلص
  // يلف على محمّل صفحات ويشيل اللي مو من التصنيف. إذا السيرفر بطّل يرجّع أعمال التصنيف (قائمة عامة)
  // ننتقل لمحمّل احتياطي (البحث المتقدم بالتصنيف) بدل ما نوقف، حتى التصفح يكمل لآخر التصنيف
  function verified(loader, cp, pred, fallback) {
    var cur = 0, fcur = 0, ended = false, fb = false;
    return function () {
      return (function step(tries) {
        if (ended) return Promise.resolve([]);
        var useFb = fb;
        return (useFb ? fallback(fcur++) : loader(cur++)).then(function (l) {
          var switchOrEnd = function () { if (!fb && fallback) { fb = true; return step(0); } ended = true; return []; };
          if (!l || !l.length) return switchOrEnd();
          var known = 0, inCat = 0, ok = l.filter(function (x) { if (hasCats(x)) { known++; if (cp(x)) inCat++; } return cp(x) && pred(x); });
          if (!useFb && known >= 8 && !inCat) return switchOrEnd();
          if (ok.length) return ok;
          return tries >= 15 ? switchOrEnd() : step(tries + 1);
        });
      })(0);
    };
  }
  // نجمع كل النتائج ونرتبها مرة وحدة (للترتيب الصحيح على الكل)، وبعدين نعرضها 30 30
  function collectAll(loader, cap, pred, sort) {
    var all = null;
    function load() {
      var out = [], seen = {};
      return (function step(n) {
        return loader(n).then(function (l) {
          if (!l || !l.length) return out;
          l.forEach(function (x) { if (!seen[x.nb]) { seen[x.nb] = 1; if (pred(x)) out.push(x); } });
          if (out.length >= cap) { toast('رتّبت أول ' + cap + ' عمل — ضيّق الفلاتر (سنة/تصنيف) حتى يشمل الترتيب الكل', 5000); return out; }
          return step(n + 1);
        });
      })(0);
    }
    return function (p) {
      all = all || load().then(function (l) { return sortItems(l, sort); });
      return all.then(function (l) { return l.slice(p * 30, p * 30 + 30); });
    };
  }
  // ترتيب السنة الصحيح: نمشي سنة سنة (الأقدم أو الأحدث) ونجيب كل صفحات السنة قبل ما ننتقل للي بعدها
  function yearWalk(o) {
    var type = o.kind === 2 ? 'series' : 'movies', buckets = [], seen = {}, bi = 0, pending = {}, chain = Promise.resolve();
    if (o.lo < 1950) buckets.push(o.lo + ',' + Math.min(1949, o.hi));
    for (var y = Math.max(o.lo, 1950); y <= o.hi; y++) buckets.push(y + ',' + y);
    if (o.dir === 'desc') buckets.reverse();
    var cmp = function (a, b) {
      var d = o.dir === 'desc' ? (+b.year || 0) - (+a.year || 0) : (+a.year || 9999) - (+b.year || 9999);
      return d || (+b.stars || 0) - (+a.stars || 0);
    };
    function fetchBucket(b) {
      return pool(o.cats.map(function (c) {
        return function () {
          var all = [];
          return (function pg(p) {
            var q = { level: 0, videoTitle: '', staffTitle: '', year: b, page: p, type: type };
            if (o.star) q.star = o.star;
            if (c) q.category_id = c;
            return api('AdvancedSearch?' + qs(q), 30 * 60e3).then(function (d) { return mapList(d, o.kind === 2); }).catch(function () { return []; })
              .then(function (l) { all = all.concat(l); return l.length >= 12 && p < 60 ? pg(p + 1) : all; });
          })(0);
        };
      }), 3).then(function (rs) {
        var out = [];
        rs.forEach(function (l) { (l || []).forEach(function (x) { if (!seen[x.nb]) { seen[x.nb] = 1; if (o.pred(x)) out.push(x); } }); });
        return out.sort(cmp);
      });
    }
    function get(i) { return pending[i] || (pending[i] = fetchBucket(buckets[i])); }
    function next() {
      var out = [];
      return (function step() {
        if (bi >= buckets.length) return Promise.resolve(out);
        for (var k = 1; k <= 3 && bi + k < buckets.length; k++) get(bi + k);   // نسبق بـ 3 سنين حتى السنين الفارغة تعدّي بسرعة
        var i = bi;
        return get(i).then(function (l) { delete pending[i]; bi = i + 1; out = out.concat(l); return out.length >= 24 ? out : step(); });
      })();
    }
    // الطلبات لازم تمشي وحدة ورا الثانية حتى الترتيب يبقى صحيح
    return function () { var p = chain.then(next); chain = p.catch(function () {}); return p; };
  }
  // يضمن إن كل دفعة بيها عدد كافي حتى تمتلي الشاشة
  function fill(loader, min) {
    var cur = 0, ended = false, seen = {};
    return function () {
      var out = [], rounds = 0;
      return (function step() {
        if (ended) return Promise.resolve(out);
        return loader(cur++).then(function (l) {
          if (!l || !l.length) ended = true;
          else l.forEach(function (x) { if (!seen[x.nb]) { seen[x.nb] = 1; out.push(x); } });
          if (ended || out.length >= min || ++rounds >= 8) return out;
          return step();
        });
      })();
    };
  }
  function merged(loaders, sort) {
    var seen = {}, dead = loaders.map(function () { return false; });
    return function (p) {
      return Promise.all(loaders.map(function (l, i) { return dead[i] ? [] : l(p).catch(function () { return []; }); })).then(function (rs) {
        var out = [];
        rs.forEach(function (l, i) { if (!l.length) dead[i] = true; l.forEach(function (x) { if (!seen[x.nb]) { seen[x.nb] = 1; out.push(x); } }); });
        return sortItems(out, sort);
      });
    };
  }
  function catTotal(fr, id, kind) {
    var c = fr.filter(function (x) { return String(x.nb) === String(id); })[0], n = 0;
    if (c) (c.langArray || []).forEach(function (l) { n += parseInt(l[kind === 2 ? 'langFreqSeries' : 'langFreq'], 10) || 0; });
    return c ? n : 1e9;
  }
  // صفحة الأفلام / المسلسلات / الانمي ويا الفلاتر
  // kmode (قسم الأطفال): 'anim' أنيميشن (كل اللغات عدا الياباني) أو 'anime' أنمي (ياباني)، والاثنين من تصنيف الرسوم المتحركة
  function renderBrowse(kind, title, f, anime, kmode) {
    if (kmode) anime = true;
    var key = 'filter:' + (kmode ? 'kids' + kmode + kind : anime ? 'anime' + kind : kind);
    f = f || store(key) || {};
    var defLang = kmode === 'anim' ? ANIM_LANGS : anime ? '22' : '';
    var dub = f.dub || '';
    var catsSel = Array.isArray(f.cat) ? f.cat.slice() : (f.cat ? [String(f.cat)] : []);
    f = { cat: anime ? [] : catsSel, cmode: f.cmode || 'all', lang: f.lang == null ? defLang : f.lang, year: f.year || '', star: f.star || '', sort: f.sort || 'added' };
    var me = current, type = kind === 2 ? 'series' : 'movies';
    f.dub = dub;
    // مدبلج (مو الأطفال): نجيب الأعمال بالصوت العربي (لغة 9) ونشيل العربية الأصلية
    var loadLang = !kmode && f.dub === 'dub' ? '9' : f.lang;
    var active = f.cat.length || f.lang !== defLang || f.year || f.star || f.sort !== 'added' || f.dub;
    view.innerHTML = '<div class="page"><div class="page-head"><div class="page-title">' + esc(title) + '</div><div class="fbar">' +
      (kmode ? '<button class="f chip' + (kmode === 'anim' ? ' on' : '') + '" data-km="anim">🎈 أنيميشن</button><button class="f chip' + (kmode === 'anime' ? ' on' : '') + '" data-km="anime">🗾 أنمي</button>' : '') +
      (anime ? '<button class="f chip' + (kind === 2 ? ' on' : '') + '" data-k="2">مسلسلات</button><button class="f chip' + (kind === 1 ? ' on' : '') + '" data-k="1">أفلام</button>' : '') +
      (anime ? '' : '<button class="f fbtn" data-f="cat"><span>التصنيف</span><b id="fv-cat">' + (f.cat.length ? '…' : 'الكل') + '</b></button>') +
      (kmode ? '' : '<button class="f fbtn" data-f="lang"><span>اللغة</span><b>' + esc(labelOf(LANGS, f.lang)) + '</b></button>') +
      '<button class="f fbtn" data-f="dub"><span>الصوت</span><b>' + esc(labelOf(DUBS, f.dub)) + '</b></button>' +
      '<button class="f fbtn" data-f="year"><span>السنة</span><b>' + esc(yearLabel(f.year)) + '</b></button>' +
      '<button class="f fbtn" data-f="star"><span>IMDb</span><b>' + esc(labelOf(STARS, f.star)) + '</b></button>' +
      '<button class="f fbtn" data-f="sort"><span>الترتيب</span><b>' + esc(labelOf(SORTS, f.sort)) + '</b></button>' +
      (active ? '<button class="f fbtn reset" data-f="reset">✕ مسح الفلاتر</button>' : '') + '</div></div><div class="grid" id="g"></div></div>';
    var cats = [], arNames = {};
    var catsReady = anime ? Promise.resolve() : SRC.categories().then(function (c) {
      cats = c.map(function (x) { arNames[String(x.nb)] = x.title; return [String(x.nb), x.title]; });
      if (current === me && $('#fv-cat')) {
        var names = f.cat.map(function (id) { return arNames[id] || id; });
        $('#fv-cat').textContent = !names.length ? 'الكل' : names.length <= 2 ? names.join(f.cmode === 'any' ? ' أو ' : ' + ') : names.slice(0, 2).join('، ') + ' +' + (names.length - 2);
      }
    }).catch(function () {});
    function again(k2, focusSel) {
      current = function () { renderBrowse(k2, title, null, anime, kmode); }; current();
      focus($(focusSel, view) || $('.fbtn', view));
    }
    var apply = function (k, v, v2) {
      if (k === 'reset') f = { cat: [], cmode: 'all', lang: defLang, year: '', star: '', sort: 'added', dub: '' };
      else if (k === 'cat') { f.cat = v; f.cmode = v2; }
      else f[k] = v;
      store(key, f);
      again(kind, '.fbtn[data-f="' + (k === 'reset' ? (kmode ? 'year' : 'lang') : k) + '"]');
    };
    $$('.fbar .chip[data-k]', view).forEach(function (b) {
      b.onclick = function () { again(+b.getAttribute('data-k'), '.fbar .chip[data-k].on'); };
    });
    $$('.fbar .chip[data-km]', view).forEach(function (b) {
      b.onclick = function () {
        var km = b.getAttribute('data-km');
        current = function () { renderBrowse(kind, km === 'anime' ? 'أنمي' : 'أنيميشن', null, true, km); }; current();
        focus($('.fbar .chip[data-km="' + km + '"]', view));
      };
    });
    $$('.fbtn', view).forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-f');
        if (k === 'reset') return apply('reset');
        if (k === 'cat') return catsReady.then(function () { pickCats(cats, f.cat, f.cmode, function (sel, m) { apply('cat', sel, m); }, b); });
        if (k === 'year') return pickYear(f.year, function (v) { apply('year', v); }, b);
        var list = { lang: LANGS, star: STARS, sort: SORTS, dub: DUBS }[k];
        var name = { lang: 'اللغة / البلد', star: 'تقييم IMDb', sort: 'الترتيب', dub: 'مدبلج أو مترجم' }[k];
        pick(name, list, f[k], function (v) { apply(k, v); }, b);
      };
    });
    var starOk = function (x) {
      return yearOk(x, f.year) && (!f.star || !x.stars || +x.stars >= +f.star) &&
        (!f.dub || (kmode ? (f.dub === 'dub') === isDubbed(x) : f.dub === 'dub' ? dubForeign(x) : !arabicAudio(x))) && (!isKids() || kidsOk(x));
    };
    var yearSort = f.sort === 'year_asc' || f.sort === 'year_desc';
    // محمّل لتصنيف واحد (أو بدون تصنيف) — الترتيب الحقيقي يصير بعدين على الكل
    function oneLoader(catId) {
      if (loadLang) return langLoader(kind, loadLang, catId, f);
      if (!f.year && !f.star && f.sort === 'added' && !anime) return function (p) {
        // أول صفحة بدون فلاتر: نفس كاش الرئيسية، فتنفتح فوراً وتتحدث بالخلفية
        if (!p && !catId) return persisted(kind === 2 ? 'ls' : 'lm', function () { return SRC.list(kind, 0).then(function (l) { return l.map(slim); }); }).then(remember);
        return SRC.list(kind, p, catId);
      };
      var seen = {};
      return function (batch) {
        var reqs = [0, 1, 2, 3, 4].map(function (i) {
          var o = { level: 0, videoTitle: '', staffTitle: '', year: yearParam(f.year), page: batch * 5 + i, type: type };
          if (f.star) o.star = f.star;
          if (catId) o.category_id = catId;
          return api('AdvancedSearch?' + qs(o), 10 * 60e3).then(function (d) { return mapList(d, kind === 2); }).catch(function () { return []; });
        });
        return Promise.all(reqs).then(function (r) {
          var out = [];
          r.forEach(function (l) { l.forEach(function (x) { if (!seen[x.nb]) { seen[x.nb] = 1; if (starOk(x)) out.push(x); } }); });
          return f.sort === 'added' ? out : sortItems(out, f.sort);
        });
      };
    }
    // فلترة الصوت بدون تصنيف: نكمّل نسحب لحد ما يطلع شي (أو تخلص المصادر)
    function predOnly(ld, pr) {
      return function (p) {
        var tries = 0;
        return (function go(q) {
          return ld(q).then(function (l) {
            if (!l || !l.length) return [];
            var out = l.filter(pr);
            return out.length || ++tries >= 6 ? out : go(q + 1);
          });
        })(p);
      };
    }
    // صوته عربي وما نعرف أصله: نسأل TMDB عن لغته الأصلية (4 سوا) قبل ما نقرر
    function dubPrep(ld) {
      return function (p) {
        return ld(p).then(function (l) {
          if (!l || !l.length || !tmOn()) return l;
          var amb = l.filter(function (x) { return !dubForeign(x) && arabicAudio(x) && !arabCat(x) && !tmRec(x) && !tmMatches()[x.root || x.nb]; }).slice(0, 40);
          return pool(amb.map(function (x) { return function () { return tmMatchItem(x).catch(function () { return null; }); }; }), 4).then(function () { return l; });
        });
      };
    }
    // البحث بكلمة «مدبلج» بالعنوان (3 صفحات بكل دفعة)
    function dubTitles() {
      var seen = {};
      return function (batch) {
        return Promise.all([0, 1, 2].map(function (i) {
          var o = { level: 0, videoTitle: 'مدبلج', staffTitle: '', year: yearParam(f.year), page: batch * 3 + i, type: type };
          if (f.star) o.star = f.star;
          return api('AdvancedSearch?' + qs(o), 10 * 60e3).then(function (d) { return mapList(d, kind === 2); }).catch(function () { return []; });
        })).then(function (r) {
          var out = [];
          r.forEach(function (l) { l.forEach(function (x) { if (!seen[x.nb]) { seen[x.nb] = 1; if (starOk(x)) out.push(x); } }); });
          return out;
        });
      };
    }
    // احتياطي للتصنيف: البحث المتقدم مفلتر بالتصنيف من السيرفر (3 صفحات بكل دفعة)
    function advCat(catId) {
      var seen = {};
      return function (batch) {
        return Promise.all([0, 1, 2].map(function (i) {
          var o = { level: 0, videoTitle: '', staffTitle: '', year: yearParam(f.year), page: batch * 3 + i, type: type, category_id: catId };
          if (f.star) o.star = f.star;
          return api('AdvancedSearch?' + qs(o), 10 * 60e3).then(function (d) { return mapList(d, kind === 2); }).catch(function () { return []; });
        })).then(function (r) {
          var out = [];
          r.forEach(function (l) { l.forEach(function (x) { if (!seen[x.nb]) { seen[x.nb] = 1; out.push(x); } }); });
          return out;
        });
      };
    }
    var loaderP = Promise.all([SRC.langFreq().catch(function () { return []; }), SRC.catNamesEn(), catsReady]).then(function (r) {
      var fr = r[0], en = r[1];
      var cats = anime ? ['57'] : f.cat.slice(), any = f.cmode === 'any' && cats.length > 1;
      // للتصنيف "كلهن سوا" نجيب من أقل تصنيف عنده أعمال ونتأكد من الباقي
      if (!any && cats.length > 1) cats.sort(function (a, b) { return catTotal(fr, a, kind) - catTotal(fr, b, kind); });
      var cp = anime ? function () { return true; } : catPred(f.cat, en, arNames, any);
      var pred = function (x) { return starOk(x) && cp(x); };
      var srcCats = !cats.length ? [''] : any ? cats : [cats[0]];
      // كم عمل تقريباً بهاللغة (حتى نعرف نكدر نرتب الكل لو لا)
      var langTotal = 0;
      if (loadLang) {
        var lids = String(loadLang).split(','), fk = kind === 2 ? 'langFreqSeries' : 'langFreq';
        fr.forEach(function (c) {
          if (srcCats[0] && srcCats.indexOf(String(c.nb)) < 0) return;
          (c.langArray || []).forEach(function (l) { if (lids.indexOf(String(l.langNb)) >= 0) langTotal += parseInt(l[fk], 10) || 0; });
        });
      }
      var base = function () {
        var ls = srcCats.map(function (c) { return c ? verified(oneLoader(c), anime ? function () { return true; } : catPred([c], en, arNames), pred, loadLang || anime ? null : advCat(c)) : f.dub ? predOnly(f.dub === 'dub' && !kmode ? dubPrep(oneLoader(c)) : oneLoader(c), pred) : oneLoader(c); });
        if (!kmode && f.dub === 'dub' && !anime && !srcCats[0]) ls.push(dubTitles());   // + كل اللي عنوانه «مدبلج»
        return ls.length > 1 ? merged(ls, f.sort) : ls[0];
      };
      if (f.sort === 'added') return base();
      if (loadLang) {
        if (langTotal && langTotal <= 4000) return collectAll(base(), 4000, pred, f.sort);
        toast('هاللغة بيها أعمال هواية، فالترتيب يكون على اللي محمّل — اختار تصنيف حتى يصير دقيق', 6000);
        return base();
      }
      var yr = yearParam(f.year).split(','), now = Math.max(new Date().getFullYear(), 2026);
      var walk = function (dir) { return yearWalk({ kind: kind, cats: srcCats, pred: pred, dir: dir, star: f.star, lo: Math.max(1900, +yr[0]), hi: Math.min(+yr[1], now + 1) }); };
      if (yearSort) return walk(f.sort === 'year_asc' ? 'asc' : 'desc');
      // أبجدي / IMDb: إذا اكو سنة أو مدى نرتب الكل، وإلا على اللي محمّل
      if (f.year) return collectAll(walk('asc'), 3000, function () { return true; }, f.sort);
      if (!store('sortHint')) { store('sortHint', 1); toast('حتى يصير الترتيب (' + labelOf(SORTS, f.sort) + ') على كل الأعمال، اختار سنة أو مدى سنين', 6000); }
      return base();
    });
    loaderP = loaderP.then(function (l) { return fill(l, 18); });
    var real = null;
    gridInto($('#g'), function (p) { return loaderP.then(function (l) { real = real || l; return real(p); }); }, false);
    focus($('.fbar .chip.on', view) || $('.fbtn', view));
  }
  function renderAnime(kind) { renderBrowse(kind || 2, 'انمي', null, true); }
  function renderNew() {
    var me = current; loading();
    Promise.all([SRC.newly().catch(function () { return []; }), SRC.list(1, 0).catch(function () { return []; }), SRC.list(2, 0).catch(function () { return []; })]).then(function (r) {
      if (current !== me) return;
      if (!r[0].length && !r[1].length && !r[2].length) { view.innerHTML = errorBox(); bindRetry(); return; }
      view.innerHTML = '<div class="page" style="padding-right:0;padding-left:0"><div class="page-title" style="padding-right:60px">الإصدارات الجديدة</div>' +
        (r[0].length ? rowHTML('المضاف حديثاً', r[0], LOAD.newly) : '') + (r[1].length ? rowHTML('أحدث الأفلام', r[1], 'movies') : '') +
        (r[2].length ? rowHTML('أحدث المسلسلات', r[2], 'series') : '') + '</div>';
      bindCards(); focus($('.card', view));
    });
  }
  function myList() { return store('mylist') || []; }
  function inMyList(nb) { return myList().some(function (x) { return x.nb === nb; }); }
  function toggleMyList(it) {
    var l = myList(), has = inMyList(it.nb);
    if (has) l = l.filter(function (x) { return x.nb !== it.nb; });
    else l.unshift({ nb: it.nb, title: it.title, img: it.img, thumb: it.thumb, year: it.year, stars: it.stars, cats: it.cats || [], series: !!it.series });
    store('mylist', l.slice(0, 200));
    if (has) accRemove(KIND.watchlist, it.nb); else accAdd(KIND.watchlist, it.nb);
    toast(has ? 'انشال من قائمتي' : 'انضاف لقائمتي ✓', 1500);
    return !has;
  }
  function renderMyList() {
    var l = myList();
    view.innerHTML = '<div class="page"><div class="page-title">قائمتي</div><div class="grid" id="g"></div></div>';
    if (!l.length) { $('#g').innerHTML = '<div class="msg" style="margin-top:60px">قائمتك فارغة. افتح أي فلم أو مسلسل واضغط «أضف لقائمتي»</div>'; return; }
    l.forEach(function (x) { cache[x.nb] = cache[x.nb] || x; });
    $('#g').innerHTML = l.map(function (x) { return cardHTML(x); }).join('');
    bindCards(); focus($('.card', view));
  }
  function renderContinue() {
    var l = cwList();
    view.innerHTML = '<div class="page"><div class="page-title">تابع المشاهدة</div><div class="grid" id="g"></div></div>';
    if (!l.length) { $('#g').innerHTML = '<div class="msg" style="margin-top:60px">بعدك ما شاهدت شي</div>'; return; }
    $('#g').innerHTML = l.map(function (x) {
      return cardHTML(cwItem(x), x.pct ? '<div class="prog"><i style="width:' + x.pct + '%"></i></div>' : '');
    }).join('');
    bindCards(); focus($('.card', view));
  }
  var KB = {
    ar: ['1234567890', 'ضصثقفغعهخحجد', 'شسيبلاتنمكط', 'ئءؤرىةوزظذ'],
    en: ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm']
  };
  var TYPES = [['', 'الكل'], ['movies', 'أفلام'], ['series', 'مسلسلات']];
  // كيبورد داخل التطبيق بدل كيبورد التلفزيون (اللي كان يختفي ويطلّع الشاشة)
  function renderSearch(st) {
    st = st || store('searchState') || {};
    st = { q: st.q || '', type: st.type || '', lang: st.lang || 'ar' };
    var me = current, timer = 0;
    view.innerHTML = '<div class="page search-page"><div class="page-title">بحث</div>' +
      '<div class="sbar"><button class="f micbtn" id="mic" title="بحث صوتي">🎤</button><button class="f key vlang" id="vlang" title="لغة الصوت">' + (voiceLang() === 'en-US' ? 'EN' : 'ع') + '</button>' +
      (TIZEN ? '' : '<button class="f micbtn" id="phoneBtn" title="اكتب من موبايلك">📱</button>') + '<div class="qbox" id="qbox"></div>' +
      '<input id="vin" class="vin" type="search" autocomplete="off" placeholder="احچي أو اكتب…"><div class="chips">' + TYPES.map(function (o) {
        return '<button class="f chip' + (st.type === o[0] ? ' on' : '') + '" data-t="' + o[0] + '">' + o[1] + '</button>';
      }).join('') + '</div></div>' +
      '<div class="kb" id="kb"></div><div class="grid" id="sres"></div></div>';
    function drawQ() { $('#qbox').innerHTML = st.q ? esc(st.q) + '<i class="caret"></i>' : '<span class="ph-t">اكتب اسم فلم أو مسلسل أو ممثل…</span><i class="caret"></i>'; }
    function drawKb(focusKey) {
      var rows = KB[st.lang].map(function (r, ri) {
        return '<div class="kb-row" dir="' + (st.lang === 'ar' && ri ? 'rtl' : 'ltr') + '">' + r.split('').map(function (ch) {
          return '<button class="f key" data-c="' + esc(ch) + '">' + esc(ch) + '</button>';
        }).join('') + '</div>';
      });
      rows.push('<div class="kb-row">' +
        '<button class="f key wide-k" data-a="space">مسافة</button>' +
        '<button class="f key del-k" data-a="del"><svg class=\'bks\' viewBox=\'0 0 24 24\'><path d=\'M4 12h15M13 6l6 6-6 6\' fill=\'none\' stroke=\'currentColor\' stroke-width=\'2.6\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/></svg></button>' +
        '<button class="f key clr-k" data-a="clear">مسح الكل</button>' +
        '<button class="f key" data-a="lang">' + (st.lang === 'ar' ? 'ABC' : 'عربي') + '</button>' +
        '<button class="f key go-k" data-a="go">🔍 بحث</button></div>');
      $('#kb').innerHTML = rows.join('');
      $$('#kb .key').forEach(function (b) { b.onclick = function () { press(b); }; });
      if (focusKey) focus($('#kb .key[data-a="' + focusKey + '"]') || $('#kb .key'));
    }
    function typed() { drawQ(); clearTimeout(timer); timer = setTimeout(function () { run(false); }, 700); }
    function press(b) {
      var c = b.getAttribute('data-c'), a = b.getAttribute('data-a');
      if (c) st.q += c;
      else if (a === 'space') { if (st.q && !/ $/.test(st.q)) st.q += ' '; }
      else if (a === 'del') st.q = st.q.slice(0, -1);
      else if (a === 'clear') st.q = '';
      else if (a === 'lang') {
        st.lang = st.lang === 'ar' ? 'en' : 'ar'; store('searchState', st); drawKb('lang');
        store('voiceLang', st.lang === 'en' ? 'en-US' : 'ar-IQ'); if ($('#vlang')) $('#vlang').textContent = st.lang === 'en' ? 'EN' : 'ع';   // لغة الصوت تتبع الكيبورد
        return;
      }
      else if (a === 'go') { clearTimeout(timer); run(true); return; }
      typed();
    }
    function run(focusResults) {
      store('searchState', st);
      var box = $('#sres');
      if (!box || current !== me) return;   // 2.10.7: المؤقت يشتغل بعد ما طلعنا من صفحة البحث
      if (st.q.trim().length < 2) { box.innerHTML = ''; return; }
      var q = st.q.trim();
      box.innerHTML = '<div class="msg" style="margin-top:30px">جاري البحث…</div>';
      runSearch({ q: q, type: st.type }).then(function (items) {
        if (current !== me || st.q.trim() !== q) return;
        box.innerHTML = items.length ? items.map(function (x) { return cardHTML(x); }).join('') : '<div class="msg" style="margin-top:30px">ماكو نتائج لـ «' + esc(q) + '»</div>';
        bindCards(box);
        if (focusResults && items.length) focus($('.card', box));
      });
    }
    $$('.sbar .chip', view).forEach(function (b) {
      b.onclick = function () {
        st.type = b.getAttribute('data-t');
        $$('.sbar .chip', view).forEach(function (x) { x.classList.toggle('on', x === b); });
        run(false);
      };
    });
    // 🎤 البحث الصوتي: نفتح كيبورد التلفزيون اللي بيه زر المايكروفون، ونسحب الكلام منه
    var vin = $('#vin');
    var poll = 0, lastV = '';
    function micOff() { clearInterval(poll); vin.blur(); vin.classList.remove('on'); $('#qbox').style.display = ''; drawQ(); focus($('#mic')); }
    // كيبورد التلفزيون أحياناً يحط الكلام بالخانة بدون ما يبلّغ، فنراقبها
    function watchVin() {
      clearInterval(poll); lastV = vin.value;
      poll = setInterval(function () {
        if (current !== me || !document.body.contains(vin)) { clearInterval(poll); return; }
        if (vin.value !== lastV) { lastV = vin.value; st.q = vin.value; typed(); }
      }, 400);
    }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    function vkbMic() {
      vin.value = st.q; vin.classList.add('on'); $('#qbox').style.display = 'none';
      vin.focus(); try { vin.click(); } catch (e) { /* */ }
      watchVin();
      try { vin.setSelectionRange(vin.value.length, vin.value.length); } catch (e) { /* */ }
      toast('🎤 اضغط زر المايكروفون اللي بكيبورد التلفزيون واحچي اسم الفلم' + (voiceLang() === 'en-US' ? ' — للإنكليزي بدّل لغة كيبورد LG من زر 🌐' : ''), 6000);
    }
    $('#vlang').onclick = function () {
      store('voiceLang', voiceLang() === 'en-US' ? 'ar-IQ' : 'en-US');
      $('#vlang').textContent = voiceLang() === 'en-US' ? 'EN' : 'ع';
      toast(voiceLang() === 'en-US' ? '🎤 البحث بالصوت صار إنكليزي' : '🎤 البحث بالصوت صار عربي', 2500);
    };
    if ($('#phoneBtn')) $('#phoneBtn').onclick = function () { phoneTyping(function (t) { st.q = t; drawQ(); clearTimeout(timer); run(true); }); };
    // أول شي نجرب التعرف على الصوت المدمج بالمتصفح، وإذا التلفزيون ما يدعمه نرجع لكيبورد التلفزيون
    $('#mic').onclick = function () {
      if (!SR || store('srFail')) return vkbMic();
      var rec, got = false;
      try { rec = new SR(); rec.lang = voiceLang(); rec.interimResults = true; rec.maxAlternatives = 1; } catch (e) { store('srFail', true); return vkbMic(); }
      $('#mic').classList.add('rec'); toast(voiceLang() === 'en-US' ? '🎤 Speak now… (English)' : '🎤 احچي هسه…', 5000);
      rec.onresult = function (e) {
        var t = ''; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
        got = true; st.q = t.trim(); drawQ(); typed();
      };
      rec.onerror = function (e) {
        $('#mic').classList.remove('rec');
        if (!got && e && /not-allowed|service-not-allowed|network|audio-capture/.test(e.error || '')) { store('srFail', true); vkbMic(); }
      };
      rec.onend = function () { $('#mic').classList.remove('rec'); if (got) { clearTimeout(timer); run(true); } };
      try { rec.start(); } catch (e) { store('srFail', true); $('#mic').classList.remove('rec'); vkbMic(); }
    };
    vin.addEventListener('input', function () { lastV = vin.value; st.q = vin.value; typed(); });
    vin.addEventListener('change', function () { lastV = vin.value; st.q = vin.value; typed(); });
    vin.addEventListener('click', function () { vin.focus(); });
    vin.addEventListener('keydown', function (e) {
      if (e.keyCode === KEY.ENTER) { e.preventDefault(); st.q = vin.value; clearTimeout(timer); micOff(); run(true); }
    });
    vin.addEventListener('blur', function () { /* نخليها ظاهرة: شاشة الصوت تاخذ التركيز مؤقتاً */ });
    view._micOff = micOff;
    drawQ(); drawKb();
    if (st.q) run(false);
    focus($('#kb .key'));
    // كيبورد حقيقي (USB أو بلوتوث) وأرقام الريموت تشتغل هم
    view._typing = function (e) {
      if (e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey) { st.q += e.key; typed(); return true; }
      return false;
    };
  }
  function runSearch(st) {
    var types = st.type ? [st.type] : ['movies', 'series'];
    var nq = normAr(st.q);
    var srch = function (lv, q, staff, pg, type, yr) {
      return api('AdvancedSearch?' + qs({ level: lv, videoTitle: staff ? '' : q, staffTitle: staff ? q : '', year: yr || '1900,2100', page: pg, type: type }), 10 * 60e3)
        .then(function (d) { return mapList(d, type === 'series'); }).catch(function () { return []; });
    };
    // العنوان فيه نص البحث كامل (بعد توحيد أ/ا ة/ه ى/ي والمسافات)
    var exact = function (it) { return nq.length > 1 && [it.title, it.en, it.raw && it.raw.other_title, it.raw && it.raw.ar_title, it.raw && it.raw.en_title].some(function (t) { return t && normAr(t).indexOf(nq) >= 0; }); };
    var byType = function (type) {
      var reqs = [srch(0, st.q, false, 0, type), srch(0, st.q, false, 1, type), srch(0, st.q, true, 0, type)];
      // 2.9.4: الأعمال اللي ما تطلع بمستوى 0 (مخفية بالتطبيق الرسمي) نجربها بمستوى 1 هم (مو للأطفال)
      if (!isKids()) reqs.push(srch(1, st.q, false, 0, type));
      // 2.10.2: «الست» و«الجواهرجي» (2025) ما يطلعن ببحث كل السنين، بس شريط العربي يلگاهن بنفس الاسم ويا سنة قريبة.
      // فنبحث هم بآخر 3 سنين (المستويين)، طلبين زيادة بس
      var Y = Math.max(new Date().getFullYear(), 2026), ry = (Y - 3) + ',' + (Y + 1);
      reqs.push(srch(0, st.q, false, 0, type, ry));
      if (!isKids()) reqs.push(srch(1, st.q, false, 0, type, ry));
      // 2.10.2: البارحة التلفزيون (سيرفر .com) چان يلگى «الست» و«الجواهرجي» و«7 dogs» و«عنبر الموت»، والتاب اليوم على .cc ما يلگاهن بأي مستوى
      // والكود نفسه. فنسأل السيرفر الثاني هم (أول صفحة، المستويين، كل السنين وآخر 3)، والفاشل يرجع فارغ
      var ot = otherTld(tld()), srchO = function (lv, yr) {
        return apiAt('AdvancedSearch?' + qs({ level: lv, videoTitle: st.q, staffTitle: '', year: yr || '1900,2100', page: 0, type: type }), ot, 10 * 60e3)
          .then(function (d) { return mapList(d, type === 'series'); }).catch(function () { return []; });
      };
      reqs.push(srchO(0), srchO(0, ry));
      if (!isKids()) reqs.push(srchO(1), srchO(1, ry));
      return Promise.all(reqs).then(function (r) {
        var all = [].concat.apply([], r);
        // 2.10.0: الاسم كلمات شائعة («عنبر الموت») فسينمانا ترجع عشرات تشابهه والعمل نفسه (المخفي غالباً) يطلع بصفحات بعدين.
        // إذا ماكو عنوان بيه نص البحث كامل والصفحات مليانة، نكمّل صفحات أكثر (بس هالحالة، حتى ما يثقل البحث العادي)
        if (all.some(exact) || r[1].length < 10) return all;
        var more = [srch(0, st.q, false, 2, type), srch(0, st.q, false, 3, type), srch(0, st.q, false, 4, type)];
        if (!isKids()) more.push(srch(1, st.q, false, 1, type), srch(1, st.q, false, 2, type));
        return Promise.all(more).then(function (m) { return all.concat([].concat.apply([], m)); });
      });
    };
    if (st.q && st.q.trim().length > 1) store('lastQ', st.q.trim());
    // 2.10.2: بعض الأعمال اسمها بسينمانا غير اللي تكتبه (فلم «الست» 2025 ما يطلع ببحث «الست» بأي مستوى، بس شريط العربي يلگاه باسمه الإنگليزي).
    // فنسأل TMDB (بالإنگليزي حتى ناخذ الاسمين) عن الأعمال اللي اسمها نفس البحث بالضبط، ونطابقها ويا سينمانا مثل الشريط (ويا level 1)
    var tq = tmNormT(st.q), tmEx = tmOn() && tq.length > 1 ? tmdb('search/multi', { query: st.q.trim(), include_adult: false }, 864e5).then(function (d) {
      var l = (d.results || []).filter(function (x) {
        return (x.media_type === 'movie' || x.media_type === 'tv') && (!st.type || (st.type === 'series') === (x.media_type === 'tv')) &&
          [x.title, x.original_title, x.name, x.original_name].some(function (t) { return t && tmNormT(t) === tq; });
      }).slice(0, 3);
      return pool(l.map(function (r) { return function () { return tmToCinemana(r, r.media_type, true).catch(function () { return null; }); }; }), 3);
    }).then(function (l) { return l.filter(Boolean); }).catch(function () { return []; }) : Promise.resolve([]);
    return Promise.all([Promise.all(types.map(byType)), tmEx]).then(function (rr) {
      var r = rr[0], seen = {}, out = [];
      rr[1].forEach(function (it) { if (!seen[it.nb]) { seen[it.nb] = 1; out.push(it); } });
      r.forEach(function (l) { l.forEach(function (it) { if (!seen[it.nb]) { seen[it.nb] = 1; out.push(it); } }); });
      // اللي اسمه بيه نص البحث كامل يطلع أول (بنفس ترتيبه)، حتى العمل المقصود ما يضيع بين المشابهات
      var tmF = {}; rr[1].forEach(function (it) { tmF[it.nb] = 1; });
      // الترتيب: الاسم نفسه بالضبط، بعدين اللي لگاه TMDB، بعدين اللي اسمه بيه نص البحث، بعدين الباقي (وكل وحدة بنفس ترتيبها)
      var same = function (x) { return nq.length > 1 && [x.title, x.en, x.raw && x.raw.ar_title, x.raw && x.raw.en_title].some(function (t) { return t && normAr(t).replace(/[\u0640\u064B-\u065F]/g, '') === nq; }); };
      var tier = function (x) { return same(x) ? 0 : tmF[x.nb] ? 1 : exact(x) ? 2 : 3; };
      out = out.map(function (x, i) { return { x: x, i: i, t: tier(x) }; }).sort(function (a, b) { return a.t - b.t || a.i - b.i; }).map(function (o) { return o.x; });
      if (out.length >= 4 || !tmOn() || st.q.trim().length < 3) return kidsFilter(out);
      // نتائج قليلة: نسأل TMDB (يفهم العناوين العربية والإنكليزية) ونرجع للموجود بسينمانا
      return tmdb('search/multi', { query: st.q, language: 'ar', include_adult: false }, 864e5).then(function (d) {
        var l = (d.results || []).filter(function (x) { return (x.media_type === 'movie' || x.media_type === 'tv') && (!st.type || (st.type === 'series') === (x.media_type === 'tv')); });
        return tmRow(l, null, 8);
      }).catch(function () { return []; }).then(function (extra) {
        extra.forEach(function (it) { if (!seen[it.nb]) { seen[it.nb] = 1; out.push(it); } });
        return kidsFilter(out);
      });
    });
  }
  /* ---- 🎤 لغة البحث بالصوت (عربي / إنكليزي) ---- */
  function voiceLang() { return store('voiceLang') || 'ar-IQ'; }
  function voiceInput(lang, onText) {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || store('srFail')) { toast('🎤 المايك ما يشتغل هنا — استخدم مايك صفحة البحث أو اكتب', 4000); return; }
    var rec, got = '';
    try { rec = new SR(); rec.lang = lang; rec.interimResults = true; rec.maxAlternatives = 1; } catch (e) { store('srFail', true); return; }
    toast(lang === 'en-US' ? '🎤 Speak now…' : '🎤 احچي هسه…', 4000);
    rec.onresult = function (e) { var t = ''; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; got = t.trim(); onText(got, false); };
    rec.onerror = function (e) { if (!got && e && /not-allowed|service-not-allowed|audio-capture/.test(e.error || '')) store('srFail', true); };
    rec.onend = function () { if (got) onText(got, true); };
    try { rec.start(); } catch (e) { /* */ }
  }

  /* ---------- details ---------- */
  function renderDetails(nb, isSeries) {
    var me = current, base = cache[nb] || { nb: nb };
    loading();
    // الويب: نبدي نحضّر الفيديو ويا طلب التفاصيل بنفس الوقت (مو بعده)، فنربح وقت رد السيرفر
    if (window.__rotated && !(isSeries || base.series)) api('transcoddedFiles/id/' + nb, 10 * 60e3).then(function (r) { if (current === me) { warmVideo(r); prewarm(r, resumePos(nb)); } }).catch(function () {});
    // بعض الأعمال العربية الجديدة سيرفر سينمانا يرفض يعطي تفاصيلها (HTTP 400)، فنعرضها من المعلومات اللي عندنا
    api('allVideoInfo/id/' + nb).catch(function (e) {
      if (base && base.title) { base.detailsErr = e.message; return { __cache: true }; }
      // عمل مخفي/محظور (allVideoInfo يرفض) وما عدنا معلوماته: إذا ملفاته موجودة نفتحه ونشغله بدون معلومات
      return api('transcoddedFiles/id/' + nb, 10 * 60e3).then(function (f) {
        if (!asList(f).length) throw e;
        var h = cwList(), o = null;
        (Array.isArray(h) ? h : []).forEach(function (x) { if (x && String(x.nb) === String(nb)) o = x; });
        base.title = (o && o.title) || ('عمل رقم ' + nb); base.img = base.img || (o && o.img) || ''; base.detailsErr = e.message;
        return { __cache: true };
      }, function () { throw e; });
    }).then(function (d) {
      if (current !== me) return;
      var raw = d && d.__cache ? null : (Array.isArray(d) ? d[0] : d);
      var it = raw ? norm(raw) : Object.assign({}, base, { raw: {} });
      Object.keys(base).forEach(function (k) { if ((!it[k] || (Array.isArray(it[k]) && !it[k].length)) && base[k]) it[k] = base[k]; });
      it.raw = raw || {}; it.series = isSeries || it.series; cache[nb] = it;
      clearNew(nb);
      if (!it.series) { api('transcoddedFiles/id/' + nb, 10 * 60e3).then(function (r) { if (current === me) { warmVideo(r); prewarm(r, resumePos(nb)); } }).catch(function () {}); api('translationFiles/id/' + nb, 10 * 60e3).catch(function () {}); }
      var resume = resumePos(nb);
      var meta = (it.stars ? '<span class="imdb"><b>IMDb</b>' + esc(it.stars) + '</span>' : '') + (it.year ? '<span>' + esc(it.year) + '</span>' : '') +
        '<span>' + (it.series ? 'مسلسل' : 'فلم') + '</span>' + (it.raw.duration ? '<span>' + esc(it.raw.duration) + '</span>' : '');
      view.innerHTML = '<div class="det"><div class="det-bg" style="background-image:url(&quot;' + esc(host(it.img)) + '&quot;)"></div><div class="det-vid" id="detVid"></div><div class="det-shade"></div>' +
        '<div class="det-in"><img src="' + esc(host(it.img)) + '" onerror="__imgErr(this)"><div class="info">' +
        '<h1>' + esc(it.title) + '</h1>' + (it.en && it.en !== it.title ? '<div class="en">' + esc(it.en) + '</div>' : '') +
        '<div class="meta">' + meta + '</div>' +
        (it.cats.length ? '<div class="cats">' + it.cats.map(function (c) { return '<span>' + esc(c) + '</span>'; }).join('') + '</div>' : '') +
        '<p>' + esc(it.desc) + '</p><div class="acts" id="acts"></div></div></div>' +
        (it.series ? '<div class="eps-wrap"><h2>الحلقات</h2><div id="seasons" class="chips"></div><div id="eps" class="eps"></div></div>' : '') +
        '<div id="colRow"></div><div id="castRow"></div><div id="relRow"></div><div style="height:60px"></div></div>';
      renderCollection(it, me); renderCast(it); renderRelated(it, me); tmDetails(it, me);
      var addListBtn = function () {
        var b = document.createElement('button'); b.className = 'f btn alt'; b.id = 'mylistBtn';
        var lab = function () { b.textContent = inMyList(nb) ? '✓ بقائمتي' : '+ أضف لقائمتي'; }; lab();
        b.onclick = function () { toggleMyList(it); lab(); };
        $('#acts').appendChild(b);
        if (ytId(it.trailer || it.raw.trailer)) {
          var tb = document.createElement('button'); tb.className = 'f btn alt'; tb.textContent = '🎬 الإعلان';
          tb.onclick = function () { openTrailer(it.trailer || it.raw.trailer); };
          $('#acts').appendChild(tb);
        }
      };
      if (!it.series) {
        $('#acts').innerHTML = '<button class="f btn" id="play">' + (resume ? '▶ إكمال المشاهدة' : '▶ شاهد الآن') + '</button>' +
          (resume ? '<button class="f btn alt" id="restart">من البداية</button>' : '');
        addListBtn();
        $('#acts').insertAdjacentHTML('beforeend', '<button class="f btn alt" id="quoteBtn">🔍 وين كال هالجملة؟</button>');
        $('#quoteBtn').onclick = function () { openQuote(it); };
        // إذا الفلم جزء من سلسلة والجزء الجاي موجود، يطلع كارت «الجزء الجاي» بنهايته
        var partNext = function () { var used = false; return it.nextPart ? function () { if (used) return null; used = true; return it.nextPart; } : null; };
        $('#play').onclick = function () { play(it, resume, partNext()); };
        if ($('#restart')) $('#restart').onclick = function () { play(it, 0, partNext()); };
        focus($('#play'));
        schedulePreview(it, $('#detVid'), 3000);
      } else { $('#acts').innerHTML = ''; addListBtn(); loadSeasons(it, me); }
    }).catch(function (e) { view.innerHTML = errorBox(e); bindRetry(); });
  }

  function staffList(raw) {
    var out = [], seen = {};
    var add = function (arr, role) {
      (arr || []).forEach(function (x) {
        if (!x || !x.nb || seen[x.nb]) return; seen[x.nb] = 1;
        out.push({ nb: x.nb, name: x.name, role: role, img: x.staff_img_medium_thumb || x.staff_img || x.staff_img_thumb || '' });
      });
    };
    add(raw.directorsInfo, 'مخرج'); add(raw.actorsInfo, 'ممثل'); add(raw.writersInfo, 'كاتب');
    return out;
  }
  function initials(n) { return String(n || '?').split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join('').toUpperCase(); }
  function renderCast(it) {
    var l = staffList(it.raw || {});
    if (!l.length) return;
    $('#castRow').innerHTML = '<div class="row"><h2>طاقم العمل</h2><div class="cards">' + l.map(function (x) {
      return '<button class="f person" data-sid="' + esc(x.nb) + '"><div class="ph">' +
        (x.img ? '<img loading="lazy" decoding="async" src="' + esc(host(x.img)) + '" onerror="this.remove()">' : '') +
        '<span>' + esc(initials(x.name)) + '</span></div><div class="pn">' + esc(x.name) + '</div><div class="pr">' + x.role + '</div></button>';
    }).join('') + '</div></div>';
    $$('#castRow .person').forEach(function (b) {
      b.onclick = function () {
        var sid = b.getAttribute('data-sid'), x = l.filter(function (y) { return y.nb === sid; })[0];
        go(function () { renderStaff(sid, x); });
      };
    });
  }
  function renderRelated(it, me) {
    api('relatedVideos/id/' + it.nb + '/kind/' + (it.series ? 2 : 1) + '/level/0', 30 * 60e3).then(function (d) {
      if (current !== me) return;
      var l = mapList(d, it.series).filter(function (x) { return x.nb !== it.nb; });
      if (!l.length) return;
      $('#relRow').innerHTML = rowHTML('أعمال مشابهة', l);
      bindCards($('#relRow'));
    }).catch(function () {});
  }
  function renderStaff(sid, x) {
    var me = current; loading();
    api('staff/actorID/' + sid + '/lang/ar/level/0', 30 * 60e3).then(function (d) {
      if (current !== me) return;
      var items = kidsFilter(mapList(d && d.items));
      var img = (x && x.img) || (d && d.imgMediumThumbObjUrl) || '';
      if (/loading\.gif/.test(img)) img = '';
      var name = (d && d.title) || (x && x.name) || '';
      view.innerHTML = '<div class="page"><div class="staff-head"><div class="ph big">' +
        (img ? '<img src="' + esc(host(img)) + '" onerror="this.remove()">' : '') + '<span>' + esc(initials(name)) + '</span></div>' +
        '<div><div class="page-title" style="margin:0">' + esc(name) + '</div><div class="hint" style="font-size:28px;color:#9fb0c2">' +
        esc((d && d.role) || (x && x.role) || '') + ' · ' + items.length + ' عمل</div></div></div><div class="grid" id="g"></div></div>';
      $('#g').innerHTML = items.length ? items.map(function (y) { return cardHTML(y); }).join('') : '<div class="msg" style="margin-top:40px">ماكو أعمال</div>';
      bindCards(); focus($('.card', view));
    }).catch(function (e) { view.innerHTML = errorBox(e); bindRetry(); });
  }
  // الحلقات: videoSeason/id/<رقم المسلسل>. إذا فشل (مثل «عنبر الموت»: HTTP 400) أو رجع فارغ،
  // نشوف allVideoInfo: إذا الرقم حلقة نجرب رقم المسلسل الأصلي (rootSeries)، وإذا ماكو نعرض العمل نفسه كحلقة وحدة
  // آخر حل (2.9.3): إذا حتى allVideoInfo يرجع 400 (مثل «عنبر الموت» 3161897) بس transcoddedFiles يشتغل،
  // نعرض العمل نفسه كحلقة وحدة ويشتغل مباشرة من ملفاته
  function seasonList(root, show) {
    var vs = function (id) { return api('videoSeason/id/' + id).then(function (d) { var l = asList(d); if (!l.length) throw new Error('empty'); return { root: String(id), list: l }; }); };
    return vs(root).catch(function (e0) {
      var files = function () {
        return api('transcoddedFiles/id/' + root, 10 * 60e3).then(function (f) {
          if (!asList(f).length) throw e0;
          var src = (show && show.raw) || {}, o = {}; for (var k in src) o[k] = src[k];
          if (!o.ar_title && !o.en_title && show) o.ar_title = show.title;
          o.nb = String(root); o.season = +o.season ? o.season : 1; o.episodeNummer = +o.episodeNummer ? o.episodeNummer : 1;
          return { root: String(root), list: [o], single: true };
        }, function () { throw e0; });
      };
      return api('allVideoInfo/id/' + root).then(function (d) {
        var r = (Array.isArray(d) ? d[0] : d) || {}, rs = r.rootSeries && r.rootSeries !== '0' ? String(r.rootSeries) : '';
        var self = function () { if (r.nb || r.id) return { root: String(root), list: [r] }; return files(); };
        return rs && rs !== String(root) ? vs(rs).catch(self) : self();
      }, files);
    });
  }
  function loadSeasons(show, me) {
    var root = show.root || show.nb;
    $('#eps').innerHTML = '<div class="hint" style="font-size:26px;color:#9fb0c2">جاري تحميل الحلقات…</div>';
    seasonList(root, show).then(function (d) {
      if (current !== me) return;
      if (d && d.root && d.root !== root) { root = d.root; show.root = root; }
      var eps = asList(d && d.list).map(function (o) { return norm(o); }).filter(function (e) { return e.nb; });
      if (!eps.length) { $('#eps').innerHTML = '<div class="hint" style="font-size:26px">ماكو حلقات</div>'; return; }
      eps.sort(function (a, b) { return (+a.season || 0) - (+b.season || 0) || (+a.ep || 0) - (+b.ep || 0); });
      var bySeason = {};
      eps.forEach(function (e) { var s = +e.season || 1; (bySeason[s] = bySeason[s] || []).push(e); });
      var seasons = Object.keys(bySeason).map(Number).sort(function (a, b) { return a - b; });
      var last = store('last:' + root);
      var sel = last && bySeason[last.s] ? last.s : seasons[0];
      function epTitle(s, e, i) { return show.title + ' — الموسم ' + s + ' الحلقة ' + (e.ep || i + 1); }
      function playEp(s, i, t) {
        var cur = { s: s, i: i };
        function at(c) {
          var ep = bySeason[c.s][c.i];
          ep.title = epTitle(c.s, ep, c.i); ep.sub = 'الموسم ' + c.s + ' الحلقة ' + (ep.ep || c.i + 1);
          store('last:' + root, { s: c.s, i: c.i });
          return ep;
        }
        function target(d) {
          var s2 = cur.s, i2 = cur.i + d, k = seasons.indexOf(s2);
          if (i2 >= bySeason[s2].length) { if (k + 1 >= seasons.length) return null; s2 = seasons[k + 1]; i2 = 0; }
          if (i2 < 0) { if (k - 1 < 0) return null; s2 = seasons[k - 1]; i2 = bySeason[s2].length - 1; }
          return { s: s2, i: i2 };
        }
        function step(d) { var t = target(d); if (!t) return null; cur = t; return at(cur); }
        var ep = at(cur);
        P.eps = { seasons: seasons, bySeason: bySeason, cur: function () { return cur; },
          go: function (s3, i3) { cur = { s: s3, i: i3 }; return at(cur); } };
        play(ep, t != null ? t : resumePos(ep.nb), function () { return step(1); }, show, function () { return step(-1); }, function (d) { return !!target(d); });
      }
      function drawSeason(s, focusEp) {
        sel = s;
        $('#seasons').innerHTML = seasons.length > 1 ? seasons.map(function (x) {
          return '<button class="f chip' + (x === s ? ' on' : '') + '" data-s="' + x + '">الموسم ' + x + '</button>';
        }).join('') : '';
        $$('#seasons .chip').forEach(function (b) {
          b.onclick = function () { drawSeason(+b.getAttribute('data-s')); focus($('#seasons .chip.on')); };
        });
        $('#eps').innerHTML = bySeason[s].map(function (e, i) {
          var p = store('pos:' + e.nb), seen = p ? ' seen' : '';
          return '<button class="f ep' + seen + '" data-i="' + i + '">الحلقة ' + esc(e.ep || i + 1) + '</button>';
        }).join('');
        $$('#eps .ep').forEach(function (b) { b.onclick = function () { playEp(s, +b.getAttribute('data-i')); }; });
        if (focusEp !== undefined) focus($$('#eps .ep')[focusEp] || $('#eps .ep'));
      }
      // «إكمال»: آخر حلقة انشافت، وإذا خالصة (pos = 1) الحلقة اللي بعدها. ثابت حتى لو بدّلت الموسم من الأزرار
      var res = null;
      if (last && bySeason[last.s]) {
        res = { s: last.s, i: Math.min(last.i, bySeason[last.s].length - 1) };
        if (store('pos:' + bySeason[res.s][res.i].nb) === 1) {
          if (res.i + 1 < bySeason[res.s].length) res.i++;
          else { var k0 = seasons.indexOf(res.s); if (k0 + 1 < seasons.length) res = { s: seasons[k0 + 1], i: 0 }; }
        }
      }
      var resEp = res ? bySeason[res.s][res.i] : null;
      if (res) sel = res.s;
      $('#acts').insertAdjacentHTML('afterbegin', '<button class="f btn" id="play">▶ ' + (res ? 'إكمال: الموسم ' + res.s + ' الحلقة ' + esc(resEp.ep || res.i + 1) : 'شاهد الحلقة الأولى') + '</button>');
      $('#play').onclick = function () { if (res) playEp(res.s, res.i); else playEp(seasons[0], 0); };
      $('#acts').insertAdjacentHTML('beforeend', '<button class="f btn alt" id="quoteBtn">🔍 وين كال هالجملة؟</button>');
      $('#quoteBtn').onclick = function () { openQuote(show, { seasons: seasons, bySeason: bySeason, sel: function () { return sel; }, playEp: playEp }); };
      drawSeason(sel);
      focus($('#play'));
    }).catch(function (e) {
      store('epsFail', { nb: String(root), t: show.title || '', e: String(e && e.message || '') });   // لـ «🔎 فحص الأفلام المخفية»
      $('#eps').innerHTML = '<div class="msg">سينمانا ما رضت تعطي حلقات هذا المسلسل 😕<br><small>' + esc(e && e.message) + '</small><br><small>إذا تريد نعرف السبب: الإعدادات ← تشخيص ← «🔎 فحص الأفلام المخفية» وصوّر الشاشة.</small><br><br><button class="f btn" data-retry="1">إعادة المحاولة</button></div>'; bindRetry();
    });
  }

  /* ================= الملفات (profiles) ================= */
  function profiles() { return store('profiles') || []; }
  function profile() { var id = curProfile(); return profiles().filter(function (p) { return p.id === id; })[0] || profiles()[0] || { id: 1, name: 'أنا' }; }
  function isKids() { return !!profile().kids; }
  var PCOLORS = ['#e3262f', '#2f80ed', '#27ae60', '#f2994a', '#9b51e0', '#eb5757', '#00b8a9'];
  function avatarHTML(p, big) {
    return '<div class="pav' + (big ? ' big' : '') + '" style="background:' + PCOLORS[(p.color || 0) % PCOLORS.length] + '">' +
      (p.kids ? '🧸' : esc(String(p.name || '?').charAt(0))) + '</div>';
  }
  function applyProfile() {
    document.body.classList.toggle('kids', isKids());
    var who = $('.nav[data-tab="who"] span'); if (who) who.textContent = profile().name;
    var wi = $('.nav[data-tab="who"] .pav-mini');
    if (wi) { wi.style.background = PCOLORS[(profile().color || 0) % PCOLORS.length]; wi.textContent = isKids() ? '🧸' : String(profile().name || '?').charAt(0); }
  }
  function setProfile(id) { localStorage.setItem('profile', JSON.stringify(id)); curProf = null; storeFlush(); for (var k in MEM) delete MEM[k]; applyProfile(); }
  function renderWho(editing) {
    var ps = profiles();
    view.innerHTML = '<div class="page who"><div class="page-title" style="text-align:center">مَن يشاهد؟</div><div class="who-list">' +
      ps.map(function (p) {
        return '<div class="who-item"><button class="f who-btn" data-id="' + p.id + '">' + avatarHTML(p, true) + '<div class="who-n">' + esc(p.name) +
          (p.kids ? ' <small>(أطفال)</small>' : '') + '</div></button>' +
          (editing && ps.length > 1 ? '<button class="f who-del" data-del="' + p.id + '">حذف</button>' : '') + '</div>';
      }).join('') +
      (ps.length < 6 ? '<div class="who-item"><button class="f who-btn" data-add="0"><div class="pav big add">+</div><div class="who-n">ملف جديد</div></button></div>' +
        '<div class="who-item"><button class="f who-btn" data-add="1"><div class="pav big add">🧸</div><div class="who-n">ملف أطفال</div></button></div>' : '') +
      '</div><div style="text-align:center;margin-top:30px"><button class="f btn alt" id="whoEdit">' + (editing ? 'تم' : 'إدارة الملفات') + '</button></div></div>';
    $$('.who-btn', view).forEach(function (b) {
      b.onclick = function () {
        if (b.hasAttribute('data-add')) { go(function () { renderNameEntry(b.getAttribute('data-add') === '1'); }); return; }
        setProfile(+b.getAttribute('data-id'));
        toast('أهلاً ' + profile().name, 1500);
        openTab('home');
      };
    });
    $$('.who-del', view).forEach(function (b) {
      b.onclick = function () {
        var id = +b.getAttribute('data-del');
        store('profiles', profiles().filter(function (p) { return p.id !== id; }));
        Object.keys(localStorage).forEach(function (k) { if (k.indexOf('P' + id + '|') === 0) localStorage.removeItem(k); }); storeFlush();
        if (curProfile() === id) setProfile(profiles()[0].id);
        renderWho(true);
      };
    });
    $('#whoEdit').onclick = function () { renderWho(!editing); };
    focus($('.who-btn[data-id="' + curProfile() + '"]') || $('.who-btn', view));
  }
  function renderNameEntry(kids) {
    var name = '', lang = 'ar';
    view.innerHTML = '<div class="page"><div class="page-title">' + (kids ? 'ملف أطفال جديد' : 'ملف جديد') + '</div>' +
      '<p class="hint" style="font-size:26px;color:#9fb0c2">اكتب الاسم</p><div class="qbox" id="nq" style="margin:14px 0"></div><div class="kb" id="nkb"></div></div>';
    function draw() { $('#nq').innerHTML = (name ? esc(name) : '<span class="ph-t">الاسم…</span>') + '<i class="caret"></i>'; }
    function kb(focusA) {
      var rows = KB[lang].slice(1).map(function (r) {
        return '<div class="kb-row" dir="' + (lang === 'ar' ? 'rtl' : 'ltr') + '">' + r.split('').map(function (c) { return '<button class="f key" data-c="' + c + '">' + c + '</button>'; }).join('') + '</div>';
      });
      rows.push('<div class="kb-row"><button class="f key wide-k" data-a="space">مسافة</button><button class="f key del-k" data-a="del"><svg class=\'bks\' viewBox=\'0 0 24 24\'><path d=\'M4 12h15M13 6l6 6-6 6\' fill=\'none\' stroke=\'currentColor\' stroke-width=\'2.6\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/></svg></button>' +
        '<button class="f key" data-a="lang">' + (lang === 'ar' ? 'ABC' : 'عربي') + '</button><button class="f key go-k" data-a="save">حفظ</button></div>');
      $('#nkb').innerHTML = rows.join('');
      $$('#nkb .key').forEach(function (b) {
        b.onclick = function () {
          var c = b.getAttribute('data-c'), a = b.getAttribute('data-a');
          if (c) name += c; else if (a === 'space') name += ' '; else if (a === 'del') name = name.slice(0, -1);
          else if (a === 'lang') { lang = lang === 'ar' ? 'en' : 'ar'; kb('lang'); return; }
          else if (a === 'save') {
            if (!name.trim()) { toast('اكتب اسم أول'); return; }
            var ps = profiles(), id = ps.reduce(function (m, p) { return Math.max(m, p.id); }, 0) + 1;
            ps.push({ id: id, name: name.trim().slice(0, 14), kids: !!kids, color: ps.length });
            store('profiles', ps); setProfile(id); toast('تم إنشاء الملف ✓'); openTab('home'); return;
          }
          draw();
        };
      });
      if (focusA) focus($('#nkb .key[data-a="' + focusA + '"]'));
    }
    view._typing = function (e) { if (e.key && e.key.length === 1) { name += e.key; draw(); return true; } return false; };
    draw(); kb(); focus($('#nkb .key'));
  }
  // محتوى الأطفال: بس الرسوم المتحركة والعائلي
  // لازم يكون كرتون/عائلي، وما بيه تصنيف للكبار (الانمي بروحه مو مضمون للأطفال)
  var KIDS_BAD = /رعب|جريم|إثار|اثار|حرب|عنف|دموي|بالغ|Horror|Crime|Thriller|War|Adult|Ecchi|Seinen/i;
  function kidsOk(it) {
    var c = (it.cats || []).concat(((it.raw && it.raw.categories) || []).map(function (x) { return x.ar_title || x.en_title || ''; }));
    var tr = tmRec(it), g = (tr && tr.g) || [];
    if (g.some(function (x) { return x === 27 || x === 80 || x === 53 || x === 10752; })) return false;   // TMDB: رعب، جريمة، إثارة، حرب
    if (tr && tr.a != null && tr.a >= 16) return false;   // التصنيف العمري للكبار
    if (c.some(function (x) { return KIDS_BAD.test(x); })) return false;
    return c.some(function (x) { return /رسوم|انمي|عائل|أطفال|اطفال|Animation|Family|Kids/i.test(x); }) || g.indexOf(16) >= 0 || g.indexOf(10751) >= 0 || g.indexOf(10762) >= 0;
  }
  function kidsFilter(list) { return isKids() ? list.filter(kidsOk) : list; }
  function renderKidsHome() {
    var me = current; loading();
    var k = function (kind) { return api('videosByCategory?' + qs({ categoryID: 57, orderby: 'desc', videoKind: kind, offset: 0, level: 0 }), 30 * 60e3).then(function (d) { return mapList(d, kind === 2); }).catch(function () { return []; }); };
    Promise.all([k(1), k(2)]).then(function (r) {
      if (current !== me) return;
      var html = '<div class="kids-hero">🧸 أهلاً ' + esc(profile().name) + '</div>' +
        '<div class="chips kids-go"><button class="f chip big" data-kgo="anim">🎈 كل الأنيميشن</button><button class="f chip big" data-kgo="anime">🗾 كل الأنمي</button>' +
        '<span class="hint" style="font-size:22px;color:#9fb0c2">بيهن فلاتر: السنة، IMDb، الأحدث والأقدم، مدبلج أو مترجم</span></div>';
      var cw = cwList(); if (cw.length) html += rowHTML('كمّل مشاهدة', cw.map(cwItem), 'continue');
      var ml = myList(); if (ml.length) html += rowHTML('قائمتي', ml, 'mylist');
      var ix = kidsColAdd(r[0]), cols = Object.keys(ix).sort(function (a, b) { return ix[b].at - ix[a].at; });
      if (cols.length) html += '<div class="row"><div class="row-h"><h2>🎞️ سلاسل: شوف الأجزاء بالترتيب</h2></div><div class="cards">' + cols.map(function (k) {
        var o = ix[k];
        return '<button class="f card colc" data-col="' + esc(k) + '" data-ct="' + esc(seriesBase(o.title) || o.title) + '"><div class="poster"><img loading="lazy" decoding="async" src="' + esc(host(o.thumb)) + '" onerror="__imgErr(this)"><span class="badge">سلسلة</span></div>' +
          '<div class="t">' + esc(seriesBase(o.title) || o.title) + '</div><div class="m"><span class="c">كل الأجزاء ‹</span></div></button>';
      }).join('') + '</div></div>';
      html += '<div id="ssnRows"></div>';
      if (r[0].length) html += rowHTML('🎈 أفلام كرتون', r[0], LOAD.kids(1));
      if (r[1].length) html += rowHTML('📺 مسلسلات كرتون', r[1], LOAD.kids(2));
      view.innerHTML = html + '<div style="height:80px"></div>';
      bindCards();
      $$('[data-kgo]', view).forEach(function (b) { b.onclick = function () { var km = b.getAttribute('data-kgo'); go(function () { renderBrowse(1, km === 'anime' ? 'أنمي' : 'أنيميشن', null, true, km); }); }; });
      $$('.colc', view).forEach(function (c) { c.onclick = function () { var col = c.getAttribute('data-col'), t = c.getAttribute('data-ct'); go(function () { renderColPage(col, t); }); }; });
      lazyRows(view); if (cw.length) cwThumbs(me);
      setTimeout(function () { seasonRows($('#ssnRows'), me, true); }, 1500);
      focus($('.card', view)); if (window.__homeReady) window.__homeReady();
    });
  }

  /* ================= 🔔 الحلقات الجديدة ================= */
  function newEps() { return store('newEps') || {}; }
  function checkNewEpisodes() {
    var seen = {}, shows = [];
    myList().concat(cwList()).forEach(function (x) { if (x.series && !seen[x.nb]) { seen[x.nb] = 1; shows.push(x); } });
    shows = shows.slice(0, 20);
    if (!shows.length) return;
    var counts = store('epCount') || {}, ne = newEps(), found = [];
    var seq = Promise.resolve();
    shows.forEach(function (sh) {
      seq = seq.then(function () {
        return api('videoSeason/id/' + sh.nb, 60 * 60e3).then(function (d) {
          var n = asList(d).length;
          if (!n) return;
          if (counts[sh.nb] == null) counts[sh.nb] = n;
          else if (n > counts[sh.nb]) { ne[sh.nb] = { n: (ne[sh.nb] ? ne[sh.nb].n : 0) + n - counts[sh.nb], title: sh.title }; counts[sh.nb] = n; found.push(sh.title); }
        }).catch(function () {});
      });
    });
    seq.then(function () {
      store('epCount', counts); store('newEps', ne);
      if (found.length) {
        toast('🔔 نزلت حلقات جديدة: ' + found.slice(0, 3).join('، ') + (found.length > 3 ? ' و' + (found.length - 3) + ' غيرها' : ''), 7000);
        Object.keys(ne).forEach(function (nb) { $$('.card[data-nb="' + nb + '"] .poster').forEach(function (p) { if (!$('.newb', p)) p.insertAdjacentHTML('beforeend', '<span class="newb">🔔 جديد</span>'); }); });
      }
    });
  }
  function clearNew(nb) { var ne = newEps(); if (ne[nb]) { delete ne[nb]; store('newEps', ne); } }

  /* ================= 🔍 وين كال هالجملة؟ (بحث داخل ملفات الترجمة) ================= */
  var cueCache = {};
  function loadCues(s) {
    if (cueCache[s.url]) return cueCache[s.url];
    var p = withFallback(s.url, function (u) { return xhr(u, 'arraybuffer'); }).then(function (buf) { return parseCues(decodeText(buf)); });
    p.catch(function () { delete cueCache[s.url]; });
    return (cueCache[s.url] = p);
  }
  function subsOf(nb) {
    return api('translationFiles/id/' + nb, 10 * 60e3).then(collectSubs).catch(function () { return []; }).then(function (l) {
      if (l.length) return l;
      return api('allVideoInfo/id/' + nb, 30 * 60e3).then(function (d) { return collectSubs(Array.isArray(d) ? d[0] : d); }).catch(function () { return []; });
    });
  }
  function thumbsOf(nb) {
    return api('video_thumbnails/video_id/' + nb, 6 * 3600e3).then(function (d) {
      return ((d && d.videoThumbnails) || []).filter(function (x) { return x && x.sprite_url; })
        .sort(function (a, b) { return (+a.order || 0) - (+b.order || 0); })
        .map(function (x) { return { url: host(x.sprite_url), h: +x.height || 680 }; });
    }).catch(function () { return []; });
  }
  // ستايل مربع وحد من صور الـ sprite (كل مربع 120×68 = 10 ثواني)
  function spriteCss(th, t, S) {
    var idx = Math.floor(t / 10), sp = th && th[Math.floor(idx / 100)];
    if (!sp) return '';
    var k = idx % 100, col = k % 10, row = Math.floor(k / 10);
    if ((row + 1) * 68 > sp.h) return '';
    return 'background-image:url("' + sp.url.replace(/"/g, '%22') + '");background-size:' + (1200 * S) + 'px ' + (sp.h * S) + 'px;background-position:-' + (col * 120 * S) + 'px -' + (row * 68 * S) + 'px';
  }
  // تطبيع للمطابقة: نشيل التشكيل والترقيم والمسافات ونوحّد الهمزات
  function qNorm(s) {
    return normAr(String(s || '').replace(/[ً-ٰٟـ]/g, '').replace(/[.,!?؟،؛:;"'`«»…♪#*()\[\]\-–—_\/\\]/g, ' '));
  }
  function qWords(q) { return String(q).split(/\s+/).map(qNorm).filter(function (w) { return w.length >= 2; }); }
  // يرجّع [{c: cue, s: درجة}] — مطابقة كاملة (حتى لو الجملة مقسومة على سطرين) أو تقريبية بالكلمات
  function findIn(cues, q) {
    var nq = qNorm(q), words = qWords(q), out = [], last = -9;
    if (nq.length < 2) return out;
    for (var i = 0; i < cues.length; i++) {
      var a = cues[i]._n != null ? cues[i]._n : (cues[i]._n = qNorm(cues[i].t));
      var nx = cues[i + 1] ? (cues[i + 1]._n != null ? cues[i + 1]._n : (cues[i + 1]._n = qNorm(cues[i + 1].t))) : '';
      var j = a + nx, k = j.indexOf(nq);
      if (k >= 0 && k < a.length) { out.push({ c: cues[i], s: 2 }); last = i; continue; }
      if (words.length > 1 && i - last > 1 && nx.indexOf(nq) < 0 && words.some(function (w) { return a.indexOf(w) >= 0; })) {
        var hit = 0; words.forEach(function (w) { if (j.indexOf(w) >= 0) hit++; });
        if (hit === words.length || (words.length >= 4 && hit >= words.length - 1)) { out.push({ c: cues[i], s: hit === words.length ? 1 : 0.5 }); last = i; }
      }
    }
    return out;
  }
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function hlLine(text, q) {
    var h = esc(text);
    String(q).split(/\s+/).filter(function (w) { return w.length >= 2; }).forEach(function (w) {
      try { h = h.replace(new RegExp(escRe(esc(w)), 'gi'), '<b>$&</b>'); } catch (e) {}
    });
    return h;
  }
  function openQuote(it, ctx) {
    var st = { q: '', lang: 'ar', s: ctx ? ctx.sel() : 0, lastK: null };
    go(function () { renderQuote(it, ctx, st); });
  }
  // ctx للمسلسل: { seasons, bySeason, sel(), playEp(s, i, t) }
  function renderQuote(it, ctx, st) {
    var me = current, timer = 0, units = [], hits = [], token = 0, thumbs = {};
    var seasonsHTML = ctx && ctx.seasons.length > 1 ? '<div class="chips" id="qseas">' + ctx.seasons.map(function (s) {
      return '<button class="f chip' + (s === st.s ? ' on' : '') + '" data-s="' + s + '">الموسم ' + s + '</button>';
    }).join('') + '</div>' : '';
    view.innerHTML = '<div class="page search-page quote-page"><div class="page-title">🔍 وين كال هالجملة؟ <small>' + esc(it.title) + '</small></div>' +
      '<div class="sbar"><button class="f micbtn" id="mic" title="احچي الجملة">🎤</button><div class="qbox" id="qbox"></div>' +
      '<input id="vin" class="vin" type="search" autocomplete="off" placeholder="احچي أو اكتب الجملة…">' + seasonsHTML + '</div>' +
      '<div class="kb" id="kb"></div><div class="q-status" id="qst"></div><div class="q-res" id="qres"></div></div>';
    function drawQ() {
      $('#qbox').innerHTML = st.q ? esc(st.q) + '<i class="caret"></i>' :
        '<span class="ph-t">اكتب أي جملة تتذكرها (عربي أو إنكليزي)…</span><i class="caret"></i>';
    }
    function drawKb(focusKey) {
      var rows = KB[st.lang].map(function (r, ri) {
        return '<div class="kb-row" dir="' + (st.lang === 'ar' && ri ? 'rtl' : 'ltr') + '">' + r.split('').map(function (ch) {
          return '<button class="f key" data-c="' + esc(ch) + '">' + esc(ch) + '</button>';
        }).join('') + '</div>';
      });
      rows.push('<div class="kb-row">' +
        '<button class="f key wide-k" data-a="space">مسافة</button>' +
        '<button class="f key del-k" data-a="del"><svg class=\'bks\' viewBox=\'0 0 24 24\'><path d=\'M4 12h15M13 6l6 6-6 6\' fill=\'none\' stroke=\'currentColor\' stroke-width=\'2.6\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/></svg></button>' +
        '<button class="f key clr-k" data-a="clear">مسح الكل</button>' +
        '<button class="f key" data-a="lang">' + (st.lang === 'ar' ? 'ABC' : 'عربي') + '</button>' +
        '<button class="f key go-k" data-a="go">🔍 دوّر</button></div>');
      $('#kb').innerHTML = rows.join('');
      $$('#kb .key').forEach(function (b) { b.onclick = function () { press(b); }; });
      if (focusKey) focus($('#kb .key[data-a="' + focusKey + '"]') || $('#kb .key'));
    }
    function typed() { drawQ(); clearTimeout(timer); timer = setTimeout(function () { run(false); }, 600); }
    function press(b) {
      var c = b.getAttribute('data-c'), a = b.getAttribute('data-a');
      if (c) st.q += c;
      else if (a === 'space') { if (st.q && !/ $/.test(st.q)) st.q += ' '; }
      else if (a === 'del') st.q = st.q.slice(0, -1);
      else if (a === 'clear') st.q = '';
      else if (a === 'lang') { st.lang = st.lang === 'ar' ? 'en' : 'ar'; drawKb('lang'); return; }
      else if (a === 'go') { clearTimeout(timer); run(true); return; }
      typed();
    }
    // نحمّل ملفات الترجمة أول ما تنفتح الصفحة، حتى البحث يصير فوري
    function prepare() {
      var tk = ++token, done = 0;
      if (ctx) units = ctx.bySeason[st.s].map(function (e, i) { return { nb: e.nb, s: st.s, i: i, label: 'الحلقة ' + (e.ep || i + 1), tracks: null }; });
      else units = [{ nb: it.nb, label: '', tracks: null }];
      var status = function () {
        if (tk !== token || current !== me) return;
        var files = 0; units.forEach(function (u) { files += (u.tracks || []).length; });
        $('#qst').textContent = done < units.length ? '⏳ جاري تحميل الترجمات… ' + (units.length > 1 ? done + ' / ' + units.length + ' حلقة' : '') :
          !files ? '😕 هذا العمل ما بيه ملفات ترجمة، فما نكدر ندور بكلامه' :
          '✓ جاهز — ندور بـ ' + files + ' ملف ترجمة' + (units.length > 1 ? ' (' + units.length + ' حلقة)' : '');
      };
      status();
      return pool(units.map(function (u) {
        return function () {
          return subsOf(u.nb).then(function (subs) {
            return Promise.all(subs.map(function (s) {
              return loadCues(s).then(function (cues) { return { lang: s.label, cues: cues }; }, function () { return null; });
            }));
          }).then(function (tr) {
            u.tracks = tr.filter(function (x) { return x && x.cues.length; });
            done++; status();
            if (tk === token && st.q.trim().length >= 2) { clearTimeout(timer); timer = setTimeout(function () { run(false); }, 300); }
          });
        };
      }), 4);
    }
    function run(focusResults) {
      if (current !== me) return;
      var box = $('#qres'), q = st.q.trim();
      if (q.length < 2) { box.innerHTML = ''; hits = []; return; }
      hits = [];
      units.forEach(function (u, ui) {
        (u.tracks || []).forEach(function (tr) {
          findIn(tr.cues, q).forEach(function (h) { hits.push({ u: u, ui: ui, lang: tr.lang, c: h.c, s: h.s }); });
        });
      });
      // نفس اللحظة بلغتين = نتيجة وحدة
      hits.sort(function (a, b) { return b.s - a.s || a.ui - b.ui || a.c.a - b.c.a; });
      var kept = [];
      hits.forEach(function (h) { if (!kept.some(function (k) { return k.ui === h.ui && Math.abs(k.c.a - h.c.a) < 2.5; })) kept.push(h); });
      hits = kept.slice(0, 40);
      var loading = units.some(function (u) { return !u.tracks; });
      if (!hits.length) {
        box.innerHTML = '<div class="msg" style="margin-top:20px">' + (loading ? '⏳ بعدني أحمّل الترجمات…' : 'ما لكيت «' + esc(q) + '» — جرّب كلمات أقل أو باللغة الثانية') + '</div>';
        return;
      }
      box.innerHTML = hits.map(function (h, k) {
        return '<button class="f q-hit' + (h.s < 2 ? ' near' : '') + '" data-k="' + k + '"><div class="q-th" data-nb="' + esc(h.u.nb) + '" data-t="' + h.c.a + '">🎬</div>' +
          '<div class="q-tx"><div class="q-meta">⏱ ' + fmtTime(h.c.a) + (h.u.label ? ' · ' + esc(h.u.label) : '') + ' · ' + esc(h.lang) + (h.s < 2 ? ' · تقريبي' : '') + '</div>' +
          '<div class="q-line" dir="auto">' + hlLine(h.c.t, q) + '</div></div></button>';
      }).join('');
      $$('.q-hit', box).forEach(function (b) {
        b.onclick = function () {
          var h = hits[+b.getAttribute('data-k')], t = Math.max(0, h.c.a - 3);
          st.lastK = +b.getAttribute('data-k');
          if (ctx) ctx.playEp(h.u.s, h.u.i, t); else play(it, t);
        };
      });
      // الصور المصغّرة للحظة نفسها
      var nbs = {}; hits.forEach(function (h) { nbs[h.u.nb] = 1; });
      Object.keys(nbs).forEach(function (nb) {
        (thumbs[nb] = thumbs[nb] || thumbsOf(nb)).then(function (th) {
          if (current !== me || !th.length) return;
          $$('.q-th[data-nb="' + nb + '"]', box).forEach(function (d) {
            var css = spriteCss(th, +d.getAttribute('data-t'), 1.5);
            if (css) { d.setAttribute('style', css); d.textContent = ''; }
          });
        });
      });
      if (focusResults) {
        var f = st.lastK != null && $$('.q-hit', box)[st.lastK] || $('.q-hit', box);
        focus(f); try { f.scrollIntoView({ block: 'center' }); } catch (e) {}
      }
    }
    $$('#qseas .chip', view).forEach(function (b) {
      b.onclick = function () {
        st.s = +b.getAttribute('data-s'); st.lastK = null;
        $$('#qseas .chip', view).forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#qres').innerHTML = ''; prepare();
      };
    });
    // 🎤 نفس طريقة صفحة البحث: التعرف المدمج إذا موجود، وإلا مايك كيبورد التلفزيون
    var vin = $('#vin'), poll = 0, lastV = '';
    function micOff() { clearInterval(poll); vin.blur(); vin.classList.remove('on'); $('#qbox').style.display = ''; drawQ(); focus($('#mic')); }
    function vkbMic() {
      vin.value = st.q; vin.classList.add('on'); $('#qbox').style.display = 'none';
      vin.focus(); try { vin.click(); } catch (e) { /* */ }
      clearInterval(poll); lastV = vin.value;
      poll = setInterval(function () {
        if (current !== me || !document.body.contains(vin)) { clearInterval(poll); return; }
        if (vin.value !== lastV) { lastV = vin.value; st.q = vin.value; typed(); }
      }, 400);
      toast('🎤 اضغط زر المايكروفون اللي بكيبورد التلفزيون واحچي الجملة', 6000);
    }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    $('#mic').onclick = function () {
      if (!SR || store('srFail')) return vkbMic();
      var rec, got = false;
      try { rec = new SR(); rec.lang = st.lang === 'en' ? 'en-US' : voiceLang(); rec.interimResults = true; rec.maxAlternatives = 1; } catch (e) { store('srFail', true); return vkbMic(); }
      $('#mic').classList.add('rec'); toast('🎤 احچي الجملة هسه…', 5000);
      rec.onresult = function (e) { var t = ''; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; got = true; st.q = t.trim(); drawQ(); };
      rec.onerror = function (e) {
        $('#mic').classList.remove('rec');
        if (!got && e && /not-allowed|service-not-allowed|network|audio-capture/.test(e.error || '')) { store('srFail', true); vkbMic(); }
      };
      rec.onend = function () { $('#mic').classList.remove('rec'); if (got) { clearTimeout(timer); run(true); } };
      try { rec.start(); } catch (e) { store('srFail', true); $('#mic').classList.remove('rec'); vkbMic(); }
    };
    vin.addEventListener('input', function () { lastV = vin.value; st.q = vin.value; typed(); });
    vin.addEventListener('change', function () { lastV = vin.value; st.q = vin.value; typed(); });
    vin.addEventListener('keydown', function (e) {
      if (e.keyCode === KEY.ENTER) { e.preventDefault(); st.q = vin.value; clearTimeout(timer); micOff(); run(true); }
    });
    view._micOff = micOff;
    view._typing = function (e) {
      if (e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey) { st.q += e.key; typed(); return true; }
      return false;
    };
    drawQ(); drawKb();
    var ready = prepare();
    if (st.q && st.lastK != null) ready.then(function () { if (current === me) run(true); });
    else focus($('#kb .key'));
  }

  /* ================= 🎲 شنو أشوف الليلة؟ ================= */
  var MOODS = [['84', '💥 اكشن'], ['59', '😂 ضحك'], ['70', '👻 رعب'], ['62', '🎭 دراما'], ['77', '❤️ رومانسي'], ['78', '🚀 خيال علمي'],
    ['80', '🔪 إثارة'], ['76', '🕵️ غموض'], ['56', '🗺️ مغامرة'], ['57', '🎈 رسوم متحركة']];
  var ERAS = [['2020,2100', '2020 وطالع'], ['2015,2019', '2015 – 2019'], ['2010,2014', '2010 – 2014'], ['2000,2009', 'الألفينات'],
    ['1990,1999', 'التسعينات'], ['1900,1989', 'كلاسيكي (قبل 1990)']];
  function pickArr(v, list) {   // يحوّل الحالة القديمة (قيمة وحدة) لمصفوفة
    if (Array.isArray(v)) return v.map(String);
    if (!v) return [];
    if (list === ERAS) { var m = { '2015,2100': ['2015,2019', '2020,2100'], '1900,2005': ['1900,1989', '1990,1999', '2000,2009'] }; if (m[v]) return m[v]; }
    return [String(v)];
  }
  function renderPicker(st) {
    st = st || store('pickState') || {};
    st = { moods: pickArr(st.moods || st.mood), langs: pickArr(st.langs), eras: pickArr(st.eras || st.era, ERAS), type: st.type || 'movies', star: st.star || '6' };
    var me = current, multi = { moods: 1, langs: 1, eras: 1 };
    var row = function (key, list, label, anyLabel) {
      var sel = function (v) { return multi[key] ? st[key].indexOf(String(v)) >= 0 : String(st[key]) === String(v); };
      return '<div class="frow"><span class="flabel">' + label + '</span><div class="chips">' +
        (anyLabel ? '<button class="f chip' + (st[key].length ? '' : ' on') + '" data-k="' + key + '" data-v="">' + anyLabel + '</button>' : '') +
        list.map(function (o) {
          return '<button class="f chip' + (sel(o[0]) ? ' on' : '') + '" data-k="' + key + '" data-v="' + o[0] + '">' + o[1] + '</button>';
        }).join('') + '</div></div>';
    };
    view.innerHTML = '<div class="page"><div class="page-title">🎲 شنو أشوف الليلة؟ <small style="font-size:22px;color:#9fb0c2">— تكدر تختار أكثر من شي بالتصنيف واللغة والفترة</small></div><div class="filters">' +
      (isKids() ? row('moods', [['57', '🎈 رسوم متحركة']], 'المزاج') : row('moods', MOODS, 'المزاج', '🎲 أي شي')) +
      row('langs', LANGS.slice(1), 'اللغة', '🌍 أي لغة') +
      row('type', [['movies', '🎬 فلم'], ['series', '📺 مسلسل']], 'النوع') +
      row('star', [['5', '+5'], ['6', '+6'], ['7', '+7'], ['8', '+8']], 'IMDb') +
      row('eras', ERAS, 'الفترة', 'أي وقت') + '</div>' +
      '<div style="margin:18px 0"><button class="f btn" id="roll">🎲 اقترح عليّ</button></div><div id="picks" class="picks"></div></div>';
    function paint(k) {
      $$('.chip[data-k="' + k + '"]', view).forEach(function (x) {
        var v = x.getAttribute('data-v');
        x.classList.toggle('on', multi[k] ? (v === '' ? !st[k].length : st[k].indexOf(v) >= 0) : st[k] === v);
      });
    }
    $$('.filters .chip', view).forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-k'), v = b.getAttribute('data-v');
        if (!multi[k]) st[k] = v;
        else if (v === '') st[k] = [];
        else { var i = st[k].indexOf(v); if (i >= 0) st[k].splice(i, 1); else st[k].push(v); }
        store('pickState', st); paint(k);
      };
    });
    function shuffle(a) { return a.sort(function () { return Math.random() - 0.5; }); }
    function rnd(n) { return Math.floor(Math.random() * n); }
    function roll() {
      var box = $('#picks'); box.innerHTML = '<div class="msg" style="margin-top:30px">🎲 جاي أختار…</div>';
      var kind = st.type === 'series' ? 2 : 1, series = kind === 2;
      var cats = isKids() ? ['57'] : st.moods.slice();
      var eras = st.eras.map(function (e) { return e.split(',').map(Number); });
      var langIds = [];
      st.langs.forEach(function (l) { String(l).split(',').forEach(function (id) { if (id && langIds.indexOf(id) < 0) langIds.push(id); }); });
      var eraOk = function (x) { if (!eras.length) return true; var y = +x.year || 0; return eras.some(function (r) { return y >= r[0] && y <= r[1]; }); };
      var seen = {}, all = [];
      function take(r) {
        r.forEach(function (l) { (l || []).forEach(function (x) {
          if (seen[x.nb]) return; seen[x.nb] = 1;
          if (!store('pos:' + x.nb) && (!x.stars || +x.stars >= +st.star) && eraOk(x)) all.push(x);
        }); });
      }
      // بدون لغة: بحث متقدم لكل (تصنيف × فترة)، صفحات عشوائية
      function advBatch() {
        var combos = [];
        (cats.length ? cats : ['']).forEach(function (c) { (st.eras.length ? st.eras : ['1900,2100']).forEach(function (e) { combos.push([c, e]); }); });
        combos = shuffle(combos).slice(0, 8);
        var per = combos.length <= 2 ? 3 : combos.length <= 4 ? 2 : 1, tasks = [];
        combos.forEach(function (cb) {
          shuffle([0, 1, 2, 3, 4, 5]).slice(0, per).forEach(function (pg) {
            tasks.push(function () {
              var o = { level: 0, videoTitle: '', staffTitle: '', year: cb[1], page: pg, type: st.type, star: st.star };
              if (cb[0]) o.category_id = cb[0];
              return api('AdvancedSearch?' + qs(o), 30 * 60e3).then(function (d) { return mapList(d, series); });
            });
          });
        });
        return pool(tasks, 6);
      }
      // ويا لغة: سينمانا تفلتر اللغة بس داخل تصنيف، فناخذ أزواج (تصنيف، لغة) من categoryLangFreqVideo
      var pairs = null;
      function langBatch() {
        var get = pairs ? Promise.resolve(pairs) : SRC.langFreq().catch(function () { return []; }).then(function (fr) {
          var fk = series ? 'langFreqSeries' : 'langFreq';
          pairs = [];
          fr.forEach(function (c) {
            if (cats.length && cats.indexOf(String(c.nb)) < 0) return;
            (c.langArray || []).forEach(function (l) {
              var n = parseInt(l[fk], 10) || 0;
              if (n > 0 && langIds.indexOf(String(l.langNb)) >= 0) pairs.push({ cat: String(c.nb), lang: String(l.langNb), n: n });
            });
          });
          if (!pairs.length && cats.length) cats.forEach(function (c) { langIds.forEach(function (l) { pairs.push({ cat: c, lang: l, n: 90 }); }); });
          return pairs;
        });
        return get.then(function (ps) {
          // نفضّل الأزواج الكبيرة بس نخلط حتى يتنوّع الاقتراح
          var pickd = shuffle(ps.slice().sort(function (a, b) { return b.n - a.n; }).slice(0, 20)).slice(0, 8);
          return pool(pickd.map(function (p) {
            return function () {
              var off = 30 * rnd(Math.max(1, Math.min(Math.floor(p.n / 30), 15)));
              return api('videosByCategoryAndLanguage?' + qs({ category_id: p.cat, language_id: p.lang, videoKind: kind, orderby: 'desc', level: 0, offset: off }), 30 * 60e3)
                .then(function (d) { return mapList(d, series); });
            };
          }), 6);
        });
      }
      var rounds = 0;
      (function step() {
        return (langIds.length ? langBatch() : advBatch()).then(function (r) {
          take(r); all = kidsFilter(all);
          if (all.length < 3 && ++rounds < 3 && current === me) return step();
        });
      })().catch(function () {}).then(function () {
        if (current !== me) return;
        var out = shuffle(all).slice(0, 3);
        if (!out.length) { box.innerHTML = '<div class="msg" style="margin-top:30px">ما لكيت شي بهالاختيارات، جرّب تقلل التقييم أو تضيف لغة / فترة ثانية</div>'; return; }
        box.innerHTML = out.map(function (x) {
          return '<div class="pick-card"><img src="' + esc(host(x.img)) + '" onerror="__imgErr(this)"><div class="pc-info"><div class="pc-t">' + esc(x.title) + '</div>' +
            '<div class="pc-m">' + (x.stars ? '<span class="imdb"><b>IMDb</b>' + esc(x.stars) + '</span> ' : '') + esc(x.year) + ' · ' + esc((x.cats || []).slice(0, 2).join('، ')) + '</div>' +
            '<div class="pc-d">' + esc(x.desc) + '</div><button class="f btn pc-go" data-nb="' + esc(x.nb) + '" data-s="' + (x.series ? 1 : 0) + '">▶ شوفه</button></div></div>';
        }).join('');
        $$('.pc-go', box).forEach(function (b) { b.onclick = function () { openDetails(b.getAttribute('data-nb'), b.getAttribute('data-s') === '1'); }; });
        focus($('.pc-go', box));
        $('#roll').textContent = '🎲 غيرهم';
      });
    }
    $('#roll').onclick = roll;
    focus($('#roll'));
  }

  /* ================= 📊 إحصائياتي ================= */
  function statsGet() { return store('stats') || { total: 0, months: {}, cats: {}, actors: {}, titles: {} }; }
  function statsAdd(sec, item, show, meta) {
    if (!(sec > 0)) return;
    var s = statsGet(), d = new Date(), mk = d.getFullYear() + '-' + (d.getMonth() + 1);
    s.total += sec; s.months[mk] = (s.months[mk] || 0) + sec;
    (meta && meta.cats || []).slice(0, 3).forEach(function (c) { s.cats[c] = (s.cats[c] || 0) + sec; });
    (meta && meta.actors || []).slice(0, 4).forEach(function (a) { s.actors[a] = (s.actors[a] || 0) + sec; });
    var t = show || item, tk = t.nb;
    s.titles[tk] = s.titles[tk] || { title: t.title, img: t.img || '', series: !!show, sec: 0 };
    s.titles[tk].sec += sec;
    store('stats', s);
  }
  function fmtH(sec) { var h = sec / 3600; return h >= 1 ? h.toFixed(h < 10 ? 1 : 0) + ' ساعة' : Math.round(sec / 60) + ' دقيقة'; }
  function topOf(obj, n) { return Object.keys(obj).map(function (k) { return [k, obj[k]]; }).sort(function (a, b) { return (b[1].sec || b[1]) - (a[1].sec || a[1]); }).slice(0, n); }
  function renderStats() {
    var s = statsGet(), d = new Date(), mk = d.getFullYear() + '-' + (d.getMonth() + 1), me = current;
    var cats = topOf(s.cats, 5), actors = topOf(s.actors, 6), titles = topOf(s.titles, 8);
    var maxC = cats.length ? cats[0][1] : 1;
    view.innerHTML = '<div class="page stats"><div class="page-title">📊 إحصائياتي — ' + esc(profile().name) + '</div>' +
      (s.total < 60 ? '<div class="msg" style="margin-top:60px">بعدك ما شاهدت شي كافي. شوف كم فلم وارجع هنا 🙂</div></div>' :
      '<div class="st-cards"><div class="st-c"><b>' + fmtH(s.months[mk] || 0) + '</b><span>هذا الشهر</span></div>' +
      '<div class="st-c"><b>' + fmtH(s.total) + '</b><span>المجموع</span></div><div class="st-c"><b>' + Object.keys(s.titles).length + '</b><span>عمل شاهدته</span></div></div>' +
      '<div class="st-cols"><div class="st-box"><h2>أكثر التصنيفات</h2>' + cats.map(function (c) {
        return '<div class="st-bar"><span>' + esc(c[0]) + '</span><i style="width:' + Math.max(8, Math.round(c[1] / maxC * 100)) + '%"></i><em>' + fmtH(c[1]) + '</em></div>';
      }).join('') + '</div><div class="st-box"><h2>أكثر الممثلين</h2>' + actors.map(function (a) {
        return '<div class="st-act">' + esc(a[0]) + ' <em>' + fmtH(a[1]) + '</em></div>';
      }).join('') + '</div></div>' +
      '<div class="row" style="padding-right:0"><h2>أكثر اللي شاهدته</h2><div class="cards">' + titles.map(function (t) {
        var x = { nb: t[0], title: t[1].title, img: t[1].img, series: t[1].series, cats: [], year: '' };
        cache[x.nb] = cache[x.nb] || x;
        return cardHTML(x, '<div class="badge" style="background:#1f2d3b">' + fmtH(t[1].sec) + '</div>');
      }).join('') + '</div></div><div id="forYou"></div></div>');
    bindCards();
    if (cats.length) {
      SRC.categories().then(function (cs) {
        var c = cs.filter(function (x) { return x.title === cats[0][0]; })[0];
        if (!c) return;
        var y = new Date().getFullYear();
        return api('AdvancedSearch?' + qs({ level: 0, videoTitle: '', staffTitle: '', year: (y - 6) + ',' + y, page: Math.floor(Math.random() * 3), type: 'movies', star: 7, category_id: c.nb }), 30 * 60e3)
          .then(function (d) {
            if (current !== me) return;
            var l = kidsFilter(mapList(d)).filter(function (x) { return !s.titles[x.nb]; });
            if (l.length) { $('#forYou').innerHTML = rowHTML('✨ مقترح لك لأنك تحب ' + cats[0][0], l); bindCards($('#forYou')); }
          });
      }).catch(function () {});
    }
    focus($('.card', view) || $('.nav.on'));
  }

  /* ================= 🎬 الإعلانات (يوتيوب) ================= */
  function ytId(u) { var m = String(u || '').match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/); return m ? m[1] : ''; }
  var heroT = 0, heroSetT = 0;
  // الإعلان يفتح بتطبيق يوتيوب بالتلفزيون (يوتيوب يرفض يشتغل داخل تطبيقات مثبّتة يدوياً)
  function openTrailer(url) {
    var id = ytId(url); if (!id) { toast('ماكو إعلان لهذا العنوان'); return; }
    if (TIZEN) { tizenYT(id); return; }
    var tries = ['youtube.leanback.v4', 'youtube.leanback.v3'];
    var attempt = function (k) {
      if (k >= tries.length) { toast('ما كدرت أفتح تطبيق يوتيوب. تأكد إنه منصّب بالتلفزيون', 5000); return; }
      var ok = luna('luna://com.webos.applicationManager/launch', { id: tries[k], params: { contentTarget: 'https://www.youtube.com/tv?v=' + id } },
        function (r) { if (r && r.returnValue === false) attempt(k + 1); });
      if (!ok) toast('هذا الخيار يشتغل بس على التلفزيون');
    };
    toast('🎬 جاي أفتح الإعلان بيوتيوب… ارجع بزر الرجوع', 3500);
    attempt(0);
  }
  // سامسونج: يوتيوب رقمه 111299001912، نعطيه رقم الفيديو، وإذا ما قبل نفتحه بس
  function tizenYT(id) {
    var A = window.tizen && tizen.application, YT = '111299001912';
    if (!A) { toast('هذا الخيار يشتغل بس على التلفزيون'); return; }
    toast('🎬 جاي أفتح الإعلان بيوتيوب… ارجع بزر الرجوع', 3500);
    var plain = function () { try { A.launch(YT, null, function () { toast('ما كدرت أفتح تطبيق يوتيوب. تأكد إنه منصّب بالتلفزيون', 5000); }); } catch (e) { toast('ما كدرت أفتح يوتيوب', 4000); } };
    try {
      var ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', null, null, null,
        [new tizen.ApplicationControlData('PAYLOAD', [JSON.stringify({ values: 'v=' + id })])]);
      A.launchAppControl(ctl, YT, null, plain);
    } catch (e) { plain(); }
  }
  function closeTrailer() { var t = $('#trailer'); t.innerHTML = ''; t.hidden = true; if (t._back) focus(t._back); }

  var DELICON = '<svg class="bks" viewBox="0 0 24 24"><path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  /* ================= طلبات بترويسات (للحساب والترجمة الخارجية) ================= */
  function req(method, url, body, headers, type) {
    return new Promise(function (ok, bad) {
      var r = new XMLHttpRequest();
      r.open(method, url, true);
      r.timeout = 25000;
      if (type) r.responseType = type;
      Object.keys(headers || {}).forEach(function (h) { r.setRequestHeader(h, headers[h]); });
      r.onload = function () {
        if (r.status >= 200 && r.status < 300) ok(r.response);
        else { var e = new Error('HTTP ' + r.status); e.status = r.status; e.body = typeof r.response === 'string' ? r.response : ''; bad(e); }
      };
      r.onerror = function () { bad(new Error('تعذر الاتصال')); };
      r.ontimeout = function () { bad(new Error('انتهت مهلة الاتصال')); };
      r.send(body || null);
    });
  }
  function form(o) { return Object.keys(o).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&'); }
  function parseJSON(t) { if (typeof t !== 'string') return t; try { return JSON.parse(t); } catch (e) { return null; } }

  /* ================= ☁️ حساب سينمانا (شبكتي) — نفس طريقة موقعهم الرسمي ================= */
  var ACC = {
    tokenUrl: 'https://account.shabakaty.com/core/connect/token/',
    infoUrl: 'https://account.shabakaty.com/core/connect/userinfo/',
    basic: 'Basic ' + btoa('New.Cinemana.id:P@ssword'),
    scope: 'openid earthlink.profile offline_access fileservice'
  };
  function acct() { return store('acct') || null; }
  function loggedIn() { return !!(acct() && acct().access); }
  function saveTokens(j) {
    var a = acct() || {};
    a.access = j.access_token; if (j.refresh_token) a.refresh = j.refresh_token;
    a.exp = Date.now() + ((+j.expires_in || 3600) - 60) * 1000;
    store('acct', a);
    return a;
  }
  function accLogin(user, pass) {
    return req('POST', ACC.tokenUrl, form({ grant_type: 'password', scope: ACC.scope, username: user, password: pass }),
      { Authorization: ACC.basic, 'Content-Type': 'application/x-www-form-urlencoded' }).then(function (t) {
      var j = parseJSON(t); if (!j || !j.access_token) throw new Error('رد غير متوقع');
      var a = saveTokens(j); a.user = user; store('acct', a);
      return req('POST', ACC.infoUrl, '{}', { Authorization: 'Bearer ' + j.access_token, 'Content-Type': 'application/json' })
        .then(function (u) { u = parseJSON(u) || {}; var b = acct(); b.name = u.name || u.preferred_username || u.email || user; store('acct', b); }, function () {});
    });
  }
  function accRefresh() {
    var a = acct(); if (!a || !a.refresh) return Promise.reject(new Error('سجّل دخول من جديد'));
    return req('POST', ACC.tokenUrl, form({ grant_type: 'refresh_token', scope: ACC.scope, refresh_token: a.refresh }),
      { Authorization: ACC.basic, 'Content-Type': 'application/x-www-form-urlencoded' }).then(function (t) {
      var j = parseJSON(t); if (!j || !j.access_token) throw new Error('انتهت الجلسة'); saveTokens(j);
    });
  }
  function accLogout() { store('acct', null); }
  // طلب لسيرفر سينمانا باسم المستخدم (الموقع يرسل الرمز بدون كلمة Bearer)
  function userApi(method, path, params, bearer) {
    if (!loggedIn()) return Promise.reject(new Error('مو مسجّل'));
    var go2 = function () {
      var a = acct(), h = { Authorization: (bearer ? 'Bearer ' : '') + a.access };
      var url = host(API_PATH + path), body = null;
      if (method === 'GET') { if (params) url += (url.indexOf('?') < 0 ? '?' : '&') + form(params); }
      else { body = form(params || {}); h['Content-Type'] = 'application/x-www-form-urlencoded'; }
      return req(method, url, body, h).then(parseJSON);
    };
    var pre = Date.now() > (acct().exp || 0) ? accRefresh() : Promise.resolve();
    return pre.then(go2).catch(function (e) {
      if (e.status === 401 && !bearer) return userApi(method, path, params, true);
      if (e.status === 401) return accRefresh().then(go2);
      throw e;
    });
  }
  var KIND = { history: 1, watchlist: 2, favorites: 3, continueW: 6 };
  function accAdd(kind, nb) { if (loggedIn()) userApi('POST', 'addToHistory', { kind: kind, videoId: nb }).catch(function () {}); }
  function accRemove(kind, nb) { if (loggedIn()) userApi('POST', 'removeFromHistory', { kind: kind, videoId: nb }).catch(function () {}); }
  function accList(kind) {
    return userApi('POST', 'history', { kind: kind, pageNumber: 0, sortParam: 'desc', level: 0 }).then(function (d) { return mapList(d && (d.data || d)); });
  }
  function accContinue() { return userApi('GET', 'continueWatching/level/0/itemPerPage/24/page/0').then(function (d) { return mapList(d); }); }

  function renderLogin() {
    var f = { user: '', pass: '' }, field = 'user', lang = 'en', caps = false, show = false;
    view.innerHTML = '<div class="page"><div class="page-title">☁️ تسجيل الدخول بحساب سينمانا (شبكتي)</div>' +
      '<p class="hint" style="font-size:24px;color:#9fb0c2;line-height:1.6">نفس حسابك بتطبيق سينمانا بالموبايل. كلمة السر ما تنحفظ بالتلفزيون، ينحفظ بس رمز الدخول.</p>' +
      '<div class="lg-fields"><button class="f lg-f on" data-f="user"><span>الإيميل أو اسم المستخدم</span><b id="lgU"></b></button>' +
      '<button class="f lg-f" data-f="pass"><span>كلمة السر</span><b id="lgP"></b></button></div>' +
      '<div class="kb" id="lkb"></div><div id="lgMsg" class="hint" style="font-size:26px;text-align:center;min-height:40px"></div></div>';
    var rows = { en: ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'], sym: ['1234567890', '@._-+!#$%&', '*?/=()[]{}', '~^|:;,\'"'] };
    function draw() {
      $('#lgU').textContent = f.user || ' ';
      $('#lgP').textContent = show ? (f.pass || ' ') : (f.pass.replace(/./g, '•') || ' ');
      $$('.lg-f', view).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-f') === field); });
    }
    function kb(focusA) {
      var r = rows[lang === 'sym' ? 'sym' : 'en'].map(function (row) {
        return '<div class="kb-row" dir="ltr">' + row.split('').map(function (c) {
          var ch = caps ? c.toUpperCase() : c;
          return '<button class="f key" data-c="' + esc(ch) + '">' + esc(ch) + '</button>';
        }).join('') + '</div>';
      });
      r.push('<div class="kb-row" dir="ltr"><button class="f key" data-a="caps">' + (caps ? 'abc' : 'ABC') + '</button>' +
        '<button class="f key" data-a="sym">' + (lang === 'sym' ? 'abc' : '@#&') + '</button>' +
        '<button class="f key" data-a="at">@</button><button class="f key" data-a="dot">.com</button>' +
        '<button class="f key del-k" data-a="del">' + DELICON + '</button><button class="f key" data-a="show">' + (show ? '🙈 إخفاء' : '👁 إظهار') + '</button>' +
        '<button class="f key go-k" data-a="go">دخول</button></div>');
      $('#lkb').innerHTML = r.join('');
      $$('#lkb .key').forEach(function (b) {
        b.onclick = function () {
          var c = b.getAttribute('data-c'), a = b.getAttribute('data-a');
          if (c) f[field] += c;
          else if (a === 'at') f[field] += '@';
          else if (a === 'dot') f[field] += '.com';
          else if (a === 'del') f[field] = f[field].slice(0, -1);
          else if (a === 'caps') { caps = !caps; kb('caps'); return; }
          else if (a === 'sym') { lang = lang === 'sym' ? 'en' : 'sym'; kb('sym'); return; }
          else if (a === 'show') { show = !show; kb('show'); draw(); return; }
          else if (a === 'go') { submit(); return; }
          draw();
        };
      });
      if (focusA) focus($('#lkb .key[data-a="' + focusA + '"]'));
    }
    function submit() {
      if (!f.user || !f.pass) { $('#lgMsg').textContent = 'اكتب الإيميل وكلمة السر'; return; }
      $('#lgMsg').textContent = 'جاري الدخول…';
      accLogin(f.user.trim(), f.pass).then(function () {
        f.pass = '';
        toast('✅ أهلاً ' + (acct().name || ''), 3000);
        back();
      }).catch(function (e) {
        f.pass = ''; draw();
        $('#lgMsg').textContent = e.status === 400 || e.status === 401 ? '❌ الإيميل أو كلمة السر غلط' : '❌ ما زبط: ' + e.message;
      });
    }
    $$('.lg-f', view).forEach(function (b) { b.onclick = function () { field = b.getAttribute('data-f'); draw(); focus($('#lkb .key')); }; });
    view._typing = function (e) { if (e.key && e.key.length === 1) { f[field] += e.key; draw(); return true; } return false; };
    draw(); kb(); focus($('.lg-f'));
  }

  /* ================= 🎞️ سلاسل الأفلام ================= */
  // سينمانا ما معبّية بيانات السلاسل، فنكتشفها من اسم الفلم الإنجليزي (مثل "John Wick: Chapter 2")
  function seriesBase(t) {
    t = String(t || '').trim();
    if (!t) return '';
    var b = t.split(':')[0];
    b = b.replace(/\s+(and|&)\s+the\s+.*$/i, '');
    b = b.replace(/\s+(part|chapter|vol\.?|volume)\s*[\divx]+.*$/i, '');
    b = b.replace(/\s+([0-9]+|ii|iii|iv|v|vi|vii|viii|ix|x)$/i, '');
    b = b.replace(/\s*\(\d{4}\)$/, '').trim();
    return b.length >= 3 ? b : '';
  }
  function renderCollection(it, me) {
    if (it.series) return;
    tmMatchItem(it).then(function (r) {
      if (current !== me) return;
      if (r && r.col && isKids()) kidsColAdd([it]);
      if (r && r.col) tmCollection(it, r, me).then(function (ok) { if (!ok && current === me) nameCollection(it, me); });
      else nameCollection(it, me);
    });
  }
  // 🎞️ سلسلة الأفلام من TMDB: كل الأجزاء بالترتيب، الموجود بسينمانا يشتغل والباقي رمادي
  function tmCollection(it, r, me) {
    return tmdb('collection/' + r.col, { language: 'ar' }, 7 * 864e5).then(function (c) {
      var parts = (c.parts || []).filter(function (x) { return x.release_date; })
        .sort(function (a, b) { return a.release_date < b.release_date ? -1 : a.release_date > b.release_date ? 1 : 0; });
      if (parts.length < 2) return false;
      return pool(parts.map(function (pt) { return function () { return pt.id === r.id ? Promise.resolve(it) : tmToCinemana(pt, 'movie'); }; }), 4).then(function (found) {
        var box = $('#colRow'); if (current !== me || !box) return true;
        var idx = -1; parts.forEach(function (pt, i) { if (pt.id === r.id) idx = i; });
        var n = parts.length, today = new Date().toISOString().slice(0, 10);
        box.innerHTML = '<div class="row"><div class="row-h"><h2>🎞️ ' + esc(c.name || 'السلسلة') + ' <small class="part-of">' +
          (idx >= 0 ? 'هذا الجزء ' + (idx + 1) + ' من ' + n : n + ' أجزاء') + '</small></h2></div><div class="cards">' +
          parts.map(function (pt, i) {
            var x = found[i], tag = '<span class="part-n">' + (i + 1) + '</span>';
            if (x) return cardHTML(x.nb === it.nb ? Object.assign({}, x, { cats: ['◀ هذا الفلم'] }) : x, tag);
            var soon = pt.release_date > today;
            return '<button class="f card missing" data-tmissing="' + (soon ? 'soon' : '1') + '"><div class="poster">' +
              (pt.poster_path ? '<img loading="lazy" decoding="async" src="' + esc(tmImg(pt.poster_path)) + '" onerror="this.style.visibility=\'hidden\'">' : '') + tag + '</div>' +
              '<div class="t">' + esc(pt.title || pt.original_title) + '</div><div class="m"><span class="c">' +
              (soon ? '🗓️ ينزل ' + pt.release_date : 'مو موجود بسينمانا' + (tmYear(pt) ? '، ' + tmYear(pt) : '')) + '</span></div></button>';
          }).join('') + '</div></div><div class="tm-credit">معلومات السلسلة من TMDB</div>';
        bindCards(box);
        $$('[data-tmissing]', box).forEach(function (b) {
          b.onclick = function () { toast(b.getAttribute('data-tmissing') === 'soon' ? 'هذا الجزء بعده ما نازل' : 'هذا الجزء مو موجود بسينمانا حالياً', 3000); };
        });
        for (var k = idx + 1; k < n && idx >= 0; k++) if (found[k]) { it.nextPart = found[k]; break; }
        if (it.nextPart && $('#acts') && !$('#nextPartBtn')) {
          $('#acts').insertAdjacentHTML('beforeend', '<button class="f btn alt" id="nextPartBtn">⏭ الجزء الجاي</button>');
          $('#nextPartBtn').onclick = function () { openDetails(it.nextPart.nb, false); };
        }
        return true;
      });
    }).catch(function () { return false; });
  }
  // 🎞️ صفحة سلسلة: كل الأجزاء بالترتيب (الجزء 1، 2، 3…). تنجاب بس من تنفتح
  function partCards(parts, found) {
    var today = new Date().toISOString().slice(0, 10);
    return parts.map(function (pt, i) {
      var x = found[i], tag = '<span class="part-n">' + (i + 1) + '</span>';
      if (x) return cardHTML(x, tag);
      var soon = pt.release_date > today;
      return '<button class="f card missing" data-tmissing="' + (soon ? 'soon' : '1') + '"><div class="poster">' +
        (pt.poster_path ? '<img loading="lazy" decoding="async" src="' + esc(tmImg(pt.poster_path)) + '" onerror="this.style.visibility=\'hidden\'">' : '') + tag + '</div>' +
        '<div class="t">' + esc(pt.title || pt.original_title) + '</div><div class="m"><span class="c">' +
        (soon ? '🗓️ ينزل ' + pt.release_date : 'مو موجود بسينمانا' + (tmYear(pt) ? '، ' + tmYear(pt) : '')) + '</span></div></button>';
    }).join('');
  }
  function bindMissing(box) {
    $$('[data-tmissing]', box).forEach(function (b) {
      b.onclick = function () { toast(b.getAttribute('data-tmissing') === 'soon' ? 'هذا الجزء بعده ما نازل' : 'هذا الجزء مو موجود بسينمانا حالياً', 3000); };
    });
  }
  function renderColPage(col, title) {
    var me = current;
    view.innerHTML = '<div class="page"><div class="page-title">🎞️ ' + esc(title || 'السلسلة') + '</div><div class="msg">جاري تحميل الأجزاء…</div></div>';
    tmdb('collection/' + col, { language: 'ar' }, 7 * 864e5).then(function (c) {
      var parts = (c.parts || []).filter(function (x) { return x.release_date; })
        .sort(function (a, b) { return a.release_date < b.release_date ? -1 : a.release_date > b.release_date ? 1 : 0; });
      return pool(parts.map(function (pt) { return function () { return tmToCinemana(pt, 'movie'); }; }), 4).then(function (found) {
        if (current !== me) return;
        var have = found.filter(Boolean).length;
        view.innerHTML = '<div class="page"><div class="page-title">🎞️ ' + esc(c.name || title || 'السلسلة') + ' <small class="part-of">' + parts.length + ' أجزاء، موجود ' + have + '</small></div>' +
          '<div class="grid" id="g">' + partCards(parts, found) + '</div><div class="tm-credit">معلومات السلسلة من TMDB</div></div>';
        bindCards(); bindMissing(view); focus($('.card', view));
      });
    }).catch(function (e) { if (current === me) { view.innerHTML = errorBox(e); bindRetry(); } });
  }
  // فهرس سلاسل الأطفال (محفوظ، حده 40): من الأفلام اللي انطابقت ويا TMDB وطلع إلها سلسلة
  function kidsColAdd(items) {
    var ix = store('kidsCols') || {}, ch = false;
    items.forEach(function (it) {
      var r = tmRec(it); if (!r || !r.col || it.series || !kidsOk(it)) return;
      var o = ix[r.col];
      if (!o || (+it.year || 9999) < (+o.year || 9999)) { ix[r.col] = { nb: it.nb, title: it.title, thumb: it.thumb || it.img, year: it.year, at: Date.now() }; ch = true; }
    });
    var ks = Object.keys(ix);
    if (ks.length > 40) { ks.sort(function (a, b) { return ix[a].at - ix[b].at; }).slice(0, ks.length - 40).forEach(function (k) { delete ix[k]; }); ch = true; }
    if (ch) store('kidsCols', ix);
    return ix;
  }
  // معلومات TMDB بصفحة التفاصيل: التقييم وعدد المصوتين، البلد، والتصنيف إذا سينمانا ما عطته
  /* ---- حالة المسلسل يم اسمه: مستمر / مكتمل / انلغى، وهل سينمانا نزلت كل الحلقات ----
     طلب واحد بس بصفحة التفاصيل (ونفس الطلب اللي تسويه المطابقة، فغالباً من الذاكرة) */
  var TM_ST = { 'Returning Series': ['on', '🟢 مستمر، اكو حلقات جاية'], 'In Production': ['on', '🟡 قيد الإنتاج'], Planned: ['on', '🟡 قيد الإنتاج'],
    Pilot: ['on', '🟡 قيد الإنتاج'], Ended: ['done', '✅ مكتمل، ما بيه مواسم جديدة'], Canceled: ['off', '⛔ انلغى، ما راح يكمل'] };
  // تفاصيل العمل من TMDB ويا التصنيف العمري بنفس الطلب (المطابقة والحالة يستخدمونه، فطلب واحد بس)
  function tmFull(t, id) { return tmdb(t + '/' + id, { language: 'ar', append_to_response: t === 'tv' ? 'content_ratings' : 'release_dates' }, 7 * 864e5); }
  // العمر: 0 = لكل الأعمار، وإلا أقل عمر. نفضّل التصنيف الأمريكي، وإذا ماكو أي بلد بيه رقم
  var AGE_US = { G: 0, PG: 7, 'PG-13': 13, R: 17, 'NC-17': 18, 'TV-Y': 0, 'TV-Y7': 7, 'TV-G': 0, 'TV-PG': 7, 'TV-14': 14, 'TV-MA': 17, U: 0, UC: 0 };
  function tmAge(d, t) {
    var list = [];
    if (t === 'tv') ((d.content_ratings || {}).results || []).forEach(function (x) { list.push({ c: x.iso_3166_1, r: x.rating }); });
    else ((d.release_dates || {}).results || []).forEach(function (x) { (x.release_dates || []).forEach(function (y) { if (y.certification) list.push({ c: x.iso_3166_1, r: y.certification }); }); });
    var age = function (r) { r = String(r || '').trim().toUpperCase(); if (AGE_US[r] != null) return AGE_US[r]; var m = r.match(/^(\d{1,2})/); return m ? +m[1] : null; };
    var us = list.filter(function (x) { return x.c === 'US' && age(x.r) != null; })[0];
    if (us) return age(us.r);
    var a = list.map(function (x) { return age(x.r); }).filter(function (x) { return x != null; });
    return a.length ? Math.max.apply(null, a.slice(0, 5)) : null;
  }
  function ageTxt(a) { return a == null ? '' : a === 0 ? 'لكل الأعمار' : '+' + a; }
  function tmStatus(it, r, me) {
    if (!it.series || r.t !== 'tv') return;
    Promise.all([tmFull('tv', r.id), api('videoSeason/id/' + (it.root || it.nb)).catch(function () { return null; })]).then(function (x) {
      var d = x[0] || {}, st = TM_ST[d.status], h = $('.det .info h1', view);
      if (!st || !h || current !== me || $('.st-badge', view)) return;
      var txt = st[1], cls = st[0], le = d.last_episode_to_air, ne = d.next_episode_to_air;
      if (ne && ne.air_date) { var dt = ne.air_date.split('-'); txt += ' · الحلقة الجاية ' + (+dt[2]) + '/' + (+dt[1]); }
      // نقارن آخر حلقة نازلة بالعالم ويا آخر حلقة بسينمانا
      var eps = x[1] ? asList(x[1]) : [];
      if (le && eps.length) {
        var ms = 0, me2 = 0;
        eps.forEach(function (o) { var sn = +o.season || 1, en = +o.episodeNummer || 0; if (sn > ms) { ms = sn; me2 = en; } else if (sn === ms && en > me2) me2 = en; });
        var miss = le.season_number > ms || (le.season_number === ms && le.episode_number > me2);
        if (miss) { txt += ' · ⏳ سينمانا بعدها ما نزلت الكل: موجود لحد الموسم ' + ms + ' الحلقة ' + me2; if (cls === 'done') cls = 'part'; }
        else if (cls === 'done') txt = '✅ مكتمل وكل حلقاته موجودة';
      }
      h = $('.det .info .en', view) || h;
      h.insertAdjacentHTML('afterend', '<div class="st-badge st-' + cls + '">' + esc(txt) + '</div>');
    }).catch(function () {});
  }
  function tmDetails(it, me) {
    tmMatchItem(it).then(function (r) {
      if (!r || current !== me) return;
      tmStatus(it, r, me);
      var meta = $('.det .meta', view);
      if (meta && r.a != null && !$('.age', meta)) meta.insertAdjacentHTML('afterbegin', '<span class="age age' + (r.a >= 16 ? 'h' : r.a >= 12 ? 'm' : 'l') + '">' + ageTxt(r.a) + '</span>');
      if (meta && r.n && !$('.tmdb', meta)) meta.insertAdjacentHTML('beforeend', tmBadge(r) + '<span class="tm-n">' + r.n + ' مصوّت' + (r.n < 50 ? ' (قليل)' : '') + '</span>');
      var cs = (r.c || []).map(function (c) { return TM_COUNTRY[c]; }).filter(Boolean);
      if (meta && cs.length) meta.insertAdjacentHTML('beforeend', '<span>🌍 ' + esc(uniq(cs).slice(0, 3).join('، ')) + '</span>');
      if (!(it.cats || []).length && (r.g || []).length) {
        var info = $('.det .info h1', view);
        var names = r.g.map(function (g) { return TM_GENRES[g]; }).filter(Boolean);
        if (info && names.length && !$('.det .cats', view)) $('.det .meta', view).insertAdjacentHTML('afterend', '<div class="cats">' + names.map(function (n) { return '<span>' + esc(n) + '</span>'; }).join('') + '</div>');
      }
    });
  }
  function nameCollection(it, me) {
    if (!it.en) return;
    var base = seriesBase(it.en); if (!base) return;
    api('AdvancedSearch?' + qs({ level: 0, videoTitle: base, staffTitle: '', year: '1900,2100', page: 0, type: 'movies' }), 60 * 60e3).then(function (d) {
      if (current !== me) return;
      var lb = base.toLowerCase(), seen = {};
      var l = mapList(d).filter(function (x) {
        var e = String(x.en || '').toLowerCase();
        if (seen[x.nb] || !(e === lb || e.indexOf(lb + ' ') === 0 || e.indexOf(lb + ':') === 0)) return false;
        if (/anniversary|making of|behind the|reunion|documentary/i.test(x.en)) return false;
        seen[x.nb] = 1; return true;
      }).sort(function (a, b) { return (+a.year || 0) - (+b.year || 0); });
      if (l.length < 2) return;
      var box = $('#colRow'); if (!box) return;
      box.innerHTML = rowHTML('🎞️ أفلام السلسلة (' + l.length + ')', l.map(function (x) { return x.nb === it.nb ? Object.assign({}, x, { cats: ['◀ هذا الفلم'] }) : x; }));
      bindCards(box);
    }).catch(function () {});
  }

  /* ================= 🎬 TMDB (البيانات والصور من themoviedb.org) ================= */
  var TM = 'https://api.themoviedb.org/3/', TMIMG = 'https://image.tmdb.org/t/p/';
  function tmKey() { return store('tmdbKey') || window.CINEMANA_TMDB_KEY || ''; }
  function tmOn() { return !!tmKey() && !store('tmdbOff'); }
  function tmImg(path, size) { return path ? TMIMG + (size || 'w342') + path : ''; }
  // طابور بسيط حتى ما نتجاوز حدود TMDB (~40 طلب بالثانية) وما نخنق التلفزيون
  var TMEM = {}, tmQ = [], tmRun = 0;
  function tmPump() {
    while (tmRun < 6 && tmQ.length) {
      var job = tmQ.shift(); tmRun++;
      job().then(function () { tmRun--; tmPump(); }, function () { tmRun--; tmPump(); });
    }
  }
  function tmdb(path, params, ttl) {
    if (!tmOn()) return Promise.reject(new Error('TMDB مطفي'));
    var key = path + '?' + qs(params || {}), hit = TMEM[key];
    if (hit && Date.now() - hit.t < (ttl || 6 * 3600e3)) return hit.p;
    var p = new Promise(function (ok, bad) {
      tmQ.push(function () {
        var r = xhr(TM + path + '?' + qs(Object.assign({ api_key: tmKey() }, params || {}))).then(function (t) { return typeof t === 'string' ? JSON.parse(t) : t; });
        r.then(ok, bad); return r;
      });
      tmPump();
    });
    TMEM[key] = { t: Date.now(), p: p };
    p.catch(function () { delete TMEM[key]; });
    var ks = Object.keys(TMEM); if (ks.length > 600) ks.slice(0, 200).forEach(function (k) { delete TMEM[k]; });
    return p;
  }
  // كاش دائمي لقوائم TMDB الثقيلة (الممثلين، الجواهر…): يرجع آخر نسخة فوراً ويتحدث بالخلفية إذا قدمت
  function tmCached(name, maxAge, loader) {
    var c = store('tc:' + name);
    var fresh = function () { return loader().then(function (v) { try { store('tc:' + name, { t: Date.now(), v: v }); } catch (e) { /* full */ } return v; }); };
    if (c && c.v) { if (Date.now() - c.t > maxAge) fresh().catch(function () {}); return Promise.resolve(c.v); }
    return fresh();
  }
  function uniq(a) { var s = {}; return a.filter(function (x) { if (x == null || s[x]) return false; s[x] = 1; return true; }); }
  function tmNormT(s) { return String(s || '').replace(/[\u0640\u064B-\u065F]/g, '').toLowerCase().replace(/&/g, 'and').replace(/^(the|a|an)\s+/, '').replace(/[^a-z0-9ء-ي]+/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); }
  function tmYear(r) { return +(String((r && (r.release_date || r.first_air_date)) || '').slice(0, 4)) || 0; }
  var TM_GENRES = { 28: 'أكشن', 12: 'مغامرة', 16: 'رسوم متحركة', 35: 'كوميدي', 80: 'جريمة', 99: 'وثائقي', 18: 'دراما', 10751: 'عائلي', 14: 'فانتازيا',
    36: 'تاريخي', 27: 'رعب', 10402: 'موسيقي', 9648: 'غموض', 10749: 'رومانسي', 878: 'خيال علمي', 53: 'إثارة', 10752: 'حربي', 37: 'غربي',
    10759: 'أكشن ومغامرة', 10762: 'أطفال', 10765: 'خيال علمي وفانتازيا', 10768: 'حرب وسياسة', 10764: 'واقعي', 10766: 'مسلسل طويل' };
  var TM_COUNTRY = { EG: 'مصر', SA: 'السعودية', KW: 'الكويت', AE: 'الإمارات', BH: 'البحرين', QA: 'قطر', OM: 'عُمان', IQ: 'العراق', SY: 'سوريا',
    LB: 'لبنان', JO: 'الأردن', PS: 'فلسطين', MA: 'المغرب', TN: 'تونس', DZ: 'الجزائر', US: 'أمريكا', GB: 'بريطانيا', FR: 'فرنسا', DE: 'ألمانيا',
    ES: 'إسبانيا', IT: 'إيطاليا', TR: 'تركيا', KR: 'كوريا', JP: 'اليابان', CN: 'الصين', IN: 'الهند', MX: 'المكسيك', CA: 'كندا', RU: 'روسيا', IR: 'إيران' };

  /* ---- مطابقة عمل سينمانا ← TMDB (بالـ IMDb إذا موجود، وإلا بالاسم + السنة) ---- */
  var TMM = null, tmSaveT = 0, tmPend = {};
  function tmMatches() { if (!TMM) TMM = store('tmMatch') || {}; return TMM; }
  function tmSave() {
    clearTimeout(tmSaveT);
    tmSaveT = setTimeout(function () {
      if (Date.now() - keyAt < 1500) { tmSave(); return; }   // حفظ كبير: مو وانت تضغط
      var m = tmMatches(), ks = Object.keys(m);
      if (ks.length > 2500) ks.sort(function (a, b) { return (m[a].at || 0) - (m[b].at || 0); }).slice(0, ks.length - 2000).forEach(function (k) { delete m[k]; });
      store('tmMatch', m);
    }, 12000);
  }
  function tmRec(it) { var r = it && tmMatches()[it.root || it.nb]; return r && !r.none ? r : null; }
  function tmPick(list, titles, y, kind) {
    var nts = titles.map(tmNormT).filter(Boolean), best = null;
    (list || []).forEach(function (r) {
      var ry = tmYear(r), names = [r.title, r.original_title, r.name, r.original_name].map(tmNormT);
      if (y && ry && Math.abs(ry - y) > 1) return;
      if (!names.some(function (n) { return n && nts.indexOf(n) >= 0; })) return;
      if (!best || (r.popularity || 0) > (best.popularity || 0)) best = r;
    });
    return best ? { id: best.id, t: kind } : null;
  }
  function tmSearchMatch(it, type) {
    var y = +it.year || 0, en = it.en && !/[؀-ۿ]/.test(it.en) ? it.en : '';
    var ar = /[؀-ۿ]/.test(it.title || '') ? it.title : '';
    var other = type === 'tv' ? 'movie' : 'tv';
    var tryOne = function (kind, q, lang) {
      if (!q) return Promise.resolve(null);
      var prm = { query: q, include_adult: false }; if (lang) prm.language = lang;
      return tmdb('search/' + kind, prm, 30 * 864e5).then(function (d) { return tmPick(d && d.results, [q, it.en, it.title], y, kind); });
    };
    return tryOne(type, en).then(function (r) { return r || tryOne(type, ar, 'ar'); })
      .then(function (r) { return r || tryOne(other, en); });
  }
  function tmMatchItem(it) {
    if (!it || !it.nb || !tmOn()) return Promise.resolve(null);
    var key = it.root || it.nb, m = tmMatches()[key];
    var src = it.root && cache[it.root] ? cache[it.root] : it;
    var type = src.series || it.root ? 'tv' : 'movie';
    var imdb = String((src.raw && (src.raw.imdbUrlRef || src.raw.imdb)) || '').match(/tt\d+/);
    // «ما لكيناه» بالاسم ما يمنع نجرب برقم IMDb لما يصير عندنا (صفحة التفاصيل)
    var retry = m && m.none && imdb && !m.im, noAge = m && !m.none && !m.lite && m.a === undefined;
    if (noAge) m = { lite: 1, id: m.id, t: m.t };
    if (m && !m.lite && !retry && (!m.none || Date.now() - m.at < 7 * 864e5)) return Promise.resolve(m.none ? null : m);
    if (tmPend[key]) return tmPend[key];
    var known = m && m.lite ? { id: m.id, t: m.t } : null;
    var find = known ? Promise.resolve(known) : imdb ? tmdb('find/' + imdb[0], { external_source: 'imdb_id' }, 30 * 864e5).then(function (d) {
      var a = (d && (type === 'tv' ? d.tv_results : d.movie_results)) || [], b = (d && (type === 'tv' ? d.movie_results : d.tv_results)) || [];
      var r = a[0] || b[0];
      return r ? { id: r.id, t: r.title != null ? 'movie' : 'tv' } : null;
    }).catch(function () { return null; }) : Promise.resolve(null);
    var p = find.then(function (r) { return r || tmSearchMatch(src, type); }).then(function (r) {
      if (!r) { tmMatches()[key] = { none: 1, im: !!imdb, at: Date.now() }; tmSave(); return null; }
      return tmFull(r.t, r.id).then(function (d) {
        var rec = { id: r.id, t: r.t, a: tmAge(d, r.t), ol: d.original_language || '', g: (d.genres || []).map(function (g) { return g.id; }),
          c: uniq((d.production_countries || []).map(function (c) { return c.iso_3166_1; }).concat(d.origin_country || [])),
          v: Math.round((d.vote_average || 0) * 10) / 10, n: d.vote_count || 0,
          col: d.belongs_to_collection ? d.belongs_to_collection.id : 0, at: Date.now() };
        tmMatches()[key] = rec; tmSave(); return rec;
      });
    }).catch(function () { return null; });
    tmPend[key] = p; p.then(function () { delete tmPend[key]; });
    return p;
  }

  /* ---- العكس: عمل من TMDB ← نفس العمل بسينمانا (بالاسم + السنة) ---- */
  var TMC = null, tmcSaveT = 0, tmcPend = {};
  function tmCin() {
    if (!TMC) {
      TMC = store('tmCin') || {};
      // 2.10.0: مرة وحدة: نمسح «ما موجود» القديمة (بعضها انحفظ من طلب فاشل) حتى ينعاد البحث عنها
      if (!store('tmcFix1')) { Object.keys(TMC).forEach(function (k) { if (TMC[k] && !TMC[k].it) delete TMC[k]; }); store('tmcFix1', 1); tmcSave(); }
    }
    return TMC;
  }
  function tmcSave() {
    clearTimeout(tmcSaveT);
    tmcSaveT = setTimeout(function () {
      if (Date.now() - keyAt < 1500) { tmcSave(); return; }
      var m = tmCin(), ks = Object.keys(m);
      if (ks.length > 3000) ks.sort(function (a, b) { return (m[a].at || 0) - (m[b].at || 0); }).slice(0, ks.length - 2500).forEach(function (k) { delete m[k]; });
      store('tmCin', m);
    }, 2000);
  }
  function lite(x) { return { nb: x.nb, title: x.title, en: x.en, img: x.img, thumb: x.thumb, year: x.year, stars: x.stars, series: x.series, cats: (x.cats || []).slice(0, 2), root: x.root }; }
  // deep (2.10.1، أشرطة العربي بس): إذا ما لگيناه بالمستوى الأساسي نجرب level 1 (الأعمال المخفية بالتطبيق الرسمي)
  function tmToCinemana(r, kind, deep) {
    kind = kind || (r.title != null ? 'movie' : 'tv');
    var key = kind[0] + r.id, m = tmCin()[key], pk = key + (deep ? 'd' : '');
    // deep: «ما موجود» تنقبل بس إذا انحفظت بالبحث العميق الجديد (d=2: المستويين والسيرفرين)
    if (m && (m.it || (Date.now() - m.at < 5 * 864e5 && (!deep || m.d === 2)))) { if (m.it) remember([m.it]); return Promise.resolve(m.it || null); }
    if (tmcPend[pk]) return tmcPend[pk];
    var y = tmYear(r), series = kind === 'tv';
    var titles = uniq([r.original_title || r.original_name, r.title || r.name, r.en].filter(Boolean));
    titles.sort(function (a, b) { return (/[؀-ۿ]/.test(a) ? 1 : 0) - (/[؀-ۿ]/.test(b) ? 1 : 0); });
    var nts = titles.map(tmNormT), err = 0;
    var tryT = function (i, lv, t) {
      if (i >= titles.length || i > (t ? 1 : 2)) return Promise.resolve(null);
      var q = titles[i].replace(/[:\-–—].*$/, '').trim() || titles[i];
      var path = 'AdvancedSearch?' + qs({ level: lv || 0, videoTitle: q, staffTitle: '', year: y ? (y - 1) + ',' + (y + 1) : '1900,2100', page: 0, type: series ? 'series' : 'movies' });
      // t: السيرفر الثاني (2.10.3). فشله ما يحسب خطأ: إذا ذاك السيرفر عطلان ما نعيد كل مرة
      return (t ? apiAt(path, t, 6 * 3600e3) : api(path, 6 * 3600e3))
        .then(function (d) { return mapList(d, series); }).catch(function () { if (!t) err++; return []; }).then(function (l) {
          var hit = l.filter(function (x) {
            if (y && x.year && Math.abs(+x.year - y) > 1) return false;
            var ns = [tmNormT(x.en), tmNormT(x.title), tmNormT(x.raw && x.raw.other_title)];
            return ns.some(function (n) { return n && nts.indexOf(n) >= 0; });
          })[0];
          return hit || tryT(i + 1, lv, t);
        });
    };
    // 2.10.3: البحث (2.10.2) لگى المخفي الجديد بالسيرفر الثاني، فالأشرطة العربية (deep) تجربه هم: level 0 و 1
    // 2.10.4: الثلاث محاولات الباقية سوا بنفس الوقت (چانت وحدة ورا الثانية، و«عرض المزيد» بطيء)، وناخذ أول وحدة لگت
    var ot = otherTld(tld());
    var p = tryT(0, 0).then(function (x) {
      if (x || !deep || err) return x;
      return Promise.all([tryT(0, 1), tryT(0, 0, ot), tryT(0, 1, ot)]).then(function (h) { return h[0] || h[1] || h[2] || null; });
    }).then(function (x) {
      // 2.10.0: إذا طلب البحث فشل (نت مقطوع، الآيفون سكّر التطبيق بالخلفية) لا نحفظ «ما موجود» 5 أيام: چان الفلم يختفي من الأشرطة
      if (!x && err) return null;
      tmCin()[key] = { it: x ? lite(x) : null, at: Date.now(), d: deep ? 2 : (m && m.d) || 0 }; tmcSave();
      if (x) tmMatches()[x.root || x.nb] = tmMatches()[x.root || x.nb] || { id: r.id, t: kind, ol: r.original_language || '', g: r.genre_ids || [], c: r.origin_country || [], v: Math.round((r.vote_average || 0) * 10) / 10, n: r.vote_count || 0, col: 0, at: Date.now(), lite: 1 };
      return x;
    });
    tmcPend[pk] = p; p.then(function () { delete tmcPend[pk]; });
    return p;
  }
  // قائمة نتائج TMDB ← الموجود منها بسينمانا (بنفس الترتيب)
  // ينتظر لحد ما توكف ضغط (1.2 ثانية): شغل الخلفية ما يصير وانت تتنقل
  function idleP() { return new Promise(function (ok) { (function w() { if (Date.now() - keyAt < 1200) setTimeout(w, 500); else ok(); })(); }); }
  // bg: شغل خلفية (أشرطة الرئيسية): 2 سوا بس، وكل وحدة تنتظر لحد ما توكف ضغط
  function tmRow(results, kind, max, bg) {
    var l = (results || []).slice(0, max || 30);
    return pool(l.map(function (r) { return function () { return (bg ? idleP() : Promise.resolve()).then(function () { return tmToCinemana(r, kind || r.media_type); }); }; }), bg ? 2 : 4).then(function (rs) {
      var seen = {}; return rs.filter(function (x) { if (!x || seen[x.nb]) return false; seen[x.nb] = 1; return true; });
    });
  }

  /* ---- شارة تقييم TMDB على الكروت: نطابق الكروت الظاهرة بالخلفية وبهدوء ---- */
  var tmCardQ = [], tmCardBusy = 0, tmCardN = 0;
  function dropCardQ() { tmCardQ.forEach(function (c) { c._tm = 0; }); tmCardQ = []; }
  function tmBadge(r) {
    if (!r || !r.n) return '';
    return '<span class="tmdb' + (r.n < 50 ? ' few' : '') + '" title="TMDB"><b>TMDB</b>' + r.v.toFixed(1) + '</span>';
  }
  function tmQueueCards(root) {
    if (!tmOn()) return;
    $$('.card[data-nb]', root || view).forEach(function (c) {
      if (c._tm) return; c._tm = 1;
      var it = cache[c.getAttribute('data-nb')]; if (!it) return;
      var r = tmRec(it); if (r) { tmPutBadge(c, r); if (!(isKids() && r.a === undefined)) return; }
      if (!r && tmMatches()[it.root || it.nb]) return;   // سبق وما لكيناه
      tmCardQ.push(c);
    });
    if (tmCardN >= 500) dropCardQ();   // وصلنا الحد: لا نخلي كروت معلّگة بالذاكرة
    else if (tmCardQ.length > 80) { tmCardQ.slice(0, tmCardQ.length - 80).forEach(function (c) { c._tm = 0; }); tmCardQ = tmCardQ.slice(-80); }   // بس الأحدث (اللي قدامك)
    tmCardPump();
  }
  function tmPutBadge(c, r) {
    hudMark('شارة TMDB');
    var m = $('.m', c); if (m && !$('.tmdb', m) && r.n) m.insertAdjacentHTML('beforeend', tmBadge(r));
    var p = $('.poster', c); if (p && r.a != null && isKids() && !$('.ageb', p)) p.insertAdjacentHTML('beforeend', '<span class="ageb">' + ageTxt(r.a) + '</span>');
    if (isKids()) { var it = cache[c.getAttribute('data-nb')]; if (it && !kidsOk(it)) { var foc = document.activeElement === c, nx = c.nextElementSibling || c.previousElementSibling; c.style.display = 'none'; if (TVX && c.parentNode) slideTo(c.parentNode, slideX(c.parentNode)); if (foc && nx) focus(nx); } }   // طلع للكبار بعد المطابقة
  }
  // الشارات تنحط شوية شوية (3 كل 250ms) وبس إذا ماكو ضغط: قبل چانت 51 شارة تنحط بنفس اللحظة وتثقّل الضغطة الجاية
  var BQ = [], bqT = 0;
  function badgeQ(c, r) { BQ.push([c, r]); if (BQ.length > 120) BQ.splice(0, BQ.length - 120); if (!bqT) bqT = setTimeout(badgePump, 250); }
  function badgePump() {
    bqT = 0; if (!BQ.length) return;
    if (Date.now() - keyAt < 1200) { bqT = setTimeout(badgePump, 600); return; }
    BQ.splice(0, 3).forEach(function (x) { if (document.body.contains(x[0])) tmPutBadge(x[0], x[1]); });
    if (BQ.length) bqT = setTimeout(badgePump, 250);
  }
  var keyAt = 0;   // آخر ضغطة زر: وقت التنقل نأجل شغل الخلفية حتى الحركة تبقى خفيفة
  function tmCardPump() {
    if (Date.now() - keyAt < 900) { clearTimeout(tmCardPump._t); tmCardPump._t = setTimeout(tmCardPump, 900); return; }
    while (tmCardBusy < 2 && tmCardQ.length && tmCardN < 500) {
      var c = tmCardQ.pop();   // الأحدث أول (اللي قدامك هسه)
      if (!document.body.contains(c)) continue;
      tmCardBusy++; tmCardN++;
      (function (c) {
        tmMatchItem(cache[c.getAttribute('data-nb')]).then(function (r) { if (r) badgeQ(c, r); }).then(function () { tmCardBusy--; setTimeout(tmCardPump, 120); });
      })(c);
    }
  }

  /* ================= ⌨️ نافذة كتابة عامة (للبحث بالممثلين) ================= */
  function textEntry(title, init, cb, hint) {
    var box = $('#pick'), back0 = document.activeElement, q = init || '', lang = /[a-z]/i.test(q) ? 'en' : 'ar';
    function drawQ() { $('#teQ', box).innerHTML = q ? esc(q) + '<i class="caret"></i>' : '<span class="ph-t">' + esc(hint || 'اكتب هنا…') + '</span><i class="caret"></i>'; }
    function draw(fk) {
      box.innerHTML = '<div class="pick-in te"><h3>' + esc(title) + '</h3><div class="sbar"><button class="f micbtn" data-a="mic">🎤</button>' +
        '<button class="f key vlang" data-a="vl">' + (voiceLang() === 'en-US' ? 'EN' : 'ع') + '</button><div class="qbox" id="teQ"></div></div><div class="kb">' +
        KB[lang].map(function (r, ri) {
          return '<div class="kb-row" dir="' + (lang === 'ar' && ri ? 'rtl' : 'ltr') + '">' + r.split('').map(function (ch) { return '<button class="f key" data-c="' + esc(ch) + '">' + esc(ch) + '</button>'; }).join('') + '</div>';
        }).join('') + '<div class="kb-row"><button class="f key wide-k" data-a="space">مسافة</button><button class="f key del-k" data-a="del">⌫</button>' +
        '<button class="f key clr-k" data-a="clear">مسح</button><button class="f key" data-a="lang">' + (lang === 'ar' ? 'ABC' : 'عربي') + '</button>' +
        '<button class="f key go-k" data-a="go">✓ تم</button></div></div></div>';
      drawQ();
      $$('button', box).forEach(function (b) {
        b.onclick = function () {
          var c = b.getAttribute('data-c'), a = b.getAttribute('data-a');
          if (c) q += c;
          else if (a === 'space') { if (q && !/ $/.test(q)) q += ' '; }
          else if (a === 'del') q = q.slice(0, -1);
          else if (a === 'clear') q = '';
          else if (a === 'lang') { lang = lang === 'ar' ? 'en' : 'ar'; draw('lang'); return; }
          else if (a === 'vl') { store('voiceLang', voiceLang() === 'en-US' ? 'ar-IQ' : 'en-US'); b.textContent = voiceLang() === 'en-US' ? 'EN' : 'ع'; return; }
          else if (a === 'mic') { voiceInput(voiceLang(), function (t, fin) { q = t; drawQ(); if (fin && q.trim()) { box.hidden = true; cb(q.trim()); } }); return; }
          else if (a === 'go') { if (!q.trim()) return; box.hidden = true; cb(q.trim()); return; }
          drawQ();
        };
      });
      focus(fk ? $('[data-a="' + fk + '"]', box) : $('.kb .key', box));
    }
    box.hidden = false; draw();
    box._close = function () { box.hidden = true; if (back0) focus(back0); };
  }

  /* ================= 🗂️ Wikidata (أسماء عربية + المسرحيات) ================= */
  function wikidata(sparql, ttl) {
    var path = 'wd:' + sparql.length + ':' + sparql.slice(0, 40) + sparql.slice(-80);
    var hit = MEM[path]; if (hit && Date.now() - hit.t < (ttl || 864e5)) return hit.p;
    var p = xhr('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(sparql)).then(function (t) {
      var j = typeof t === 'string' ? JSON.parse(t) : t; return (j && j.results && j.results.bindings) || [];
    });
    MEM[path] = { t: Date.now(), p: p }; p.catch(function () { delete MEM[path]; });
    return p;
  }
  // tmdb person id ← الاسم العربي (Wikidata P4985)
  function arNames(ids) {
    var out = {}, chunks = [];
    for (var i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
    return Promise.all(chunks.map(function (ch) {
      return wikidata('SELECT ?tm ?l WHERE { VALUES ?tm {' + ch.map(function (x) { return '"' + (+x) + '"'; }).join(' ') +
        '} ?p wdt:P4985 ?tm. ?p rdfs:label ?l. FILTER(lang(?l)="ar") }', 7 * 864e5).then(function (rows) {
        rows.forEach(function (r) { if (r && r.tm && r.l) out[r.tm.value] = r.l.value; });
      }).catch(function () {});
    })).then(function () { return out; });
  }

  /* ================= 🎭 الممثلين ================= */
  function actorsList(kind) {
    if (kind === 'world') return tmCached('actW2', 7 * 864e5, function () {
      return Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(function (pg) { return tmdb('person/popular', { page: pg, language: 'ar' }).catch(function () { return {}; }); })).then(function (rs) {
        var l = [], seen = {};
        rs.forEach(function (d) { (d.results || []).forEach(function (p) {
          if (seen[p.id] || p.known_for_department !== 'Acting' || !p.profile_path) return;
          var kf = p.known_for || [], arN = kf.filter(function (w) { return w.original_language === 'ar'; }).length;
          if (kf.length && arN * 2 >= kf.length) return;   // هذا عربي
          seen[p.id] = 1;
          l.push({ id: p.id, n: p.name, img: p.profile_path, pop: Math.round(p.popularity || 0), kf: kf.slice(0, 3).map(function (w) { return w.title || w.name; }) });
        }); });
        return withAr(l.slice(0, 160));
      });
    });
    return tmCached('actA2', 7 * 864e5, function () {
      var works = function (type) {
        return Promise.all([1, 2, 3, 4].map(function (pg) {
          return tmdb('discover/' + type, { with_original_language: 'ar', sort_by: 'popularity.desc', page: pg }).catch(function () { return {}; });
        })).then(function (rs) { var l = []; rs.forEach(function (d) { l = l.concat(d.results || []); }); return l.slice(0, 50); });
      };
      return Promise.all([works('movie'), works('tv')]).then(function (w) {
        var all = w[0].map(function (x) { return { x: x, t: 'movie' }; }).concat(w[1].map(function (x) { return { x: x, t: 'tv' }; }));
        var score = {}, info = {};
        return pool(all.map(function (o) {
          return function () {
            return tmdb(o.t + '/' + o.x.id + (o.t === 'tv' ? '/aggregate_credits' : '/credits'), {}, 30 * 864e5).then(function (d) {
              (d.cast || []).slice(0, 10).forEach(function (c, i) {
                if (!c.profile_path) return;
                score[c.id] = (score[c.id] || 0) + (o.x.popularity || 1) / Math.sqrt(i + 1);
                info[c.id] = info[c.id] || { id: c.id, n: c.name, img: c.profile_path, pop: 0, kf: [], works: 0 };
                info[c.id].works++; if (info[c.id].kf.length < 3) info[c.id].kf.push(o.x.title || o.x.name);
              });
            }).catch(function () {});
          };
        }), 6).then(function () {
          var l = Object.keys(score).map(function (id) { var a = info[id]; a.pop = Math.round(score[id]); return a; })
            .filter(function (a) { return a.works >= 2 || a.pop > 40; }).sort(function (a, b) { return b.pop - a.pop; }).slice(0, 160);
          return withAr(l);
        });
      });
    });
  }
  function withAr(l) { return arNames(l.map(function (a) { return a.id; })).then(function (m) { l.forEach(function (a) { if (m[a.id]) a.ar = m[a.id]; }); return l; }); }
  function actName(a) { return a.ar || a.n; }
  // أعمال الممثل الموجودة بسينمانا. بحث سينمانا بالاسم «تقريبي» ويجيب أعمال غلط، فنتأكد:
  // ١) قائمة أعماله من TMDB هي المرجع، ونطابق كل عمل بسينمانا بالاسم + السنة
  // ٢) إذا TMDB ما يعرف أعمال كافية (ممثل عربي)، نبحث بسينمانا ونتأكد إن اسمه فعلاً بطاقم العمل (allVideoInfo)
  // onMore(list, done): إذا موجودة، نكمل نفحص باقي أعماله بالخلفية (دفعة 20 كل مرة) ونضيفها وانت بالصفحة
  function actorWorks(a, onMore, alive) {
    var cnt = store('actN4') || {};
    var bySt1 = function (name) {
      var one = function (type) {
        var out = [];
        return (function pg(p) {
          return api('AdvancedSearch?' + qs({ level: 0, videoTitle: '', staffTitle: name, year: '1900,2100', page: p, type: type }), 6 * 3600e3)
            .then(function (d) { return mapList(d, type === 'series'); }).catch(function () { return []; })
            .then(function (l) { out = out.concat(l); return l.length >= 12 && p < 9 ? pg(p + 1) : out; });
        })(0);
      };
      return Promise.all([one('movies'), one('series')]).then(function (r) { return r[0].concat(r[1]); });
    };
    // نبحث بالاسمين (الإنكليزي والعربي): سينمانا تكتب أسماء الممثلين العرب بالعربي
    var bySt = function () {
      var names = uniq([a.n, a.ar].filter(Boolean));
      return Promise.all(names.map(bySt1)).then(function (r) { var seen = {}; return [].concat.apply([], r).filter(function (x) { if (seen[x.nb]) return false; seen[x.nb] = 1; return true; }); });
    };
    var credits = !tmOn() ? Promise.resolve([]) : tmdb('person/' + a.id + '/combined_credits', { language: 'ar' }, 7 * 864e5).then(function (d) {
      var seen = {};
      return (d.cast || []).concat(d.crew || []).filter(function (c) {
        if (c.job && c.job !== 'Director') return false;   // من الطاقم: الإخراج بس
        var k = c.media_type + c.id; if (seen[k]) return false; seen[k] = 1;
        var g = c.genre_ids || [], ch = String(c.character || '');
        if (c.media_type !== 'movie' && c.media_type !== 'tv') return false;
        if (g.indexOf(10767) >= 0 || g.indexOf(10763) >= 0 || g.indexOf(10764) >= 0) return false;   // برامج حوارية، أخبار، واقعي
        if (/^(him|her|them)?self\b|\(archive footage\)/i.test(ch)) return false;                     // يطلع بشخصيته الحقيقية أو لقطة أرشيف
        return true;
      }).sort(function (x, y) { return (y.popularity || 0) - (x.popularity || 0); });
    }).catch(function () { return []; });
    var nameOk = function (n) {
      var t = normAr(n).toLowerCase();
      return [a.ar, a.n].filter(Boolean).some(function (m) { var k = normAr(m).toLowerCase(); return t === k || t.indexOf(k) >= 0 || k.indexOf(t) >= 0 && t.length > 4; });
    };
    var seenNb = {}, total = [];
    var uniqAdd = function (l) { var nw = l.filter(function (x) { if (!x || seenNb[x.nb]) return false; seenNb[x.nb] = 1; return true; }); total = total.concat(nw); return nw; };
    var sortY = function (l) { return l.sort(function (x, y) { return (+y.year || 0) - (+x.year || 0); }); };
    var finish = function () { cnt = store('actN4') || {}; cnt[a.id] = total.length; var ks = Object.keys(cnt); if (ks.length > 400) delete cnt[ks[0]]; store('actN4', cnt); };
    // الباقي بالخلفية: دفعات صغيرة، توكف إذا طلعت من الصفحة، وتتأجل وانت تضغط أزرار
    var drain = function (jobs, make) {
      var i = 0;
      var next = function () {
        if (alive && !alive()) return;
        if (i >= jobs.length) { finish(); onMore([], true); return; }
        if (Date.now() - keyAt < 900) { setTimeout(next, 900); return; }
        var chunk = jobs.slice(i, i + 20); i += 20;
        make(chunk).then(function (l) { var nw = uniqAdd(l); if (nw.length) onMore(sortY(nw), false); setTimeout(next, 100); });
      };
      next();
    };
    return credits.then(function (cr) {
      if (cr.length >= 3) {
        // المرجع TMDB: نتأكد من نتائج سينمانا بالاسم والسنة، والباقي ندوره عمل عمل
        var keys = {};
        cr.forEach(function (c) {
          var y = tmYear(c);
          [c.title, c.original_title, c.name, c.original_name].forEach(function (t) { var k = tmNormT(t); if (k) (keys[k] = keys[k] || []).push(y); });
        });
        var match = function (x) {
          return [x.en, x.title, x.raw && x.raw.other_title].some(function (t) {
            var ys = keys[tmNormT(t)]; if (!ys) return false;
            return !x.year || ys.some(function (y) { return !y || Math.abs(y - +x.year) <= 1; });
          });
        };
        return bySt().then(function (l) {
          var ok = l.filter(match), have = {};
          ok.forEach(function (x) { have[tmNormT(x.en)] = 1; have[tmNormT(x.title)] = 1; });
          var rest = cr.filter(function (c) { return !have[tmNormT(c.original_title || c.original_name)] && !have[tmNormT(c.title || c.name)]; });
          return tmRow(rest.slice(0, 30), null, 30).then(function (more) {
            uniqAdd(ok.concat(more));
            if (onMore) drain(rest.slice(30), function (ch) { return tmRow(ch, null, 20); }); else finish();
            return sortY(total.slice());
          });
        });
      }
      // ممثل TMDB ما يعرف أعماله: بحث سينمانا بالاسم + تأكيد من طاقم العمل
      return bySt().then(function (l) {
        var check = function (ch) {
          return pool(ch.map(function (x) {
            return function () {
              return api('allVideoInfo/id/' + (x.root || x.nb), 6 * 3600e3).then(function (d) {
                var r = Array.isArray(d) ? d[0] : d;
                return (r && (r.actorsInfo || []).concat(r.directorsInfo || []) || []).some(function (p) { return nameOk(p.name); }) ? x : null;
              }).catch(function () { return null; });
            };
          }), 4).then(function (r) { return r.filter(Boolean); });
        };
        return check(l.slice(0, 40)).then(function (first) {
          uniqAdd(first);
          if (onMore) drain(l.slice(40), check); else finish();
          return sortY(total.slice());
        });
      });
    });
  }
  function personTile(a, n) {
    return '<button class="f person ptile" data-aid="' + a.id + '"><div class="ph">' +
      (a.img ? '<img loading="lazy" decoding="async" src="' + esc(tmImg(a.img, 'w185')) + '" onerror="this.remove()">' : '') +
      '<span>' + esc(initials(actName(a))) + '</span></div><div class="pn">' + esc(actName(a)) + '</div>' +
      '<div class="pr">' + (n != null ? (n ? n + ' عمل بسينمانا' : 'ماكو أعمال بسينمانا') : esc((a.kf || [])[0] || '')) + '</div></button>';
  }
  function renderActors(tab, found) {
    var me = current; tab = tab || store('actTab') || 'ar';
    if (!tmOn()) { view.innerHTML = '<div class="msg">قسم الممثلين يحتاج مفتاح TMDB</div>'; return; }
    view.innerHTML = '<div class="page"><div class="page-head"><div class="page-title">🎭 الممثلين' + (found ? ' — نتائج «' + esc(found.q) + '»' : '') + '</div><div class="fbar">' +
      '<button class="f chip' + (!found && tab === 'ar' ? ' on' : '') + '" data-t="ar">🇮🇶 عرب</button><button class="f chip' + (!found && tab === 'world' ? ' on' : '') + '" data-t="world">🌍 أجانب</button>' +
      '<button class="f fbtn" data-t="q"><span>🔍</span><b>بحث بالاسم</b></button></div></div>' +
      '<div class="pgrid" id="pg"><div class="msg grid-wait">⏳ جاي أجيب الممثلين…</div></div><div class="tm-credit">الأسماء والصور من TMDB و Wikidata، مرتبين حسب الشهرة</div></div>';
    $$('.fbar [data-t]', view).forEach(function (b) {
      b.onclick = function () {
        var t = b.getAttribute('data-t');
        if (t === 'q') { textEntry('🔍 اسم الممثل', '', function (q) { searchActors(q); }, 'عربي أو إنكليزي، مثلاً: عادل إمام'); return; }
        store('actTab', t); current = function () { renderActors(t); }; current(); focus($('.fbar .chip.on', view));
      };
    });
    var got = found ? Promise.resolve(found.list) : actorsList(tab);
    got.then(function (l) {
      if (current !== me) return;
      var cnt = store('actN4') || {};
      var g = $('#pg');
      if (!l.length) { g.innerHTML = '<div class="msg">ما لكيت ممثلين' + (found ? ' بهالاسم' : '') + '</div>'; return; }
      g.innerHTML = l.map(function (a) { return personTile(a, cnt[a.id]); }).join('');
      var byId = {}; l.forEach(function (a) { byId[a.id] = a; });
      $$('.ptile', g).forEach(function (b) {
        var a = byId[b.getAttribute('data-aid')];
        b.onclick = function () { go(function () { renderActor(a); }); };
        b._onFocus = function () {
          if (cnt[a.id] != null) return;
          clearTimeout(b._t); b._t = setTimeout(function () {
            if (document.activeElement !== b) return;
            actorWorks(a).then(function (w) { cnt[a.id] = w.length; var pr = $('.pr', b); if (pr) pr.textContent = w.length ? w.length + ' عمل بسينمانا' : 'ماكو أعمال بسينمانا'; b.classList.toggle('dim', !w.length); });
          }, 700);
        };
        if (cnt[a.id] === 0) b.classList.add('dim');
      });
      if (found) focus($('.ptile', g));
    }).catch(function (e) { if (current === me) $('#pg').innerHTML = errorBox(e); });
    focus($('.fbar .chip.on', view) || $('.fbar [data-t="q"]', view));
  }
  function searchActors(q) {
    var nq = normAr(q).toLowerCase();
    var local = Promise.all([actorsList('ar').catch(function () { return []; }), actorsList('world').catch(function () { return []; })]).then(function (r) {
      return r[0].concat(r[1]).filter(function (a) { return normAr(a.ar || '').indexOf(nq) >= 0 || normAr(a.n).toLowerCase().indexOf(nq) >= 0; });
    });
    var remote = tmdb('search/person', { query: q, language: 'ar' }).then(function (d) {
      return withAr((d.results || []).filter(function (p) { return p.known_for_department === 'Acting'; }).slice(0, 30).map(function (p) {
        return { id: p.id, n: p.name, img: p.profile_path, pop: Math.round(p.popularity || 0), kf: (p.known_for || []).slice(0, 3).map(function (w) { return w.title || w.name; }) };
      }));
    }).catch(function () { return []; });
    go(function () {
      Promise.all([local, remote]).then(function (r) {
        var seen = {}, l = r[0].concat(r[1]).filter(function (a) { if (seen[a.id]) return false; seen[a.id] = 1; return true; });
        renderActors(null, { q: q, list: l });
      });
      loading();
    });
  }
  function renderActor(a) {
    var me = current;
    view.innerHTML = '<div class="page"><div class="staff-head"><div class="ph big">' + (a.img ? '<img src="' + esc(tmImg(a.img, 'w342')) + '" onerror="this.remove()">' : '') +
      '<span>' + esc(initials(actName(a))) + '</span></div><div><div class="page-title" style="margin:0">' + esc(actName(a)) + '</div>' +
      (a.ar && a.ar !== a.n ? '<div class="hint" style="font-size:26px;color:#9fb0c2" dir="ltr">' + esc(a.n) + '</div>' : '') +
      '<div class="hint" id="actInfo" style="font-size:26px;color:#9fb0c2">⏳ جاي أدور على أعماله بسينمانا…</div></div></div><div class="fbar" id="lfB" style="margin:0 0 20px"></div><div class="grid" id="g"></div>' +
      '<div class="tm-credit">الصورة من TMDB</div></div>';
    var n = 0, all = [], f = store('lf:act') || { sort: 'new', year: '' }, rgT = 0;
    var gridHTML = function () { var l = lfApply(all, f); return l.length ? l.map(function (x) { return cardHTML(x); }).join('') : (all.length ? '<div class="msg">ماكو أعمال بهالفلتر</div>' : ''); };
    var redraw = function () { if (current === me && $('#g')) regrid($('#g'), gridHTML()); };
    lfBind($('#lfB'), f, 'lf:act', 'new', redraw);
    var info = function (done) { $('#actInfo').textContent = n ? n + ' عمل موجود بسينمانا' + (done ? '' : ' … أكمّل أدور على الباقي') : (done ? 'ما لكيت أعمال إله بسينمانا' : '⏳ جاي أدور على أعماله بسينمانا…'); };
    actorWorks(a, function (more, done) {
      if (current !== me) return;
      more = kidsFilter(more); n += more.length; all = all.concat(more);
      if (more.length && !rgT) rgT = setTimeout(function () { rgT = 0; redraw(); }, 1500);   // ترتيب كامل ويا الجديد
      info(done);
    }, function () { return current === me; }).then(function (l) {
      if (current !== me) return;
      l = kidsFilter(l); n = l.length; all = l.concat(all.filter(function (x) { return !l.some(function (y) { return y.nb === x.nb; }); })); info(false);
      redraw(); focus($('.card', view) || $('#lfB .fbtn', view));
    });
  }

  /* ================= 🎭 المسرحيات ================= */
  var PLAY_REG = { eg: ['EG', 'Q79', 'مصر'], gulf: ['KW SA AE BH QA OM', 'Q817 Q851 Q878 Q398 Q846 Q842', 'كويت خليج سعود امارات بحرين قطر عمان'], iq: ['IQ', 'Q796', 'عراق'], sham: ['SY LB JO PS', 'Q858 Q822 Q810 Q219060', 'سوري شام لبنان اردن فلسطين'] };
  function regOfCountry(c) { for (var k in PLAY_REG) if ((' ' + PLAY_REG[k][0] + ' ' + PLAY_REG[k][1] + ' ').indexOf(' ' + c + ' ') >= 0) return k; return ''; }
  function playKey(t) { return normAr(String(t || '').replace(/مسرحي[ةه]/g, '').replace(/[«»"()\-–:]/g, ' ')); }
  // أسماء المسرحيات العربية من تصنيفات ويكيبيديا العربية (نجرب أكثر من صيغة لاسم التصنيف)
  var WIKI_PLAY_CATS = { eg: ['مسرحيات مصرية', 'مسرحيات مصر', 'مسرحيات كوميدية مصرية'], gulf: ['مسرحيات كويتية', 'مسرحيات الكويت', 'مسرحيات سعودية', 'مسرحيات إماراتية', 'مسرحيات بحرينية', 'مسرحيات قطرية', 'مسرحيات خليجية'],
    iq: ['مسرحيات عراقية', 'مسرحيات العراق'], sham: ['مسرحيات سورية', 'مسرحيات سوريا', 'مسرحيات لبنانية', 'مسرحيات أردنية', 'مسرحيات فلسطينية'] };
  function wikiPlayNames() {
    var jobs = [];
    Object.keys(WIKI_PLAY_CATS).forEach(function (reg) {
      WIKI_PLAY_CATS[reg].forEach(function (cat) {
        jobs.push(xhr('https://ar.wikipedia.org/w/api.php?action=query&list=categorymembers&cmlimit=500&cmnamespace=0&format=json&origin=*&cmtitle=' + encodeURIComponent('تصنيف:' + cat))
          .then(function (t) { var j = typeof t === 'string' ? JSON.parse(t) : t; return ((j.query && j.query.categorymembers) || []).map(function (m) { return { l: m.title, reg: reg }; }); })
          .catch(function () { return []; }));
      });
    });
    return Promise.all(jobs).then(function (r) { var o = []; r.forEach(function (l) { o = o.concat(l); }); return o; });
  }
  function playsList(onProg) {
    try { ['tc:plays6', 'tc:plays7', 'tc:plays8', 'tc:plays9', 'tc:plays10', 'tc:plays11', 'playsStat'].forEach(function (k) { store(k, null); }); } catch (e) { /* بقايا النسخ التجريبية */ }
    var c = store('tc:plays5');
    if (c && c.v && !c.v.length) store('tc:plays5', null);   // نتيجة فارغة ما نحفظها
    return tmCached('plays5', 3 * 864e5, function () {
      // ١) سينمانا: كل عنوان بيه «مسرحية»
      var cin = function (type) {
        var out = [];
        return (function pg(p) {
          return api('AdvancedSearch?' + qs({ level: 0, videoTitle: 'مسرحية', staffTitle: '', year: '1900,2100', page: p, type: type }), 6 * 3600e3)
            .then(function (d) { return mapList(d, type === 'series'); }).catch(function () { return []; })
            .then(function (l) { out = out.concat(l); return l.length >= 12 && p < 15 ? pg(p + 1) : out; });
        })(0);
      };
      // ٢) Wikidata: مسرحيات عربية ويا بلدها وسنتها
      var wd = wikidata('SELECT ?item ?l ?c (MIN(YEAR(?d)) AS ?y) (MAX(?s) AS ?sl) WHERE { VALUES ?c { wd:Q79 wd:Q817 wd:Q851 wd:Q878 wd:Q398 wd:Q846 wd:Q842 wd:Q796 wd:Q858 wd:Q822 wd:Q810 wd:Q219060 } ' +
        'VALUES ?ty { wd:Q25379 wd:Q7777570 } ?item wdt:P31 ?ty; wdt:P495 ?c; rdfs:label ?l. FILTER(lang(?l)="ar") OPTIONAL { ?item wdt:P577|wdt:P1191 ?d } ?item wikibase:sitelinks ?s. } ' +
        'GROUP BY ?item ?l ?c ORDER BY DESC(?sl) LIMIT 500', 7 * 864e5).catch(function () { return []; });
      // ٣) TMDB: أعمال عليها كلمة stage play
      var tmk = !tmOn() ? Promise.resolve([]) : tmdb('search/keyword', { query: 'stage play' }).then(function (d) {
        var ids = (d.results || []).slice(0, 4).map(function (k) { return k.id; }).join('|');
        return ids ? tmdb('discover/movie', { with_keywords: ids, with_original_language: 'ar', sort_by: 'popularity.desc' }).then(function (x) { return tmRow(x.results, 'movie', 20).then(function (l) { return l.map(function (it, i) { it._c = ((x.results[i] || {}).origin_country || [])[0] || ''; return it; }); }); }) : [];
      }).catch(function () { return []; });
      // ٠) إذا سينمانا عندها تصنيف للمسرح نجيب كل أعماله
      var cat = SRC.categories().then(function (cs) {
        var ids = cs.filter(function (x) { return /مسرح/.test(x.title || '') || /theat|play/i.test(x.en_title || ''); }).map(function (x) { return String(x.nb); });
        return Promise.all(ids.map(function (id) {
          return Promise.all([1, 2].map(function (kind) {
            var out = [];
            return (function pg(p) { return SRC.list(kind, p, id).catch(function () { return []; }).then(function (l) { out = out.concat(l); return l.length >= 30 && p < 10 ? pg(p + 1) : out; }); })(0);
          })).then(function (r) { return r[0].concat(r[1]); });
        })).then(function (r) { var o = []; r.forEach(function (l) { o = o.concat(l); }); return o; });
      }).catch(function () { return []; });
      var cin2 = function (type) {
        return api('AdvancedSearch?' + qs({ level: 0, videoTitle: 'مسرحيه', staffTitle: '', year: '1900,2100', page: 0, type: type }), 6 * 3600e3).then(function (d) { return mapList(d, type === 'series'); }).catch(function () { return []; });
      };
      return Promise.all([cin('movies'), cin('series'), wd, tmk, cat, Promise.all([cin2('movies'), cin2('series')]).then(function (x) { return x[0].concat(x[1]); }), wikiPlayNames()]).then(function (r) {
        var wdMap = {};
        r[2].forEach(function (row) {
          if (!row || !row.l || !row.c) return;
          wdMap[playKey(row.l.value)] = { c: String(row.c.value).split('/').pop(), y: row.y ? +row.y.value : 0, sl: row.sl ? +row.sl.value : 0, l: row.l.value };
        });
        var seen = {}, out = [];
        var add = function (x, reg) {
          if (seen[x.nb]) return; seen[x.nb] = 1;
          var o = lite(x); o.reg = reg || '';
          if (!o.reg) { var cs = (x.cats || []).join(' '); for (var k in PLAY_REG) if (new RegExp(PLAY_REG[k][2].split(' ').join('|')).test(cs)) { o.reg = k; break; } }
          out.push(o);
        };
        r[0].concat(r[1], r[5]).forEach(function (x) {
          // نتيجة بحث «مسرحية» نقبلها إذا الكلمة بأي عنوان أو بالتصنيف أو الوصف
          var txt = [x.title, x.en, x.raw && x.raw.other_title, (x.cats || []).join(' '), x.desc].join(' ');
          if (!/مسرح|\bplay\b|theat/i.test(txt)) return;
          var w = wdMap[playKey(x.title)]; if (w) w.used = 1;
          add(x, w ? regOfCountry(w.c) : '');
        });
        r[3].forEach(function (x) { add(x, regOfCountry(x._c)); });
        r[4].forEach(function (x) { var w = wdMap[playKey(x.title)]; if (w) w.used = 1; add(x, w ? regOfCountry(w.c) : ''); });
        // ندور بسينمانا على كل اسم مسرحية نعرفه من ويكيبيديا و Wikidata (أفلام ومسلسلات، لأن سينمانا تحطها بالاثنين)
        var names = {}, list = [];
        r[6].forEach(function (w) { var l = w.l.replace(/\s*\(.*?\)\s*/g, ' ').trim(), k = playKey(l); if (k.length >= 3 && !names[k]) { names[k] = 1; list.push({ l: l, reg: w.reg, sl: 5 }); } });
        Object.keys(wdMap).forEach(function (k) { var w = wdMap[k]; if (!w.used && k.length >= 3 && !names[k]) { names[k] = 1; list.push({ l: w.l, reg: regOfCountry(w.c), sl: w.sl }); } });
        list.sort(function (a, b) { return b.sl - a.sl; }); list = list.slice(0, 260);
        var done = 0;
        return pool(list.map(function (w) {
          return function () {
            var k = playKey(w.l);
            var found = function (x) { var t = playKey(x.title), o = playKey(x.raw && x.raw.other_title); return t === k || o === k || (k.length >= 6 && (t.indexOf(k) >= 0 || (o && o.indexOf(k) >= 0))); };
            return Promise.all(['movies', 'series'].map(function (type) {
              return api('AdvancedSearch?' + qs({ level: 0, videoTitle: w.l, staffTitle: '', year: '1900,2100', page: 0, type: type }), 24 * 3600e3)
                .then(function (d) { return mapList(d, type === 'series').filter(found); }).catch(function () { return []; });
            })).then(function (rr) {
              rr[0].concat(rr[1]).forEach(function (x) { add(x, w.reg); });
              done++; if (onProg && done % 10 === 0) onProg(done, list.length, out.length);
            });
          };
        }), 4).then(function () { return out; });
      });
    });
  }
  function renderPlays(reg, sort) {
    var me = current; reg = reg || ''; sort = sort || 'added';
    var R = [['', 'الكل'], ['eg', '🇪🇬 مصرية'], ['gulf', '🇰🇼 خليجية'], ['iq', '🇮🇶 عراقية'], ['sham', '🇸🇾 شامية']];
    var S = [['added', 'الأحدث إضافة'], ['year_desc', 'الأحدث سنة'], ['year_asc', 'الأقدم'], ['stars', 'الأعلى تقييم']];
    view.innerHTML = '<div class="page"><div class="page-head"><div class="page-title">🎭 المسرحيات</div><div class="fbar">' +
      R.map(function (o) { return '<button class="f chip' + (o[0] === reg ? ' on' : '') + '" data-r="' + o[0] + '">' + o[1] + '</button>'; }).join('') +
      '<button class="f fbtn" data-s="1"><span>الترتيب</span><b>' + esc(labelOf(S, sort)) + '</b></button></div></div><div class="grid" id="g"><div class="msg grid-wait">⏳ جاي أجمع المسرحيات… (أول مرة تاخذ شوية)</div></div>' +
      '<div class="tm-credit">البلد من Wikidata و TMDB</div></div>';
    var again = function (r2, s2, sel) { current = function () { renderPlays(r2, s2); }; current(); focus($(sel, view)); };
    $$('.fbar [data-r]', view).forEach(function (b) { b.onclick = function () { again(b.getAttribute('data-r'), sort, '.fbar [data-r="' + b.getAttribute('data-r') + '"]'); }; });
    $('.fbar [data-s]', view).onclick = function () { pick('الترتيب', S, sort, function (v) { again(reg, v, '.fbar [data-s]'); }, $('.fbar [data-s]', view)); };
    playsList(function (d, n, found) {
      if (current === me && $('#g .grid-wait')) $('#g .grid-wait').textContent = '⏳ أدور على المسرحيات بأسمائها… ' + d + ' / ' + n + ' (لكيت ' + found + ')';
    }).then(function (l) {
      if (current !== me) return;
      remember(l);
      l = kidsFilter(l).filter(function (x) { return !reg || x.reg === reg; });
      l = sort === 'added' ? l.slice().sort(function (a, b) { return (+b.nb) - (+a.nb); }) : sortItems(l, sort);
      $('#g').innerHTML = l.length ? l.map(function (x) { return cardHTML(x); }).join('') : '<div class="msg">ماكو مسرحيات بهالفلتر' + (reg ? ' (ممكن بلدها مو معروف، شوف «الكل»)' : '') + '</div>';
      bindCards($('#g'));
      if (!$('.fbar', view).contains(document.activeElement)) focus($('.card', view));
    }).catch(function (e) { if (current === me) $('#g').innerHTML = errorBox(e); });
    focus($('.fbar .chip.on', view));
  }

  /* ================= ⏳ آلة الزمن ================= */
  function bdayKey() { return 'bday:' + curProfile(); }
  function renderTimeMachine(y) {
    var me = current, now = new Date().getFullYear();
    y = +(y || store('tmYear') || store(bdayKey()) || 2000);
    store('tmYear', y);
    var bd = store(bdayKey());
    view.innerHTML = '<div class="page tmach"><div class="tm-year">' + (bd === y ? '🎂 ' : '') + y + '</div>' +
      '<div class="chips tm-nav"><button class="f chip" data-y="-1">◀ سنة قبل</button><button class="f chip" data-y="pick">📅 اختار سنة</button>' +
      '<button class="f chip" data-y="1">سنة بعد ▶</button><button class="f chip" data-y="bd">' + (bd === y ? '✓ هاي سنة ميلادي' : '🎂 احفظها سنة ميلادي') + '</button></div>' +
      '<div id="tmRows"><div class="msg">⏳ جاي أرجع بالزمن…</div></div><div class="tm-credit">الأشهر عالمياً من TMDB</div></div>';
    var set = function (v) { current = function () { renderTimeMachine(v); }; current(); focus($('.tm-nav .chip', view)); };
    $$('.tm-nav .chip', view).forEach(function (b) {
      b.onclick = function () {
        var a = b.getAttribute('data-y');
        if (a === 'pick') { pickYear(String(y), function (v) { set(+String(v).split(',')[0] || y); }, b); return; }
        if (a === 'bd') { store(bdayKey(), bd === y ? null : y); set(y); return; }
        var ny = Math.max(1930, Math.min(now, y + (+a))); set(ny);
      };
    });
    var rows = [
      ['🌍 أشهر أفلام ' + y + ' بالعالم', tmOn() ? tmdb('discover/movie', { primary_release_year: y, sort_by: 'popularity.desc', 'vote_count.gte': 40, language: 'ar' }).then(function (d) { return tmRow(d.results, 'movie', 24); }) : Promise.resolve([])],
      ['⭐ الأعلى تقييماً من ' + y, Promise.all([0, 1, 2].map(function (pg) {
        return api('AdvancedSearch?' + qs({ level: 0, videoTitle: '', staffTitle: '', year: y + ',' + y, page: pg, type: 'movies', star: 7 }), 6 * 3600e3).then(function (d) { return mapList(d); }).catch(function () { return []; });
      })).then(function (r) { var s = {}; return r[0].concat(r[1], r[2]).filter(function (x) { if (s[x.nb]) return false; s[x.nb] = 1; return true; }).sort(function (a, b) { return (+b.stars || 0) - (+a.stars || 0); }); })],
      ['📺 مسلسلات بدت سنة ' + y, tmOn() ? tmdb('discover/tv', { first_air_date_year: y, sort_by: 'popularity.desc', 'vote_count.gte': 20, language: 'ar' }).then(function (d) { return tmRow(d.results, 'tv', 20); }) : Promise.resolve([])],
      ['🇮🇶 عربي من ' + y, tmOn() ? Promise.all([tmdb('discover/movie', { primary_release_year: y, with_original_language: 'ar', sort_by: 'popularity.desc' }), tmdb('discover/tv', { first_air_date_year: y, with_original_language: 'ar', sort_by: 'popularity.desc' })])
        .then(function (r) { return Promise.all([tmRow(r[0].results, 'movie', 15), tmRow(r[1].results, 'tv', 15)]); }).then(function (r) { return r[0].concat(r[1]); }) : Promise.resolve([])]
    ];
    var box = $('#tmRows'), slots = rows.map(function () { var d = document.createElement('div'); return d; });
    box.innerHTML = ''; slots.forEach(function (d) { box.appendChild(d); });
    var any = 0, left = rows.length;
    rows.forEach(function (r, i) {
      r[1].catch(function () { return []; }).then(function (l) {
        if (current !== me) return;
        if (l.length) { any++; slots[i].innerHTML = rowHTML(r[0], l); bindCards(slots[i]); }
        if (--left === 0 && !any) box.innerHTML = '<div class="msg">ما لكيت شي من سنة ' + y + ' بسينمانا</div>';
      });
    });
    focus($('.tm-nav .chip[data-y="pick"]', view));
  }

  /* ================= 💎 جواهر مخفية ================= */
  function gemsList() {
    return tmCached('gems2', 7 * 864e5, function () {
      var langs = ['en', 'ko', 'es', 'tr', 'fr', 'ja', 'ar', 'hi', 'it', 'de'];
      var reqs = [];
      langs.forEach(function (lg) {
        reqs.push(tmdb('discover/movie', { with_original_language: lg, 'vote_average.gte': 7.5, 'vote_count.gte': 80, 'vote_count.lte': 1500, sort_by: 'vote_average.desc', page: 1 }).then(function (d) { return { k: 'movie', l: d.results || [] }; }).catch(function () { return { k: 'movie', l: [] }; }));
        reqs.push(tmdb('discover/tv', { with_original_language: lg, 'vote_average.gte': 7.8, 'vote_count.gte': 50, 'vote_count.lte': 900, sort_by: 'vote_average.desc', page: 1 }).then(function (d) { return { k: 'tv', l: d.results || [] }; }).catch(function () { return { k: 'tv', l: [] }; }));
      });
      return Promise.all(reqs).then(function (rs) {
        // نخلط اللغات حتى ما تطغى لغة وحدة
        var mix = [], i = 0, more = true;
        while (more && mix.length < 90) { more = false; rs.forEach(function (r) { if (r.l[i]) { more = true; var x = r.l[i]; x.media_type = r.k; mix.push(x); } }); i++; }
        return tmRow(mix, null, 90).then(function (l) { return l.map(lite); });
      });
    });
  }
  // 💎 الفحص الكامل (مثل المجموعات): كل لغة × أفلام/مسلسلات، صفحة صفحة لحد GEM_MAXP، والحالة محفوظة (tc:gems3)
  var GEM_LANGS = ['en', 'ko', 'es', 'tr', 'fr', 'ja', 'ar', 'hi', 'it', 'de', 'zh', 'fa', 'ru', 'pt'], GEM_MAXP = 10, GEM_MAX = 600;
  function gemQ(kind, lg, pg) {
    return kind === 'm' ? { with_original_language: lg, 'vote_average.gte': 7.3, 'vote_count.gte': 60, 'vote_count.lte': 3000, sort_by: 'vote_average.desc', page: pg }
      : { with_original_language: lg, 'vote_average.gte': 7.6, 'vote_count.gte': 40, 'vote_count.lte': 2000, sort_by: 'vote_average.desc', page: pg };
  }
  function gemState() {
    var S = store('tc:gems3');
    if (!S || S.v !== 3) S = { v: 3, t: Date.now(), src: {}, n: 0, tot: 0, items: [] };
    if (Date.now() - S.t > 7 * 864e5) { S.t = Date.now(); S.src = {}; S.n = 0; S.tot = 0; }   // كل أسبوع نعيد الفحص ونخلي اللي لگيناه
    return S;
  }
  // للرئيسية: اللي لگيناه بالفحص الكامل، وإذا بعد ما انفحص نرجع للقائمة الأولى الخفيفة
  function gemsHome() { var S = store('tc:gems3'); return S && S.items && S.items.length >= 20 ? Promise.resolve(S.items) : gemsList(); }
  function renderGems() {
    var me = current, sel = 'all', S = gemState(), have = {}, busy = false, done = false;
    S.items.forEach(function (x) { have[x.nb] = 1; });
    view.innerHTML = '<div class="page"><div class="page-title">💎 جواهر مخفية</div><p class="hint" style="font-size:26px;color:#9fb0c2">أعمال تقييمها عالي بس محد سمع بيها — من كل اللغات.</p><div class="chips" id="gmF">' +
      [['all', 'الكل'], ['m', 'أفلام'], ['s', 'مسلسلات']].map(function (f) { return '<button class="f chip' + (f[0] === 'all' ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>'; }).join('') +
      '</div><div class="fbar" id="lfB" style="margin-top:14px"></div><div class="hint st-cnt" id="gmN" style="font-size:24px;color:#9fb0c2;margin:6px 0 16px"></div><div class="grid" id="g"></div><div class="tm-credit">التقييمات من TMDB</div></div>';
    var ok = function (it) { return (sel === 'all' || (sel === 's') === !!it.series) && (!isKids() || kidsOk(it)); };
    var f = store('lf:gem') || { sort: 'pop', year: '' }, plain = function () { return f.sort === 'pop' && !f.year; }, rgT = 0;
    var shownHTML = function () { var l = lfApply(S.items.filter(ok), f); return l.length ? l.map(function (it) { return cardHTML(it); }).join('') : '<div class="msg grid-wait">' + (S.items.length ? 'ماكو شي بهالفلتر' + (done ? '' : ' (بعده يدور…)') : '⏳ جاي أدور على الجواهر…') + '</div>'; };
    var counter = function () { var el = $('#gmN'); if (el) el.textContent = 'موجود بسينمانا: ' + S.items.length + ' عمل · فحصت ' + S.n + (S.tot ? ' من أصل ' + S.tot : '') + (done ? ' ✓ خلص الفحص' : ' … يكمل وانت تتصفح'); };
    var add = function (list) {
      var g = $('#g'); if (!g) return;
      if (!plain()) { if (!rgT) rgT = setTimeout(function () { rgT = 0; if (current === me && $('#g')) regrid($('#g'), shownHTML()); }, 1500); return; }
      var w = $('.grid-wait', g); if (w && list.some(ok)) w.remove();
      var html = list.filter(ok).map(function (it) { return cardHTML(it); }).join('');
      if (html) { g.insertAdjacentHTML('beforeend', html); bindCards(g); }
    };
    var draw = function () { remember(S.items); regrid($('#g'), shownHTML()); counter(); };
    lfBind($('#lfB'), f, 'lf:gem', 'pop', draw);
    var save = function () { if (S.items.length > GEM_MAX) S.items = S.items.slice(0, GEM_MAX); try { store('tc:gems3', S); } catch (e) { /* */ } };
    // نختار المصدر (لغة × نوع) اللي انفحص منه أقل، صفحة وحدة كل مرة، ونوكف إذا طلعت من الصفحة أو تضغط أزرار
    var next = function () {
      var best = null;
      GEM_LANGS.forEach(function (lg) { ['m', 's'].forEach(function (kind) {
        var k = kind + lg, x = S.src[k] || (S.src[k] = { p: 0, tp: null });
        if (x.p >= Math.min(GEM_MAXP, x.tp == null ? 1 : x.tp)) return;
        if (!best || x.p < S.src[best].p) best = k;
      }); });
      return best;
    };
    var step = function () {
      if (current !== me || busy) return;
      if (Date.now() - keyAt < 900) { setTimeout(step, 900); return; }
      var k = S.items.length >= GEM_MAX ? null : next();
      if (!k) { done = true; counter(); if (!S.items.length) $('#g').innerHTML = '<div class="msg">ما لكيت شي هسه</div>'; return; }
      var kind = k[0], lg = k.slice(1), X = S.src[k], pg = X.p + 1;
      busy = true;
      tmdb('discover/' + (kind === 'm' ? 'movie' : 'tv'), gemQ(kind, lg, pg), 7 * 864e5).then(function (d) {
        if (X.tp == null) S.tot += d.total_results || 0;
        X.tp = d.total_pages || 0; X.p = pg; S.n += (d.results || []).length;
        return tmRow(d.results || [], kind === 'm' ? 'movie' : 'tv', 20);
      }).then(function (l) {
        busy = false;
        var nw = l.filter(function (x) { if (have[x.nb]) return false; have[x.nb] = 1; return true; }).map(lite);
        S.items = S.items.concat(nw); save();
        if (current !== me) return;
        remember(nw); add(nw); counter();
        setTimeout(step, 150);
      }).catch(function () { busy = false; X.p = pg; if (current === me) setTimeout(step, 1500); });
    };
    $$('#gmF .chip', view).forEach(function (b) {
      b.onclick = function () { sel = b.getAttribute('data-f'); $$('#gmF .chip', view).forEach(function (c) { c.classList.toggle('on', c === b); }); draw(); };
    });
    // أول مرة: نبدي من القائمة الخفيفة القديمة (محفوظة) حتى الشاشة ما تبقى فارغة
    (S.items.length ? Promise.resolve([]) : gemsList().catch(function () { return []; })).then(function (l0) {
      if (l0.length) { S.items = l0.filter(function (x) { if (have[x.nb]) return false; have[x.nb] = 1; return true; }); save(); }
      if (current !== me) return;
      draw(); focus($('#gmF .chip', view)); step();
    });
    draw(); focus($('#gmF .chip', view));
  }

  /* ================= 🏢 المجموعات: أفلام ومسلسلات حسب الشركة/المنصة (من TMDB، والموجود بسينمانا بس) =================
     m: شركات أفلام (with_companies)، mp: منصة عرض للأفلام (with_watch_providers، أمريكا)، tv: شبكات (with_networks)، tc: شركات مسلسلات */
  var STUDIOS = [
    { k: 'marvel', n: 'Marvel', i: '🦸', c: '#e23636', ids: '420', co: ['Marvel Studios', 'Marvel Entertainment', 'Marvel Enterprises', 'Marvel Animation', 'Marvel Television', 'Marvel Knights'] },
    { k: 'dc', n: 'DC', i: '🦇', c: '#0476f2', ids: '9993|429|128064', co: ['DC Studios', 'DC Entertainment', 'DC Comics', 'DC Films'] },
    { k: 'disney', n: 'Disney', i: '🏰', c: '#113ccf', ids: '2', co: ['Walt Disney Pictures', 'Walt Disney Animation Studios', 'Walt Disney Productions', 'Disney Television Animation'], nw: '2739' },
    { k: 'pixar', n: 'Pixar', i: '💡', c: '#2a9d8f', ids: '3', co: ['Pixar'], noTv: 1 },
    { k: 'dreamworks', n: 'DreamWorks', i: '🌙', c: '#4a6fa5', ids: '521', co: ['DreamWorks Animation', 'DreamWorks Pictures', 'DreamWorks Animation Television'] },
    { k: 'apple', n: 'Apple TV+', i: '🍎', c: '#555', co: ['Apple Studios', 'Apple Original Films'], mp: '350', nw: '2552' },
    { k: 'netflix', n: 'Netflix', i: '🎬', c: '#b20710', co: ['Netflix', 'Netflix Animation'], mp: '8', nw: '213' },
    { k: 'hbo', n: 'HBO', i: '📺', c: '#5b2c83', co: ['HBO Films', 'HBO Documentary Films'], nw: '49' },
    { k: 'prime', n: 'Prime Video', i: '📦', c: '#00a8e1', co: ['Amazon Studios', 'Amazon MGM Studios'], mp: '9', nw: '1024' },
    { k: 'warner', n: 'Warner Bros.', i: '🛡️', c: '#1d3f8f', ids: '174', co: ['Warner Bros. Pictures', 'Warner Bros. Animation', 'Warner Bros. Television', 'New Line Cinema'] },
    { k: 'universal', n: 'Universal', i: '🌍', c: '#2b4a6f', ids: '33', co: ['Universal Pictures', 'Illumination', 'Universal Television', 'Focus Features'] },
    { k: 'paramount', n: 'Paramount', i: '⛰️', c: '#0064ff', ids: '4', co: ['Paramount Pictures', 'Paramount Animation', 'Paramount Television'] },
    { k: 'mgm', n: 'MGM', i: '🦁', c: '#a07c2c', ids: '21', co: ['Metro-Goldwyn-Mayer', 'United Artists', 'MGM Television', 'Amazon MGM Studios', 'Orion Pictures'] },
    { k: 'sony', n: 'Sony Pictures', i: '🎞️', c: '#333', ids: '5|34', co: ['Columbia Pictures', 'Sony Pictures', 'Sony Pictures Animation', 'TriStar Pictures', 'Screen Gems', 'Sony Pictures Television'] },
    { k: 'lionsgate', n: 'Lionsgate', i: '⭐', c: '#8a6d3b', ids: '1632', co: ['Lionsgate', 'Lions Gate Films', 'Summit Entertainment', 'Lionsgate Television'] },
    { k: 'a24', n: 'A24', i: '🅰️', c: '#222', ids: '41077', co: ['A24'] }
  ];
  /* ---- ترتيب وفلتر سنة لقوائم المجموعات والممثلين (بالجهاز، بلا طلبات) ---- */
  var LSORTS = [['pop', 'الأشهر'], ['new', 'الأحدث'], ['old', 'الأقدم'], ['az', 'أبجدي'], ['imdb', 'IMDb الأعلى']];
  function lfApply(l, f) {
    var yr = String(f.year || ''), a = 0, b = 9999;
    if (yr) { var r = yr.split(','); a = +r[0]; b = +(r[1] || r[0]); }
    var out = yr ? l.filter(function (x) { var y = +x.year; return y && y >= a && y <= b; }) : l.slice();
    var ttl = function (x) { return String(x.title || x.en || ''); };
    if (f.sort === 'new') out.sort(function (x, y) { return (+y.year || 0) - (+x.year || 0); });
    else if (f.sort === 'old') out.sort(function (x, y) { return (+x.year || 9999) - (+y.year || 9999); });
    else if (f.sort === 'az') out.sort(function (x, y) { return ttl(x).localeCompare(ttl(y), 'ar'); });
    else if (f.sort === 'imdb') out.sort(function (x, y) { return (+y.stars || 0) - (+x.stars || 0); });
    return out;
  }
  function lfBar(f, def) {
    return '<button class="f fbtn" data-lf="sort"><span>الترتيب</span><b>' + esc(labelOf(LSORTS, f.sort)) + '</b></button>' +
      '<button class="f fbtn" data-lf="year"><span>السنة</span><b>' + esc(yearLabel(f.year)) + '</b></button>' +
      (f.sort !== def || f.year ? '<button class="f fbtn reset" data-lf="reset">✕ مسح</button>' : '');
  }
  // bar: العنصر اللي بيه الأزرار، key: مكان الحفظ، onChange: يرسم الشبكة من جديد
  function lfBind(bar, f, key, def, onChange) {
    var redo = function (k) { store(key, f); bar.innerHTML = lfBar(f, def); bind(); onChange(); focus($('[data-lf="' + (k === 'reset' ? 'sort' : k) + '"]', bar)); };
    var bind = function () {
      $$('[data-lf]', bar).forEach(function (b) {
        b.onclick = function () {
          var k = b.getAttribute('data-lf');
          if (k === 'reset') { f.sort = def; f.year = ''; return redo(k); }
          if (k === 'year') return pickYear(f.year, function (v) { f.year = v; redo(k); }, b);
          pick('الترتيب', LSORTS, f.sort, function (v) { f.sort = v; redo(k); }, b);
        };
      });
    };
    bar.innerHTML = lfBar(f, def); bind();
  }
  // ترسيم الشبكة من جديد (لما تجي أعمال جديدة وانت مرتّب): مرة كل ثانية ونص، والتحديد يبقى على نفس الكارت
  function regrid(g, html) {
    var a = document.activeElement, nb = g.contains(a) && a.getAttribute ? a.getAttribute('data-nb') : null;
    g.innerHTML = html; bindCards(g);
    if (nb) { var c = $('.card[data-nb="' + nb + '"]', g); if (c) focus(c); }
  }
  // 🏢 شريط المجموعات بالرئيسية (أزرار بس، بلا صور ولا طلبات)
  function studiosRow() {
    return '<div class="row"><div class="row-h"><h2>🏢 المجموعات</h2><button class="f more-btn" data-allst="1">الكل ‹</button></div><div class="cards st-row">' +
      STUDIOS.map(function (st) { return '<button class="f st-mini" data-k="' + st.k + '" style="background:linear-gradient(135deg,' + st.c + ',#101821)"><i>' + st.i + '</i><b dir="ltr">' + esc(st.n) + '</b></button>'; }).join('') + '</div></div>';
  }
  function bindStudioTiles(root) {
    $$('.st-mini', root).forEach(function (b) { b.onclick = function () { var k = b.getAttribute('data-k'); go(function () { renderStudio(k); }); }; });
    var all = $('[data-allst]', root); if (all) all.onclick = function () { go(renderStudios); };
  }
  function renderStudios() {
    view.innerHTML = '<div class="page"><div class="page-title">🏢 المجموعات</div><p class="hint" style="font-size:26px;color:#9fb0c2">أفلام ومسلسلات حسب الشركة اللي سوّتها أو المنصة اللي عرضتها، والموجود بسينمانا بس.</p><div class="disc studios">' +
      STUDIOS.map(function (st) { return '<button class="f disc-t st-t" data-k="' + st.k + '" style="background:linear-gradient(135deg,' + st.c + ',#101821)"><i>' + st.i + '</i><b dir="ltr">' + esc(st.n) + '</b></button>'; }).join('') + '</div></div>';
    $$('.st-t', view).forEach(function (b) {
      b.onclick = function () { var k = b.getAttribute('data-k'); go(function () { renderStudio(k); }); };
    });
    focus($('.st-t', view));
  }
  // أرقام الشركات: الثابتة + كل شركة بـ TMDB اسمها نفس الأسماء (TMDB بيه نسخ مكررة لنفس الشركة)
  function studioCos(st) {
    var reqs = (st.co || []).map(function (nm) {
      return tmdb('search/company', { query: nm }, 30 * 864e5).then(function (d) {
        var t = nm.toLowerCase();
        return (d.results || []).filter(function (x) { return String(x.name || '').toLowerCase().trim() === t; }).map(function (x) { return x.id; });
      }).catch(function () { return []; });
    });
    return Promise.all(reqs).then(function (rs) { return uniq(String(st.ids || '').split('|').filter(Boolean).map(Number).concat([].concat.apply([], rs))).join('|'); });
  }
  // الحالة محفوظة (tc:stv:k): الصفحات اللي انفحصت والأعمال اللي لگيناها، حتى المرة الجاية نكمل من وين وصلنا
  var ST_MAXP = 60;   // لحد 1200 فلم و 1200 مسلسل لكل شركة (مرتبة حسب الشهرة)
  function studioState(st) {
    var S = store('tc:stv:' + st.k);
    if (!S || S.v !== 2) S = { v: 2, t: Date.now(), cos: null, m: { p: 0, tot: null, n: 0 }, s: { p: 0, tot: null, n: 0 }, items: [] };
    if (Date.now() - S.t > 7 * 864e5) { S.t = Date.now(); S.m.p = 0; S.s.p = 0; S.m.tot = S.s.tot = null; }   // كل أسبوع نعيد الفحص (أعمال جديدة)، ونخلي اللي لگيناه
    return S;
  }
  function renderStudio(k) {
    var st = STUDIOS.filter(function (x) { return x.k === k; })[0]; if (!st) return;
    var me = current, sel = 'all', S = studioState(st), have = {}, busy = false, done = false;
    S.items.forEach(function (x) { have[x.nb] = 1; });
    view.innerHTML = '<div class="page"><div class="page-title">' + st.i + ' <bdi>' + esc(st.n) + '</bdi></div><div class="chips" id="stF">' +
      [['all', 'الكل'], ['m', 'أفلام'], ['s', 'مسلسلات']].map(function (f) { return '<button class="f chip' + (f[0] === 'all' ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>'; }).join('') +
      '</div><div class="fbar" id="lfB" style="margin-top:14px"></div><div class="hint st-cnt" id="stN" style="font-size:24px;color:#9fb0c2;margin:6px 0 16px"></div><div class="grid" id="g"></div><div class="tm-credit">القوائم من TMDB</div></div>';
    var ok = function (it) { return sel === 'all' || (sel === 's') === !!it.series; };
    var f = store('lf:st') || { sort: 'pop', year: '' }, plain = function () { return f.sort === 'pop' && !f.year; }, rgT = 0;
    var shownHTML = function () { var l = lfApply(S.items.filter(ok), f); return l.length ? l.map(function (it) { return cardHTML(it); }).join('') : '<div class="msg grid-wait">' + (S.items.length ? 'ماكو شي بهالفلتر' + (done ? '' : ' (بعده يدور…)') : '⏳ جاي أجيب أعمال ' + esc(st.n) + '…') + '</div>'; };
    var counter = function () {
      var tot = (S.m.tot || 0) + (S.s.tot || 0), scanned = S.m.n + S.s.n;
      $('#stN').textContent = 'موجود بسينمانا: ' + S.items.length + ' عمل · فحصت ' + scanned + (tot ? ' من أصل ' + tot : '') + (done ? ' ✓ خلص الفحص' : ' … يكمل وانت تتصفح');
    };
    var add = function (list) {
      var g = $('#g'); if (!g) return;
      if (!plain()) { if (!rgT) rgT = setTimeout(function () { rgT = 0; if (current === me && $('#g')) regrid($('#g'), shownHTML()); }, 1500); return; }
      var w = $('.grid-wait', g); if (w && list.some(ok)) w.remove();
      var html = list.filter(ok).map(function (it) { return cardHTML(it); }).join('');
      if (html) { g.insertAdjacentHTML('beforeend', html); bindCards(g); }
    };
    var draw = function () { remember(S.items); regrid($('#g'), shownHTML()); counter(); };
    lfBind($('#lfB'), f, 'lf:st', 'pop', draw);
    var save = function () { var c = S.items; if (c.length > 900) S.items = c.slice(0, 900); try { store('tc:stv:' + st.k, S); } catch (e) { /* */ } };
    // صفحة وحدة كل مرة (فلم ← مسلسل بالتناوب)، وتوكف إذا طلعت من الصفحة، وتتأجل وانت تضغط أزرار
    var step = function () {
      if (current !== me || busy) return;
      if (Date.now() - keyAt < 900) { setTimeout(step, 900); return; }
      var canM = !!(S.cos || st.mp) && S.m.p < Math.min(ST_MAXP, S.m.tot == null ? 1 : S.m.tot_p);
      var canS = !st.noTv && !!(st.nw || S.cos) && S.s.p < Math.min(ST_MAXP, S.s.tot == null ? 1 : S.s.tot_p);
      if (!canM && !canS) { done = true; counter(); if (!S.items.length) $('#g').innerHTML = '<div class="msg">ماكو شي من ' + esc(st.n) + ' بسينمانا هسه</div>'; return; }
      var kind = canM && (!canS || S.m.p <= S.s.p) ? 'm' : 's', K = S[kind], pg = K.p + 1;
      var q = kind === 'm' ? (S.cos ? { with_companies: S.cos } : { with_watch_providers: st.mp, watch_region: 'US', with_watch_monetization_types: 'flatrate' })
        : (st.nw ? { with_networks: st.nw } : { with_companies: S.cos });
      q.sort_by = 'popularity.desc'; q.page = pg;
      busy = true;
      tmdb('discover/' + (kind === 'm' ? 'movie' : 'tv'), q, 7 * 864e5).then(function (d) {
        K.tot = d.total_results || 0; K.tot_p = d.total_pages || 0; K.p = pg;
        var res = (d.results || []).filter(function (x) { return x.release_date || x.first_air_date; });
        K.n += (d.results || []).length;
        return tmRow(res, kind === 'm' ? 'movie' : 'tv', 20);
      }).then(function (l) {
        busy = false;
        var nw = l.filter(function (x) { if (have[x.nb]) return false; have[x.nb] = 1; return true; }).map(lite);
        S.items = S.items.concat(nw); save();
        if (current !== me) return;
        remember(nw); add(nw); counter();
        setTimeout(step, 150);
      }).catch(function () { busy = false; K.p = pg; if (current === me) setTimeout(step, 1500); });
    };
    draw();
    $$('#stF .chip', view).forEach(function (b) {
      b.onclick = function () { sel = b.getAttribute('data-f'); $$('#stF .chip', view).forEach(function (c) { c.classList.toggle('on', c === b); }); draw(); };
    });
    focus($('#stF .chip', view));
    (S.cos != null ? Promise.resolve(S.cos) : studioCos(st)).then(function (cos) { S.cos = cos || ''; step(); });
  }

  /* ================= 🌙 مسلسلات رمضان ================= */
  var RAMADAN = { 2027: '2027-02-08', 2028: '2028-01-28', 2029: '2029-01-16', 2030: '2030-01-06' };
  function ramadanNow() {
    var m = store('ramadanMode') || 'auto', now = Date.now();
    var keys = Object.keys(RAMADAN).sort();
    for (var i = 0; i < keys.length; i++) {
      var st = new Date(RAMADAN[keys[i]] + 'T00:00:00').getTime();
      if (m === 'on' ? now < st + 45 * 864e5 : (now > st - 14 * 864e5 && now < st + 44 * 864e5)) return { y: +keys[i], start: st, days: Math.ceil((st - now) / 864e5) };
    }
    return m === 'on' ? { y: new Date().getFullYear(), start: now, days: 0 } : null;
  }
  function ramadanSeries(R) {
    var y = R.y, iso = function (t) { return new Date(t).toISOString().slice(0, 10); };
    var cin = langLoader(2, '9', '', { year: y + ',' + y, star: '', sort: 'added' });
    var a = cin().then(function (l1) { return cin().then(function (l2) { return l1.concat(l2); }); }).catch(function () { return []; });
    var b = tmOn() ? tmdb('discover/tv', { with_original_language: 'ar', 'first_air_date.gte': iso(R.start - 12 * 864e5), 'first_air_date.lte': iso(R.start + 12 * 864e5), sort_by: 'popularity.desc', language: 'ar' })
      .then(function (d) { return tmRow(d.results, 'tv', 30); }).catch(function () { return []; }) : Promise.resolve([]);
    return Promise.all([b, a]).then(function (r) { var s = {}; return r[0].concat(r[1]).filter(function (x) { if (s[x.nb]) return false; s[x.nb] = 1; return true; }); });
  }
  function renderRamadan() {
    var me = current, R = ramadanNow() || { y: 2027, start: new Date(RAMADAN[2027]).getTime(), days: Math.ceil((new Date(RAMADAN[2027]).getTime() - Date.now()) / 864e5) };
    view.innerHTML = '<div class="page ramadan"><div class="page-title">🌙 مسلسلات رمضان ' + R.y + '</div>' +
      (R.days > 0 ? '<div class="rm-count">باقي <b>' + R.days + '</b> يوم على رمضان (تقريباً) 🌙</div>' : '') +
      '<div id="rmMine"></div><div id="rmAll"><div class="msg">⏳ جاي أجيب مسلسلات رمضان…</div></div></div>';
    var mine = cwList().map(cwItem).filter(function (x) {
      var y = +(x.year || (cache[x.nb] || {}).year || 0);
      return x.series && (!y || y >= R.y) && speaksArabic(cache[x.nb] || x);
    });
    if (mine.length) { $('#rmMine').innerHTML = rowHTML('📍 مسلسلاتك — وين وصلت', mine); bindCards($('#rmMine')); }
    ramadanSeries(R).then(function (l) {
      if (current !== me) return;
      l = kidsFilter(l);
      var box = $('#rmAll');
      box.innerHTML = l.length ? '<h2 class="sec-h">كل مسلسلات رمضان ' + R.y + '</h2><div class="grid" id="g">' + l.map(function (x) { return cardHTML(x); }).join('') + '</div>' :
        '<div class="msg">' + (R.days > 0 ? 'المسلسلات تنزل من يبدي رمضان، ارجع بعدين 🌙' : 'بعد ما نزلت مسلسلات بسينمانا') + '</div>';
      bindCards(box); if (!mine.length) focus($('.card', view));
    });
    if (mine.length) focus($('.card', view));
  }

  /* ================= ✨ اكتشف ================= */
  function renderDiscover() {
    var R = ramadanNow();
    var tiles = [['actors', '🎭', 'الممثلين', 'عرب وأجانب، حسب الشهرة'], ['plays', '🎪', 'المسرحيات', 'مصرية، خليجية، عراقية، شامية'],
      ['tmach', '⏳', 'آلة الزمن', 'اختار سنة وشوف شنو جان ينعرض'],
      ['gems', '💎', 'جواهر مخفية', 'تقييم عالي ومحد سمع بيها'], ['studios', '🏢', 'المجموعات', 'حسب الشركة: مارفل، ديزني، Apple TV+…'], ['ramadan', '🌙', 'رمضان ' + (R ? R.y : 2027), R && R.days > 0 ? 'باقي ' + R.days + ' يوم' : 'مسلسلات الموسم']];
    view.innerHTML = '<div class="page"><div class="page-title">✨ اكتشف</div><div class="disc">' + tiles.map(function (t) {
      return '<button class="f disc-t" data-d="' + t[0] + '"><i>' + t[1] + '</i><b>' + t[2] + '</b><span>' + t[3] + '</span></button>';
    }).join('') + '</div></div>';
    $$('.disc-t', view).forEach(function (b) {
      b.onclick = function () {
        var d = b.getAttribute('data-d');
        go({ actors: function () { renderActors(); }, plays: function () { renderPlays(); }, tmach: function () { renderTimeMachine(); },
          gems: renderGems, studios: renderStudios, ramadan: renderRamadan }[d]);
      };
    });
    focus($('.disc-t', view));
  }

  /* ---- صفوف إضافية بالرئيسية: رمضان (بموسمه) + جواهر مخفية ---- */
  /* ---- 🎄 أشرطة المواسم: تطلع بالرئيسية قرب المناسبة وتختفي بعدها ----
     from/to = شهر-يوم (تلف على رأس السنة). kw = كلمات TMDB (تنطابق بالاسم بالضبط وتنحفظ شهرين). */
  var SEASONS = [
    { k: 'xmas', t: '🎄 أفلام الكرسمس', from: '12-01', to: '12-28', kw: ['christmas', 'christmas eve', 'santa claus', 'christmas party', 'christmas tree', 'christmas gift', 'north pole', 'christmas spirit', 'holiday season'] },
    { k: 'ny', t: '🎆 أفلام رأس السنة', from: '12-24', to: '01-04', kw: ["new year's eve", 'new year', "new year's day", 'new year party'] },
    { k: 'winter', t: '❄️ أفلام الشتاء: برد وثلج ومطر', from: '12-05', to: '02-20', kw: ['snow', 'winter', 'blizzard', 'snowstorm', 'rain', 'cold'] },
    { k: 'love', t: '❤️ أفلام عيد الحب', from: '02-01', to: '02-15', kw: ["valentine's day"] },
    { k: 'mom', t: '💐 أفلام عيد الأم', from: '03-07', to: '03-22', kw: ['mother daughter relationship', 'mother son relationship', 'single mother', 'motherhood'] },
    { k: 'summer', t: '🏖️ أفلام الصيف', from: '06-20', to: '08-25', kw: ['summer', 'summer vacation', 'summer camp', 'beach'] },
    { k: 'school', t: '🎒 العودة للمدارس', from: '09-01', to: '09-25', kw: ['high school', 'school', 'teacher'] },
    { k: 'hw', t: '🎃 أفلام الهالوين', from: '10-15', to: '11-01', kw: ['halloween'] },
    // المناسبات الهجرية: anchor تاريخ معروف، والباقي يتحسب بالسنة القمرية (354.367 يوم، الفرق يوم أو يومين بعد 10 سنين)
    { k: 'fitr', t: '🎉 أفلام العيد: كوميديا وعائلي', hijri: '2027-03-10', before: 4, after: 4,
      q: { with_original_language: 'ar', with_genres: '35|10751', 'vote_count.gte': 15 }, qk: { with_genres: '16', 'vote_count.gte': 300 } },
    { k: 'adha', t: '🐑 أفلام عيد الأضحى: كوميديا وعائلي', hijri: '2027-05-17', before: 5, after: 5,
      q: { with_original_language: 'ar', with_genres: '35|10751', 'vote_count.gte': 15 }, qk: { with_genres: '16', 'vote_count.gte': 300 } },
    { k: 'mawlid', t: '🕌 أفلام إسلامية وتاريخية (المولد النبوي)', hijri: '2027-08-15', before: 6, after: 3,
      kw: ['islam', 'prophet muhammad', 'islamic history', 'muslim', 'mecca', 'hajj'], vc: 15 }
  ];
  var LUNAR = 354.367 * 864e5;
  function hijriNear(anchor, before, after, now) {
    var a = new Date(anchor + 'T00:00:00').getTime(), k = Math.round((now - a) / LUNAR), d = a + k * LUNAR;
    return now >= d - before * 864e5 && now <= d + (after + 1) * 864e5;
  }
  function seasonsNow(d) {
    if (store('seasonMode') === 'off') return [];
    d = d || new Date();
    var md = function (x) { var a = x.split('-'); return +a[0] * 100 + +a[1]; }, t = (d.getMonth() + 1) * 100 + d.getDate();
    var on = SEASONS.filter(function (S) {
      if (S.hijri) return hijriNear(S.hijri, S.before, S.after, d.getTime());
      var a = md(S.from), b = md(S.to); return a <= b ? t >= a && t <= b : t >= a || t <= b;
    });
    return on.filter(function (S) { return S.hijri; }).concat(on.filter(function (S) { return !S.hijri; })).slice(0, 3);   // المناسبات الهجرية أولاً
  }
  /* ---- 🎨 شكل المواسم (2.9.6): class ssn-XXX على <html> حسب التاريخ (الألوان والرسمة بـ style.css) ----
     store('seasonLook'): 'auto' (الافتراضي) أو 'off' أو اسم موسم للتجربة. يتفحص مرة بالفتحة وكل 6 ساعات، بلا أي طلب. */
  var LOOKS = [   // k = الألوان والرسمة (ssn-)، g = الكتابة (ssg-)
    { k: 'ramadan', g: 'ramadan', t: '🌙 رمضان', f: function (d) { var n = d.getTime(); for (var y in RAMADAN) { var st = new Date(RAMADAN[y] + 'T00:00:00').getTime(); if (n >= st && n < st + 30 * 864e5) return true; } return false; } },
    { k: 'eid', g: 'fitr', t: '🎉 عيد الفطر', hijri: '2027-03-10', before: 1, after: 3 },
    { k: 'eid', g: 'adha', t: '🎉 عيد الأضحى', hijri: '2027-05-17', before: 1, after: 4 },
    { k: 'muharram', g: 'muharram', t: '🏴 محرم', hijri: '2027-06-06', before: 0, after: 10 },
    { k: 'mawlid', g: 'mawlid', t: '🕌 المولد النبوي', hijri: '2027-08-15', before: 3, after: 2 },
    { k: 'national', g: 'national', t: '🇮🇶 العيد الوطني', from: '10-01', to: '10-04' },
    { k: 'mom', g: 'mom', t: '💐 عيد الأم', from: '03-18', to: '03-21' },
    { k: 'spring', g: 'nowruz', t: '🌸 نوروز', from: '03-20', to: '03-23' },
    { k: 'winter', g: 'newyear', t: '🎆 رأس السنة', from: '12-25', to: '01-03' },
    { k: 'winter', g: 'winter', t: '❄️ الشتاء', from: '12-01', to: '02-15' },
    { k: 'spring', g: 'spring', t: '🌸 الربيع', from: '03-10', to: '04-30' },
    { k: 'summer', g: 'summer', t: '☀️ الصيف', from: '06-15', to: '08-31' },
    { k: 'autumn', g: 'autumn', t: '🍂 الخريف', from: '10-05', to: '11-25' }
  ];
  function lookNow(d) {
    var m = store('seasonLook') || 'auto';
    if (m === 'off') return null;
    if (m !== 'auto') { for (var j = 0; j < LOOKS.length; j++) if (LOOKS[j].g === m || LOOKS[j].k === m) return LOOKS[j]; return null; }
    d = d || new Date();
    var md = function (x) { var a = x.split('-'); return +a[0] * 100 + +a[1]; }, t = (d.getMonth() + 1) * 100 + d.getDate();
    for (var i = 0; i < LOOKS.length; i++) {   // الترتيب = الأولوية: الدينية، بعدين الوطني وعيد الأم، بعدين الفصول
      var L = LOOKS[i];
      if (L.f ? L.f(d) : L.hijri ? hijriNear(L.hijri, L.before, L.after, d.getTime()) : (function (a, b) { return a <= b ? t >= a && t <= b : t >= a || t <= b; })(md(L.from), md(L.to))) return L;
    }
    return null;
  }
  var lookCur = [];
  function seasonLook() {
    var L = lookNow(), k = L ? ['ssn-' + L.k, 'ssg-' + L.g] : [], R = document.documentElement.classList;
    if (k.join() === lookCur.join()) return;
    lookCur.forEach(function (c) { R.remove(c); });
    k.forEach(function (c) { R.add(c); });
    lookCur = k;
  }
  function tmKwIds(names) {
    return Promise.all(names.map(function (n) {
      return tmdb('search/keyword', { query: n }, 60 * 864e5).then(function (d) {
        var r = (d.results || []).filter(function (x) { return String(x.name).toLowerCase() === n; })[0]; return r ? r.id : null;
      }).catch(function () { return null; });
    })).then(function (ids) { return ids.filter(Boolean); });
  }
  // أفلام الموسم الموجودة بسينمانا (الأشهر أولاً). kids: رسوم وعائلي بس.
  // أول دفعة = صفحات TMDB 1-3 (تنحفظ 5 أيام)، و«عرض المزيد» يكمّل 3 صفحات بكل مرة لحد 15 صفحة
  var SSN_PG = 3, SSN_MAXPG = 15;
  function seasonQ(S, kids) {
    return (S.kw ? tmKwIds(S.kw) : Promise.resolve(null)).then(function (ids) {
      if (ids && !ids.length) return null;
      var o = Object.assign({ sort_by: 'popularity.desc', 'vote_count.gte': kids ? 10 : (S.vc || 25) }, ids ? { with_keywords: ids.join('|') } : (kids && S.qk) || S.q);
      if (kids) { if (ids || !S.qk) o.with_genres = '16|10751'; } else if (!o.with_genres) o.without_genres = '27';
      return o;
    });
  }
  // صفحات TMDB من..لحد → الموجود بسينمانا. null = خلصت صفحات TMDB
  function seasonPages(S, kids, from) {
    return seasonQ(S, kids).then(function (o) {
      if (!o || from > SSN_MAXPG) return null;
      var pgs = []; for (var p = from; p < from + SSN_PG && p <= SSN_MAXPG; p++) pgs.push(p);
      return Promise.all(pgs.map(function (pg) {
        return tmdb('discover/movie', Object.assign({}, o, { page: pg }), 3 * 864e5).then(function (d) { return { r: d.results || [], tp: d.total_pages || 1 }; }).catch(function () { return { r: [], tp: 0 }; });
      })).then(function (rs) {
        var all = [], tp = 0; rs.forEach(function (x) { all = all.concat(x.r); tp = Math.max(tp, x.tp); });
        if (!all.length) return null;
        return tmRow(all, 'movie', all.length, true).then(function (l) { l = l.map(lite); return { l: kids ? l.filter(kidsOk) : l, end: from + SSN_PG > Math.min(tp, SSN_MAXPG) }; });
      });
    });
  }
  function seasonItems(S, kids) {
    return tmCached('ssn2' + (kids ? 'k:' : ':') + S.k, 5 * 864e5, function () {
      return seasonPages(S, kids, 1).then(function (r) { return r ? r.l : []; });
    });
  }
  // محمّل «عرض المزيد»: p=0 الدفعة الأولى، وبعدها نكمّل (ونعدّي الدفعات اللي ما طلع بيها شي بسينمانا)
  function seasonLoader(S, kids, first) {
    var seen, next, done;
    var reset = function () { seen = {}; next = 1 + SSN_PG; done = false; first.forEach(function (x) { seen[x.nb] = 1; }); };
    var more = function () {
      if (done) return Promise.resolve([]);
      var from = next; next += SSN_PG;
      return seasonPages(S, kids, from).then(function (r) {
        if (!r) { done = true; return []; }
        if (r.end) done = true;
        var l = r.l.filter(function (x) { if (seen[x.nb]) return false; seen[x.nb] = 1; return true; });
        return l.length || done ? l : more();
      });
    };
    return function (p) { if (!p) { reset(); return Promise.resolve(first); } return more(); };
  }
  // يرسم أشرطة المواسم بالصندوق، وحدة ورا الثانية (مو سوا) وبعد ما توكف ضغط
  function seasonRows(box, me, kids) {
    if (!box || !tmOn()) return;
    var list = seasonsNow(); if (!list.length) return;
    var seq = Promise.resolve();
    list.forEach(function (S) {
      var d = document.createElement('div'); box.appendChild(d);
      seq = seq.then(function () {
        if (current !== me) return;
        return seasonItems(S, kids).then(function (l) {
          if (kids) l = l.filter(kidsOk);
          if (current !== me || l.length < 4) return;
          remember(l);
          whenIdle(function () { if (current !== me) return; d.innerHTML = rowHTML(S.t, l.slice(0, 20), seasonLoader(S, kids, l)); bindCards(d); });
        }).catch(function () {});
      });
    });
  }
  // 🇮🇶 أحدث الأفلام والمسلسلات العربية: الأحدث بتاريخ الإصدار (مو الإضافة).
  // مصدرين: (1) TMDB عربي بتاريخ الإصدار (الأحدث أولاً) → الموجود منه بسينمانا؛ (2) سينمانا صوت عربي (لغة 9) لهالسنتين.
  // كل عمل إله مفتاح ترتيب: تاريخ TMDB إذا نعرفه، وإلا السنة. تنحفظ ساعة وتتحدث بالخلفية كل ما تفتح الرئيسية.
  function arabicLatest(kind, f) {
    var y = Math.max(new Date().getFullYear(), 2026);
    return langLoader(kind, '9', '', f || { year: (y - 1) + ',' + (y + 1), star: '', sort: 'added' });
  }
  var AR_PG = 3, AR_MAXPG = 12;
  function arTmQ(kind) {
    var y = Math.max(new Date().getFullYear(), 2026), today = new Date().toISOString().slice(0, 10);
    return kind === 2 ? { with_original_language: 'ar', sort_by: 'first_air_date.desc', 'first_air_date.gte': (y - 2) + '-01-01', 'first_air_date.lte': today }
      : { with_original_language: 'ar', sort_by: 'primary_release_date.desc', 'primary_release_date.gte': (y - 2) + '-01-01', 'primary_release_date.lte': today, 'with_runtime.gte': 60 };
  }
  // صفحات TMDB from.. → أعمال سينمانا ويا تاريخها (_d). null = خلصت
  // fg (2.10.4): «عرض المزيد» (المستخدم ينتظر): بلا انتظار توقف الضغط و4 سوا بدل 2
  function arTmPages(kind, from, fg) {
    fg = fg && !TVX;   // التلفزيون يبقى مثل قبل (ينتظر توقف الضغط) حتى الأسهم تبقى خفيفة
    if (!tmOn() || from > AR_MAXPG) return Promise.resolve(null);
    var pgs = []; for (var p = from; p < from + AR_PG && p <= AR_MAXPG; p++) pgs.push(p);
    return Promise.all(pgs.map(function (pg) {
      return tmdb(kind === 2 ? 'discover/tv' : 'discover/movie', Object.assign({ page: pg }, arTmQ(kind)), 6 * 3600e3).then(function (d) { return { r: d.results || [], tp: d.total_pages || 1 }; }).catch(function () { return { r: [], tp: 0 }; });
    })).then(function (rs) {
      var all = [], tp = 0; rs.forEach(function (x) { all = all.concat(x.r); tp = Math.max(tp, x.tp); });
      if (!all.length) return null;
      return pool(all.map(function (r) { return function () { return (fg ? Promise.resolve() : idleP()).then(function () { return tmToCinemana(r, kind === 2 ? 'tv' : 'movie', true); }).then(function (x) { return x ? { x: x, d: r.release_date || r.first_air_date || '' } : null; }).catch(function () { return null; }); }; }), fg ? 4 : 2)
        .then(function (l) { return { l: l.filter(Boolean).map(function (o) { var it = lite(o.x); it._d = o.d; return it; }), end: from + AR_PG > Math.min(tp, AR_MAXPG) }; });
    });
  }
  function arKey(x) { return x._d || (x.year ? x.year + '-00-00' : '0000'); }
  function arabicRows(box, me) {
    if (!box || isKids()) return;
    // 2.10.3: مرة وحدة: الشريطين ينبنون من جديد حتى المخفي (اللي انحفظ «ما موجود») يندور عليه بالسيرفرين
    if (!store('arFix3')) { store('c:arm2', null); store('c:ars2', null); store('arFix3', 1); }
    var mk = function (kind) {
      return persisted(kind === 2 ? 'ars2' : 'arm2', function () {
        var ld = arabicLatest(kind);
        var cin = ld().then(function (a) { return a.length >= 20 ? a : ld().then(function (b) { return a.concat(b); }); }).then(function (l) {
          // اللي ما نعرف أصله: نسأل TMDB (4 سوا، محفوظ) حتى نشيل المدبلج التركي وغيره
          var amb = tmOn() ? l.filter(function (x) { return !arabCat(x) && !tmMatches()[x.root || x.nb]; }).slice(0, 40) : [];
          return pool(amb.map(function (x) { return function () { return idleP().then(function () { return tmMatchItem(x); }).catch(function () { return null; }); }; }), 2).then(function () { return l.filter(function (x) { return !dubForeign(x); }); });
        }).catch(function () { return []; });
        var tm = arTmPages(kind, 1).then(function (r) { return r ? r.l : []; }).catch(function () { return []; });
        return Promise.all([tm, cin]).then(function (r) {
          var seen = {}, out = [];
          r[0].concat(r[1]).forEach(function (x) { var k = x.root || x.nb; if (seen[k]) return; seen[k] = 1; out.push(x); });
          out.sort(function (a, b) { var ka = arKey(a), kb = arKey(b); return ka < kb ? 1 : ka > kb ? -1 : 0; });
          return out.slice(0, 40).map(function (x) { var o = slim(x); if (x._d) o._d = x._d; return o; });
        });
      }, 3600e3).catch(function () { return []; });
    };
    var d1 = document.createElement('div'), d2 = document.createElement('div'); box.appendChild(d1); box.appendChild(d2);
    // «عرض المزيد»: نكمّل صفحات TMDB (الأحدث إصداراً)، وبعدها سينمانا صوت عربي بلا شرط سنة
    var more = function (kind, first) {
      var seen, next, tmDone, ld;
      var reset = function () { seen = {}; next = 1 + AR_PG; tmDone = !tmOn(); ld = arabicLatest(kind, { year: '', star: '', sort: 'year_desc' }); first.forEach(function (x) { seen[x.root || x.nb] = 1; }); };
      var fresh = function (l) { return l.filter(function (x) { var k = x.root || x.nb; if (seen[k] || dubForeign(x)) return false; seen[k] = 1; return true; }); };
      var step = function () {
        if (!tmDone) {
          var from = next; next += AR_PG;
          return arTmPages(kind, from, true).then(function (r) {
            if (!r || r.end) tmDone = true;
            var l = r ? fresh(r.l) : [];
            return l.length ? l : step();
          });
        }
        return ld().then(function (l) { l = fresh(l || []); l.sort(function (a, b) { return (+b.year || 0) - (+a.year || 0); }); return l; });
      };
      // 2.10.4: الدفعة الجاية تنجاب من هسه (وانت تشوف الحالية)، فمن تنزل تلگاها جاهزة
      var pre = null, nextStep = function () { var q = pre || step(); pre = null; q.then(function (l) { if (l && l.length && !tmDone && !TVX) pre = step(); }); return q; };
      return function (p) { if (!p) { reset(); pre = TVX ? null : step(); return Promise.resolve(first); } return nextStep(); };
    };
    var d3 = document.createElement('div'); box.appendChild(d3); setTimeout(function () { if (current === me) shortRow(d3, me); }, 2000);
    [[1, d1, '🎬 أحدث الأفلام العربية'], [2, d2, '📺 أحدث المسلسلات العربية']].forEach(function (r) {
      mk(r[0]).then(function (l) {
        if (current !== me || l.length < 4) return;
        remember(l);
        whenIdle(function () { if (current !== me) return; r[1].innerHTML = rowHTML(r[2], l.slice(0, 20), more(r[0], l)); bindCards(r[1]); });
      });
    });
  }
  // ⏱️ مسلسلات قصيرة: TMDB نوع «Miniseries» (with_type=2)، الأحدث عرضاً أولاً، الموجود منها بسينمانا.
  // الشريط: أول 3 صفحات (يتحدث كل 6 ساعات بالخلفية)، و«عرض المزيد» يكمّل لحد 25 صفحة (500 مسلسل بـ TMDB)
  var SH_PG = 5, SH_MAXPG = 25;
  function shortPages(from) {
    if (!tmOn() || from > SH_MAXPG) return Promise.resolve(null);
    var today = new Date().toISOString().slice(0, 10), pgs = [];
    for (var p = from; p < from + SH_PG && p <= SH_MAXPG; p++) pgs.push(p);
    return Promise.all(pgs.map(function (pg) {
      return tmdb('discover/tv', { with_type: 2, sort_by: 'first_air_date.desc', 'first_air_date.lte': today, 'vote_count.gte': 15, page: pg }, 6 * 3600e3)
        .then(function (d) { return { r: d.results || [], tp: d.total_pages || 1 }; }).catch(function () { return { r: [], tp: 0 }; });
    })).then(function (rs) {
      var all = [], tp = 0; rs.forEach(function (x) { all = all.concat(x.r); tp = Math.max(tp, x.tp); });
      if (!all.length) return null;
      return pool(all.map(function (r) { return function () { return idleP().then(function () { return shortMap([r]); }); }; }), 2).then(function (ls) { var l = [].concat.apply([], ls); return { l: kidsFilter(l), end: from + SH_PG > Math.min(tp, SH_MAXPG) }; });
    });
  }
  // صفحة «⏱️ مسلسلات قصيرة» كاملة: تفحص TMDB (Miniseries، الأشهر) صفحة صفحة وانت بالصفحة، وتحفظ اللي لگته (tc:short2)،
  // ويا فلاتر: الترتيب (الأشهر/الأحدث/الأقدم/أبجدي/IMDb) والسنة والصنف
  var SHORT_MAXP = 40, SHORT_MAX = 700;
  var OL_NAMES = { ar: 'عربي', en: 'إنگليزي', es: 'إسباني', ja: 'ياباني', ko: 'كوري', tr: 'تركي', fr: 'فرنسي', de: 'ألماني', it: 'إيطالي', zh: 'صيني', hi: 'هندي', pt: 'برتغالي', ru: 'روسي', da: 'دنماركي', sv: 'سويدي', no: 'نرويجي', nl: 'هولندي', pl: 'بولندي', th: 'تايلندي', fa: 'فارسي', he: 'عبري', cn: 'كانتوني', tl: 'فلبيني', id: 'إندونيسي', fi: 'فنلندي', is: 'آيسلندي', uk: 'أوكراني', cs: 'تشيكي', el: 'يوناني', hu: 'هنغاري' };
  function shortState() {
    var S = store('tc:short2');
    if (!S || S.v !== 1) S = { v: 1, t: Date.now(), p: 0, tp: null, n: 0, tot: 0, items: [] };
    if (Date.now() - S.t > 3 * 864e5) { S.t = Date.now(); S.p = 0; S.tp = null; S.n = 0; S.tot = 0; }   // كل 3 أيام نعيد الفحص (الجديد) ونخلي اللي لگيناه
    return S;
  }
  function shortMap(results) {
    return pool((results || []).map(function (r) { return function () {
      return tmToCinemana(r, 'tv').then(function (x) { if (!x) return null; var o = lite(x); o._g = r.genre_ids || []; o._ol = r.original_language || ''; o._d = r.first_air_date || ''; o.series = true; if (!o.year && o._d) o.year = o._d.slice(0, 4); return o; }).catch(function () { return null; });
    }; }), 3).then(function (l) { return l.filter(Boolean); });
  }
  function renderShort() {
    var me = current, S = shortState(), have = {}, busy = false, done = false, gsel = store('lf:shortG') || '', lsel = store('lf:shortL') || '';
    S.items.forEach(function (x) { have[x.nb] = 1; });
    view.innerHTML = '<div class="page"><div class="page-title">⏱️ مسلسلات قصيرة</div><p class="hint" style="font-size:26px;color:#9fb0c2">مسلسلات حلقاتها قليلة (ميني سيريز)، والموجود منها بسينمانا بس.</p>' +
      '<div class="chips" id="shL"></div><div class="chips" id="shG" style="margin-top:10px"></div><div class="fbar" id="lfB" style="margin-top:14px"></div><div class="hint st-cnt" id="shN" style="font-size:24px;color:#9fb0c2;margin:6px 0 16px"></div><div class="grid" id="g"></div><div class="tm-credit">البيانات من TMDB</div></div>';
    var ok = function (it) { return (!gsel || (it._g || []).indexOf(+gsel) >= 0) && (!lsel || it._ol === lsel) && (!isKids() || kidsOk(it)); };
    var f = store('lf:short') || { sort: 'new', year: '' }, rgT = 0;
    var sorted = function (l) { return f.sort === 'new' && !f.year ? l.slice().sort(function (a, b) { return String(b._d || b.year || '') < String(a._d || a.year || '') ? -1 : 1; }) : lfApply(l, f); };
    var shownHTML = function () { var l = sorted(S.items.filter(ok)); return l.length ? l.map(function (it) { return cardHTML(it); }).join('') : '<div class="msg grid-wait">' + (S.items.length ? 'ماكو شي بهالفلتر' + (done ? '' : ' (بعده يدور…)') : '⏳ جاي أدور على المسلسلات القصيرة…') + '</div>'; };
    var counter = function () { var el = $('#shN'); if (el) el.textContent = 'موجود بسينمانا: ' + S.items.length + ' مسلسل · فحصت ' + S.n + (S.tot ? ' من أصل ' + S.tot : '') + (done ? ' ✓ خلص الفحص' : ' … يكمل وانت تتصفح'); };
    var genres = function () {
      var c = {}; S.items.forEach(function (x) { (x._g || []).forEach(function (g) { if (TM_GENRES[g]) c[g] = (c[g] || 0) + 1; }); });
      var ks = Object.keys(c).sort(function (a, b) { return c[b] - c[a]; });
      $('#shG').innerHTML = '<button class="f chip' + (!gsel ? ' on' : '') + '" data-g="">كل الأصناف</button>' + ks.map(function (g) { return '<button class="f chip' + (String(gsel) === g ? ' on' : '') + '" data-g="' + g + '">' + esc(TM_GENRES[g]) + ' (' + c[g] + ')</button>'; }).join('');
      $$('#shG .chip', view).forEach(function (b) { b.onclick = function () { gsel = b.getAttribute('data-g'); store('lf:shortG', gsel); genres(); draw(); focus($('#shG .chip.on', view)); }; });
      // اللغة الأصلية (من TMDB)
      var lc = {}; S.items.forEach(function (x) { if (x._ol) lc[x._ol] = (lc[x._ol] || 0) + 1; });
      var lks = Object.keys(lc).sort(function (a, b) { return lc[b] - lc[a]; });
      $('#shL').innerHTML = '<button class="f chip' + (!lsel ? ' on' : '') + '" data-l="">كل اللغات</button>' + lks.map(function (l) { return '<button class="f chip' + (lsel === l ? ' on' : '') + '" data-l="' + esc(l) + '">' + esc(OL_NAMES[l] || l) + ' (' + lc[l] + ')</button>'; }).join('');
      $$('#shL .chip', view).forEach(function (b) { b.onclick = function () { lsel = b.getAttribute('data-l'); store('lf:shortL', lsel); genres(); draw(); focus($('#shL .chip.on', view)); }; });
    };
    var draw = function () { remember(S.items); regrid($('#g'), shownHTML()); counter(); };
    var redraw = function () { if (!rgT) rgT = setTimeout(function () { rgT = 0; if (current === me && $('#g')) { draw(); if (!view.contains(document.activeElement) || !$('#shG').contains(document.activeElement) && !$('#shL').contains(document.activeElement)) genres(); } }, 1500); };
    lfBind($('#lfB'), f, 'lf:short', 'new', draw);
    var save = function () { if (S.items.length > SHORT_MAX) S.items = S.items.slice(0, SHORT_MAX); try { store('tc:short2', S); } catch (e) { /* */ } };
    var step = function () {
      if (current !== me || busy) return;
      if (Date.now() - keyAt < 1200) { setTimeout(step, 900); return; }
      var pg = S.p + 1;
      if (S.items.length >= SHORT_MAX || pg > Math.min(SHORT_MAXP, S.tp == null ? 1 : S.tp)) { done = true; counter(); if (!S.items.length) $('#g').innerHTML = '<div class="msg">ما لگيت شي هسه</div>'; return; }
      busy = true;
      tmdb('discover/tv', { with_type: 2, sort_by: 'popularity.desc', 'vote_count.gte': 10, page: pg }, 3 * 864e5).then(function (d) {
        if (S.tp == null) S.tot = d.total_results || 0;
        S.tp = d.total_pages || 0; S.p = pg; S.n += (d.results || []).length;
        return shortMap(d.results);
      }).then(function (l) {
        busy = false;
        var nw = l.filter(function (x) { if (have[x.nb]) return false; have[x.nb] = 1; return true; });
        S.items = S.items.concat(nw); save();
        if (current !== me) return;
        remember(nw); redraw(); counter();
        setTimeout(step, 200);
      }).catch(function () { busy = false; S.p = pg; if (current === me) setTimeout(step, 1500); });
    };
    // نبدي باللي بشريط الرئيسية (محفوظ) حتى الصفحة ما تبقى فارغة
    var seed = (store('c:shortS') || {}).v || [];
    seed.forEach(function (x) { if (!have[x.nb]) { have[x.nb] = 1; S.items.push(x); } });
    genres(); draw(); focus($('#shG .chip', view)); step();
  }
  function shortRow(box, me) {
    if (!box || !tmOn()) return;
    var d = document.createElement('div'); box.appendChild(d);
    persisted('shortS', function () { return shortPages(1).then(function (r) { return r ? r.l : []; }); }, 6 * 3600e3).catch(function () { return []; }).then(function (l) {
      var S = store('tc:short2');   // إذا فتحت الصفحة الكاملة قبل: الشريط ياخذ منها (الأحدث أولاً)
      if (S && S.items && S.items.length > l.length) { var hv = {}; l.forEach(function (x) { hv[x.nb] = 1; }); l = l.concat(S.items.filter(function (x) { return !hv[x.nb]; }).sort(function (a, b) { return String(b._d || b.year || '') < String(a._d || a.year || '') ? -1 : 1; })); }
      if (current !== me || l.length < 4) return;
      remember(l);
      var seen, next, done;
      var more = function (p) {
        if (!p) { seen = {}; next = 1 + SH_PG; done = false; l.forEach(function (x) { seen[x.nb] = 1; }); return Promise.resolve(l); }
        return (function step() {
          if (done) return Promise.resolve([]);
          var from = next; next += SH_PG;
          return shortPages(from).then(function (r) {
            if (!r || r.end) done = true;
            var out = r ? r.l.filter(function (x) { if (seen[x.nb]) return false; seen[x.nb] = 1; return true; }) : [];
            return out.length || done ? out : step();
          });
        })();
      };
      whenIdle(function () { if (current !== me) return; d.innerHTML = rowHTML('⏱️ مسلسلات قصيرة (حلقات قليلة)', l.slice(0, 20), 'short'); bindCards(d); });
    });
  }
  /* ---- 🔟 الأكثر مشاهدة هالأسبوع: ترند TMDB (أفلام + مسلسلات) ← بس الموجود بسينمانا، أول 10 بالترتيب ---- */
  function top10Row(box, me) {
    if (!box || !tmOn()) return;
    persisted('top10', function () {
      return Promise.all([1, 2].map(function (pg) { return tmdb('trending/all/week', { page: pg }, 12 * 3600e3).then(function (d) { return d.results || []; }).catch(function () { return []; }); }))
        .then(function (r) {
          var l = r[0].concat(r[1]).filter(function (x) { return (x.media_type === 'movie' || x.media_type === 'tv') && !x.adult; });
          // دفعات صغيرة بالخلفية، ونوقف أول ما نلگى 10 (حتى ما نطابق 40 بلا داعي)
          var out = [], seen = {}, i = 0;
          var step = function () {
            if (out.length >= 10 || i >= l.length) return Promise.resolve(out.slice(0, 10));
            var b = l.slice(i, i + 6); i += 6;
            return tmRow(b, null, 6, true).then(function (xs) { xs.forEach(function (x) { if (!seen[x.root || x.nb] && out.length < 10) { seen[x.root || x.nb] = 1; out.push(x); } }); return step(); });
          };
          return step();
        });
    }, 12 * 3600e3).catch(function () { return []; }).then(function (l) {
      if (current !== me || l.length < 5) return;
      remember(l);
      whenIdle(function () {
        if (current !== me) return;
        box.innerHTML = rowHTML('🔟 الأكثر مشاهدة هالأسبوع', l);
        $$('.card .poster', box).forEach(function (p, n) { p.insertAdjacentHTML('beforeend', '<span class="rank">' + (n + 1) + '</span>'); });
        bindCards(box);
      });
    });
  }
  function extraHomeRows(box, me) {
    if (!box || isKids() || !tmOn()) return;
    var R = ramadanNow();
    var dT = document.createElement('div'); box.appendChild(dT);
    var d0 = document.createElement('div'), d1 = document.createElement('div'), d2 = document.createElement('div'); box.appendChild(d0); box.appendChild(d1); box.appendChild(d2);
    setTimeout(function () { if (current === me) top10Row(dT, me); }, 1000);
    setTimeout(function () { seasonRows(d0, me); }, 1500);
    if (R) ramadanSeries(R).then(function (l) { if (current !== me || l.length < 3) return; d1.innerHTML = rowHTML('🌙 مسلسلات رمضان ' + R.y, l.slice(0, 20), function (p) { return Promise.resolve(p ? [] : l); }); bindCards(d1); });
    setTimeout(function () {
      if (current !== me) return;
      gemsHome().then(function (l) {
        if (current !== me) return;
        var seen = {}; (store('seen') || []).forEach(function (x) { seen[x.nb] = 1; });
        l = l.filter(function (x) { return !seen[x.nb] && !store('pos:' + x.nb); });
        if (l.length < 4) return;
        remember(l); whenIdle(function () { if (current !== me) return; d2.innerHTML = rowHTML('💎 جواهر مخفية', l.slice(0, 20), function (p) { return Promise.resolve(p ? [] : l); }); bindCards(d2); });
      }).catch(function () {});
    }, 2500);
  }

  /* ---- رمز QR (بدون مكتبات): Byte mode، تصحيح M، إصدارات 1–6 ---- */
  function qrMatrix(text) {
    var bytes = [], i, j;
    var u = unescape(encodeURIComponent(text)); for (i = 0; i < u.length; i++) bytes.push(u.charCodeAt(i));
    var ECC = [0, 10, 16, 26, 18, 24, 16], BLK = [0, 1, 1, 1, 2, 2, 4];
    var rawMods = function (v) { var r = (16 * v + 128) * v + 64; if (v >= 2) { var na = Math.floor(v / 7) + 2; r -= (25 * na - 10) * na - 55; } return r; };
    var ver = 0, dataCw = 0;
    for (var v = 1; v <= 6; v++) { dataCw = Math.floor(rawMods(v) / 8) - ECC[v] * BLK[v]; if (4 + 8 + bytes.length * 8 <= dataCw * 8) { ver = v; break; } }
    if (!ver) return null;
    var size = ver * 4 + 17, M = [], F = [];
    for (i = 0; i < size; i++) { M.push([]); F.push([]); for (j = 0; j < size; j++) { M[i].push(false); F[i].push(false); } }
    var setF = function (x, y, d) { M[y][x] = d; F[y][x] = true; };
    // أنماط ثابتة
    for (i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = c[0] + dx, yy = c[1] + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, d !== 2 && d !== 4);
      }
    });
    var al = [];
    if (ver > 1) { var na = Math.floor(ver / 7) + 2, step = Math.ceil((ver * 4 + 4) / (na * 2 - 2)) * 2; al = [6]; for (var pos = size - 7; al.length < na; pos -= step) al.splice(1, 0, pos); }
    for (i = 0; i < al.length; i++) for (j = 0; j < al.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
      for (var ay = -2; ay <= 2; ay++) for (var ax = -2; ax <= 2; ax++) setF(al[i] + ax, al[j] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
    }
    var drawFormat = function (mask) {
      var data = (0 << 3) | mask, rem = data;   // M = 00
      for (var k = 0; k < 10; k++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var bits = ((data << 10) | rem) ^ 0x5412, b = function (n) { return ((bits >>> n) & 1) !== 0; };
      for (k = 0; k <= 5; k++) setF(8, k, b(k));
      setF(8, 7, b(6)); setF(8, 8, b(7)); setF(7, 8, b(8));
      for (k = 9; k < 15; k++) setF(14 - k, 8, b(k));
      for (k = 0; k < 8; k++) setF(size - 1 - k, 8, b(k));
      for (k = 8; k < 15; k++) setF(8, size - 15 + k, b(k));
      setF(8, size - 8, true);
    };
    drawFormat(0);
    // البيانات
    var bb = [], put = function (val, len) { for (var k = len - 1; k >= 0; k--) bb.push((val >>> k) & 1); };
    put(4, 4); put(bytes.length, 8); bytes.forEach(function (x) { put(x, 8); });
    var cap = dataCw * 8; put(0, Math.min(4, cap - bb.length)); put(0, (8 - bb.length % 8) % 8);
    for (var pad = 0xEC; bb.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var data = []; for (i = 0; i < bb.length; i += 8) { var by = 0; for (j = 0; j < 8; j++) by = (by << 1) | bb[i + j]; data.push(by); }
    var mul = function (x, y) { var z = 0; for (var k = 7; k >= 0; k--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> k) & 1) * x; } return z; };
    var eccLen = ECC[ver], nb = BLK[ver], rawCw = Math.floor(rawMods(ver) / 8), nShort = nb - rawCw % nb, shortLen = Math.floor(rawCw / nb);
    var div = []; for (i = 0; i < eccLen - 1; i++) div.push(0); div.push(1);
    var root = 1; for (i = 0; i < eccLen; i++) { for (j = 0; j < div.length; j++) { div[j] = mul(div[j], root); if (j + 1 < div.length) div[j] ^= div[j + 1]; } root = mul(root, 2); }
    var blocks = [], kk = 0;
    for (i = 0; i < nb; i++) {
      var dat = data.slice(kk, kk + shortLen - eccLen + (i < nShort ? 0 : 1)); kk += dat.length;
      var res = div.map(function () { return 0; });
      dat.forEach(function (b0) { var f = b0 ^ res.shift(); res.push(0); div.forEach(function (c, n) { res[n] ^= mul(c, f); }); });
      if (i < nShort) dat.push(0);
      blocks.push(dat.concat(res));
    }
    var all = [];
    for (i = 0; i < blocks[0].length; i++) for (j = 0; j < blocks.length; j++) if (i !== shortLen - eccLen || j >= nShort) all.push(blocks[j][i]);
    var bit = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) for (j = 0; j < 2; j++) {
        var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
        if (!F[y][x] && bit < all.length * 8) { M[y][x] = ((all[bit >>> 3] >>> (7 - (bit & 7))) & 1) !== 0; bit++; }
      }
    }
    // نختار القناع الأقل عقوبة (مبسّط: سلاسل طويلة + مربعات 2×2 + توازن الأسود)
    var maskFn = [function (x, y) { return (x + y) % 2 === 0; }, function (x, y) { return y % 2 === 0; }, function (x) { return x % 3 === 0; },
      function (x, y) { return (x + y) % 3 === 0; }, function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
      function (x, y) { return x * y % 2 + x * y % 3 === 0; }, function (x, y) { return (x * y % 2 + x * y % 3) % 2 === 0; },
      function (x, y) { return ((x + y) % 2 + x * y % 3) % 2 === 0; }];
    var apply = function (m) { for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) if (!F[y][x] && maskFn[m](x, y)) M[y][x] = !M[y][x]; };
    var penalty = function () {
      var p = 0, dark = 0, x, y, run, c;
      for (y = 0; y < size; y++) { run = 1; for (x = 1; x <= size; x++) { if (x < size && M[y][x] === M[y][x - 1]) run++; else { if (run >= 5) p += run - 2; run = 1; } } }
      for (x = 0; x < size; x++) { run = 1; for (y = 1; y <= size; y++) { if (y < size && M[y][x] === M[y - 1][x]) run++; else { if (run >= 5) p += run - 2; run = 1; } } }
      for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) { c = M[y][x]; if (c === M[y][x + 1] && c === M[y + 1][x] && c === M[y + 1][x + 1]) p += 3; }
      for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (M[y][x]) dark++;
      return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
    };
    var best = 0, bestP = 1e9;
    for (var m = 0; m < 8; m++) { apply(m); drawFormat(m); var pp = penalty(); if (pp < bestP) { bestP = pp; best = m; } apply(m); }
    apply(best); drawFormat(best);
    return M;
  }
  function qrSvg(text) {
    var M = qrMatrix(text); if (!M) return '';
    var n = M.length, q = 4, d = '';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (M[y][x]) d += 'M' + (x + q) + ' ' + (y + q) + 'h1v1h-1z';
    return '<svg viewBox="0 0 ' + (n + 2 * q) + ' ' + (n + 2 * q) + '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }
  /* ---- 📱 اكتب من موبايلك ---- */
  var remoteBr = null, remoteCb = null;
  function lunaSub(uri, params, cb) {
    try { var b = new window.PalmServiceBridge(); b.onservicecallback = function (m) { try { cb(JSON.parse(m)); } catch (e) { /* */ } }; b.call(uri, JSON.stringify(params)); return b; } catch (e) { return null; }
  }
  function onRemoteText(ev) {
    if (!ev || !ev.text) return;
    $('#pick').hidden = true;
    var q = String(ev.text);
    if (ev.action === 'add') {
      toast('📱 جاي أدور على «' + q + '» حتى أضيفه لقائمتك…', 2500);
      runSearch({ q: q, type: '' }).then(function (l) {
        if (!l.length) { toast('ما لكيت «' + q + '» بسينمانا', 4000); return; }
        if (!inMyList(l[0].nb)) toggleMyList(l[0]);
        toast('✓ «' + l[0].title + '» صار بقائمتك', 4000);
      });
      return;
    }
    if (remoteCb && view.contains($('#qbox'))) { remoteCb(q); return; }
    var st = store('searchState') || {}; st.q = q; store('searchState', st);
    openTab('search');
  }
  /* ---- 📱 ريموت الآيفون: الموبايل يصوّر QR ويصير ريموت (صفحة من خدمة التلفزيون على شبكة البيت) ---- */
  // الموبايل يبعث أوامر (POST /cmd) توصل هنا بالاشتراك، والتطبيق يبعث حالته (remoteState) بس إذا اكو موبايل فاتح الصفحة
  var RM = { phones: 0, last: '', iv: 0, at: 0 };
  function rmTok() {
    var t = store('rmTok');
    if (!t) { t = Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 8); store('rmTok', t); }
    return t;
  }
  function rmStart(cb) {
    return luna('luna://com.home.cinemanatv.service/remoteStart', { token: rmTok() }, function (r) {
      if (r && r.returnValue !== false && r.ip && !remoteBr) remoteBr = lunaSub('luna://com.home.cinemanatv.service/remoteEvents', { subscribe: true }, onRemoteEvt);
      if (cb) cb(r);
    });
  }
  function rmUrl(r) { return 'http://' + r.ip + ':' + r.port + '/?t=' + r.token; }
  function onRemoteEvt(ev) {
    if (!ev) return;
    if (ev.phones != null) {
      var was = RM.phones; RM.phones = +ev.phones || 0;
      clearInterval(RM.iv); RM.iv = 0;
      if (RM.phones) { RM.last = ''; rmPush(); RM.iv = setInterval(rmPush, 1000); }
      if (RM.phones && !was) { toast('📱 الموبايل اتصل كريموت', 2500); var ok = $('#rmLive'); if (ok) ok.textContent = '✓ الموبايل متصل. تگدر تسكّر هالنافذة'; }
    }
    if (ev.cmd) { try { rmCmd(ev.cmd); } catch (e) { /* */ } }
    else if (ev.text) onRemoteText(ev);
  }
  function rmSend(obj, keep) {
    luna('luna://com.home.cinemanatv.service/remoteState', { s: JSON.stringify(obj), keep: !!keep }, null);
  }
  function rmState() {
    var s = { k: 'st', kids: isKids() ? 1 : 0, v: VERSION }, v = P.v;
    if (!P.el.hidden && P.item) {
      var sh = P.show, it = P.item;
      s.p = 1;
      s.title = sh ? sh.title : it.title;
      s.sub2 = sh ? (it.title && it.title !== sh.title ? it.title : '') : (it.year || '');
      s.img = host((sh || it).thumb || (sh || it).img || '');
      s.t = Math.floor(v.currentTime || 0); s.d = Math.floor(v.duration || 0); s.pa = v.paused ? 1 : 0;
      s.cuts = (P.cuts || []).length; s.cut = cutOn() ? 1 : 0;
      s.subs = (P.subs || []).map(function (x) { return String(x.label || ''); }); s.sub = (P.subs || []).indexOf(P.sub);
      s.nx = $('#btnNext').hidden ? 0 : 1; s.pv = $('#btnPrev').hidden ? 0 : 1; s.sk = $('#skipIntro').hidden && $('#btnSkip').hidden ? 0 : 1;
    } else {
      s.p = 0;
      var a = document.activeElement;
      s.inp = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') ? 1 : 0;
      var nav = $('.nav.on span'); s.page = nav ? nav.textContent : '';
    }
    return s;
  }
  function rmPush(force) {
    if (!RM.phones) return;
    var s = JSON.stringify(rmState());
    if (s === RM.last && !force) return;
    RM.last = s;
    luna('luna://com.home.cinemanatv.service/remoteState', { s: s, keep: true }, null);
  }
  function rmSoon() { setTimeout(function () { rmPush(); }, 200); }
  function rmKey(k) { onKey({ keyCode: k, repeat: false, preventDefault: function () {}, stopPropagation: function () {} }); }
  function rmList(tag, l) {
    rmSend({ k: 'res', tag: tag, items: kidsFilter(l).slice(0, 40).map(function (it) {
      return { nb: it.nb, t: it.title, y: it.year || '', i: host(it.thumb || it.img || ''), se: it.series ? 1 : 0 };
    }) });
  }
  function rmCmd(c) {
    var inP = !P.el.hidden, K = { up: KEY.UP, down: KEY.DOWN, left: KEY.LEFT, right: KEY.RIGHT, ok: KEY.ENTER, back: KEY.BACK };
    armSaver();
    if (c.c === 'key' && K[c.k]) rmKey(K[c.k]);
    else if (c.c === 'pp') { if (inP) togglePlay(); else rmKey(KEY.ENTER); }
    else if (c.c === 'seek' && inP && P.v.duration) { var t = Math.max(0, Math.min(P.v.duration - 1, +c.t || 0)); P.seekTo = t; P.seekAt = Date.now(); P.v.currentTime = t; showOSD(); showTip(t, true); }
    else if (c.c === 'skip' && inP) seek(+c.d || 0);
    else if (c.c === 'cut' && inP) cutToggle();
    else if (c.c === 'intro' && inP) skipIntro();
    else if (c.c === 'next' && inP && !$('#btnNext').hidden) playNext();
    else if (c.c === 'prev' && inP && !$('#btnPrev').hidden) playPrev();
    else if (c.c === 'sub' && inP) {
      var i = +c.i, s = i >= 0 ? P.subs[i] || null : null;
      setSub(s); P.userSub = true;
      if (P.item) osuOn(P.item.nb, s && s.url);
      if (P.item && (speaksArabic(P.item) || (P.show && speaksArabic(P.show)))) store('subOn:' + (P.item.root || P.item.nb), !!s || null);
      else store('subOff', !s);
      toast(s ? '💬 الترجمة: ' + s.label : 'بدون ترجمة', 1800);
    }
    else if (c.c === 'stop' && inP) closePlayer();
    else if (c.c === 'home') { if (inP) closePlayer(); $('#pick').hidden = true; openTab('home'); }
    else if (c.c === 'text') {
      var a = document.activeElement, val = String(c.v || '').slice(0, 200);
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) {
        a.value = val;
        var ev; try { ev = new Event('input', { bubbles: true }); } catch (e) { ev = document.createEvent('Event'); ev.initEvent('input', true, true); }
        a.dispatchEvent(ev);
      } else if (c.go && val) onRemoteText({ text: val, action: 'search' });
    }
    else if (c.c === 'search' && c.q) { if (inP) closePlayer(); onRemoteText({ text: String(c.q).slice(0, 200), action: 'search' }); }
    else if (c.c === 'find' && c.q) runSearch({ q: String(c.q).slice(0, 200), type: '' }).then(function (l) { rmList('find', l); }, function () { rmList('find', []); });
    else if (c.c === 'cw') rmList('cw', cwList().slice(0, 40).map(cwItem));
    else if (c.c === 'mylist') rmList('mylist', myList().slice(0, 40));
    else if (c.c === 'open' && c.nb) {
      if (inP) closePlayer();
      $('#pick').hidden = true;
      openDetails(String(c.nb), !!c.se);
      if (c.play) {
        var n = 0, tk = setInterval(function () {
          var b = $('#play', view);
          if (b) { clearInterval(tk); b.click(); } else if (++n > 40) clearInterval(tk);
        }, 250);
      }
    }
    rmSoon();
  }
  // نافذة الـ QR بالتلفزيون (من الإعدادات أو زر 📱 بالبحث)
  function phoneTyping(cb) {
    remoteCb = cb || null;
    var box = $('#pick'), back0 = document.activeElement, H = '<h3>📱 ريموت الموبايل</h3>';
    var shut = function (msg) { box.innerHTML = '<div class="pick-in phone">' + H + '<p class="hint">' + msg + '</p><button class="f btn alt" id="phX">رجوع</button></div>'; $('#phX').onclick = box._close; focus($('#phX')); };
    box.innerHTML = '<div class="pick-in phone">' + H + '<div class="msg">⏳ جاي أجهّز…</div></div>';
    box.hidden = false;
    box._close = function () { box.hidden = true; if (back0) focus(back0); };
    var ok = rmStart(function (r) {
      if (!r || r.returnValue === false || !r.ip) { shut('ما زبطت 😕 ' + esc((r && r.errorText) || 'التلفزيون ما سمح يفتح صفحة على شبكة البيت')); return; }
      store('rmOn', true);
      var url = rmUrl(r);
      box.innerHTML = '<div class="pick-in phone">' + H + '<div class="qr">' + qrSvg(url) + '</div>' +
        '<p class="hint">صوّر الرمز بكاميرا الآيفون (لازم يكون على نفس الواي فاي). تطلع صفحة ريموت: أسهم، تشغيل وإيقاف، تقديم، كيبورد للبحث، المقص والترجمة، وتختار فلم يشتغل هنا.</p>' +
        '<div class="qurl" dir="ltr">' + esc(url) + '</div>' +
        '<p class="hint" id="rmLive">' + (RM.phones ? '✓ الموبايل متصل' : 'نصيحة: من Safari اضغط «مشاركة ← إضافة للشاشة الرئيسية» حتى يبقى عندك كأيقونة.') + '</p>' +
        '<div class="chips"><button class="f btn alt" id="phX">إغلاق</button><button class="f btn alt" id="phN">🔄 رمز جديد (يفصل الموبايلات القديمة)</button></div></div>';
      $('#phX').onclick = box._close;
      $('#phN').onclick = function () { store('rmTok', null); phoneTyping(cb); };
      focus($('#phX'));
    });
    if (!ok) shut('هذا الخيار يشتغل بس على التلفزيون');
  }
  // إذا الموبايل انربط قبل: السيرفر الصغير يشتغل وحده ويا التطبيق، حتى الآيفون يتصل بلا QR
  if (TVX && window.PalmServiceBridge) setTimeout(function () {
    if (!store('rmOn')) return;
    rmStart();
    setInterval(function () { if (store('rmOn')) rmStart(); }, 4 * 60000);
  }, 6000);

  /* ================= 🖼️ شاشة التوقف السينمائية ================= */
  var saverT = 0, saverOn = false, saverI = 0, saverTick = 0, saverItems = [];
  function saverMins() { var v = store('saverMins'); return v === 0 ? 0 : (v || 4); }
  function armSaver() {
    clearTimeout(saverT);
    if (saverOn || !saverMins()) return;
    saverT = setTimeout(startSaver, saverMins() * 60000);
  }
  function startSaver() {
    if (!$('#player').hidden || !$('#trailer').hidden) { armSaver(); return; }
    var c = store('c:banner'), items = (c && c.v) || [];
    items = kidsFilter(items.concat(cwList().map(cwItem))).filter(function (x) { return x.img; });
    if (!items.length) { armSaver(); return; }
    saverItems = items.sort(function () { return Math.random() - 0.5; });
    saverOn = true; saverI = -1;
    $('#saver').hidden = false;
    nextSlide();
  }
  function nextSlide() {
    if (!saverOn) return;
    saverI = (saverI + 1) % saverItems.length;
    var x = saverItems[saverI], s = $('#saver');
    var d = new Date(), hh = d.getHours(), mm = d.getMinutes();
    var slide = document.createElement('div');
    slide.className = 'sv-slide';
    slide.innerHTML = '<div class="sv-bg" style="background-image:url(&quot;' + esc(host(x.img)) + '&quot;)"></div><div class="sv-shade"></div>' +
      '<div class="sv-info"><div class="sv-t">' + esc(x.title) + '</div><div class="sv-m">' + (x.stars ? '<span class="imdb"><b>IMDb</b>' + esc(x.stars) + '</span> ' : '') +
      esc(x.year || '') + (x.cats && x.cats.length ? ' · ' + esc(x.cats.slice(0, 2).join('، ')) : '') + '</div><div class="sv-h">اضغط OK حتى تفتحه</div></div>' +
      '<div class="sv-clock">' + (hh % 12 || 12) + ':' + (mm < 10 ? '0' : '') + mm + '</div>';
    s.appendChild(slide);
    setTimeout(function () { slide.classList.add('on'); }, 50);
    var old = $$('.sv-slide', s); if (old.length > 2) old[0].remove();
    clearTimeout(saverTick); saverTick = setTimeout(nextSlide, 9000);
  }
  function stopSaver(open) {
    if (!saverOn) return false;
    saverOn = false; clearTimeout(saverTick);
    var x = saverItems[saverI], s = $('#saver');
    s.hidden = true; s.innerHTML = '';
    if (open && x) openDetails(x.nb, x.series);
    armSaver();
    return true;
  }

  /* ================= 🌐 ترجمة خارجية (OpenSubtitles) ================= */
  var OS = 'https://api.opensubtitles.com/api/v1/';
  function osKey() { return store('osKey') || (window.CINEMANA_OS_KEY || ''); }
  // طلب عن طريق خدمة التطبيق بالتلفزيون (بدون قيود CORS)
  function svcReq(method, url, body, headers, binary) {
    return new Promise(function (ok, bad) {
      var done = false;
      var called = luna('luna://com.home.cinemanatv.service/fetch', { url: url, method: method, body: body || '', headers: headers || {}, binary: !!binary }, function (r) {
        if (done) return; done = true;
        if (!r || r.returnValue === false) { bad(new Error('الخدمة: ' + ((r && r.errorText) || 'ما ردت'))); return; }
        if (r.status < 200 || r.status >= 300) { var e = new Error('HTTP ' + r.status); e.status = r.status; e.body = binary ? '' : r.body; bad(e); return; }
        if (!binary) { ok(r.body); return; }
        var bin = atob(r.body || ''), u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        ok(u8.buffer);
      });
      if (!called) { var hh = (String(url).match(/^https?:\/\/([^\/]+)/) || [])[1] || ''; bad(new Error('موقع الترجمة (' + hh + ') منع الطلب من هذا الجهاز')); }   // بالمتصفح/الأندرويد ماكو خدمة التلفزيون
      setTimeout(function () { if (!done) { done = true; bad(new Error('الخدمة ما ردت')); } }, 30000);
    });
  }
  // نجرب طلب عادي، وإذا انمنع (تعذر الاتصال) نحوّله للخدمة
  var osUseSvc = false;
  // الآيفون/الآيباد: OpenSubtitles يرفض طلبات المتصفح، فنمرّرها على وسيط المستخدم (Cloudflare Worker) إذا محفوظ
  function osProxy() { return String(store('osProxy') || '').replace(/\/+$/, ''); }
  function viaProxy(url) {
    var px = osProxy(); if (!px || window.PalmServiceBridge) return url;
    if (url.indexOf(OS) === 0) return px + '/api/v1/' + url.slice(OS.length);
    return px + '/dl?u=' + encodeURIComponent(url);
  }
  function osReq(method, url, body, headers, type) {
    url = viaProxy(url);
    if (osUseSvc) return svcReq(method, url, body, headers, type === 'arraybuffer');
    return req(method, url, body, headers, type).catch(function (e) {
      if (e.status) throw e;
      if (!window.PalmServiceBridge) { var hh = (String(url).match(/^https?:\/\/([^\/]+)/) || [])[1] || ''; throw new Error('موقع الترجمة (' + hh + ') منع الطلب من هذا الجهاز'); }   // مو تلفزيون: ماكو خدمة نحوّل عليها
      osUseSvc = true;
      return svcReq(method, url, body, headers, type === 'arraybuffer');
    });
  }
  function osHeaders() { return { 'Api-Key': osKey(), 'X-User-Agent': 'CinemanaTV v2.0', Accept: 'application/json' }; }
  function imdbNum(u) { var m = String(u || '').match(/tt(\d+)/); return m ? String(+m[1]) : ''; }
  function osSearch(item, show, meta) {
    // ai_translated و machine_translated افتراضياً «exclude» بـ OpenSubtitles، فنطلبهم حتى تطلع الترجمات العربية الآلية
    var p = { ai_translated: 'include', languages: 'ar,en', machine_translated: 'include', order_by: 'download_count' };
    if (show) {
      var sid = imdbNum(meta.showImdb); if (!sid) return Promise.reject(new Error('ماكو رقم IMDb لهذا المسلسل'));
      p.parent_imdb_id = sid; p.season_number = +item.season || 1; p.episode_number = +item.ep || 1;
    } else {
      var id = imdbNum(meta.imdb); if (id) p.imdb_id = id; else p.query = item.en || item.title;
    }
    return osReq('GET', OS + 'subtitles?' + form(p), null, osHeaders()).then(function (t) {
      var j = parseJSON(t) || {};
      return (j.data || []).map(function (s) {
        var a = s.attributes || {}, f = (a.files || [])[0] || {};
        return { id: f.file_id, lang: a.language, name: a.release || f.file_name || '', dl: a.download_count || 0, fps: a.fps, auto: !!(a.ai_translated || a.machine_translated), ai: !!a.ai_translated };
      }).filter(function (x) { return x.id; }).sort(function (a, b) {
        // عربي بشري ← عربي بالذكاء الاصطناعي ← عربي آلي ← إنكليزي
        var r = function (x) { return x.lang === 'ar' ? (x.auto ? (x.ai ? 1 : 2) : 0) : 3; };
        return r(a) - r(b) || b.dl - a.dl;
      }).slice(0, 12);
    });
  }
  function osDownload(fileId) {
    return osReq('POST', OS + 'download', JSON.stringify({ file_id: fileId }), Object.assign({ 'Content-Type': 'application/json' }, osHeaders())).then(function (t) {
      var j = parseJSON(t) || {};
      if (!j.link) throw new Error(j.message || 'ما وصل رابط الترجمة');
      return osReq('GET', j.link, null, {}, 'arraybuffer').then(function (buf) { return { buf: buf, left: j.remaining }; });
    });
  }
  /* ---- 💾 الترجمة اللي نزّلتها بيدك تنحفظ لهالفيديو (آخر 30)، فترجع لحالها من تطلع وترجع بدون تنزيل جديد ---- */
  // تنحفظ على التخزين (localStorage) مو بالرام، وما تنقرا إلا من تفتح نفس الفيديو؛ الحد 30 ترجمة أو ~2 مليون حرف (صندوق التخزين ~5 مليون ومشترك ويا باقي الكاش) والأقدم ينمسح
  function osuGet(nb) { return subGet('osu:' + nb); }
  function osuPut(nb, o) { try { localStorage.setItem('osu:' + nb, JSON.stringify(o)); return true; } catch (e) { return false; } }
  // مكان واحد لكل الترجمات المحفوظة: اللي تنزّلها (osu:) والعربية الآلية (osc:)، بقائمة وحدة osuIdx وحد واحد
  function subSave(key, obj) {
    var text = obj.t || '', idx = (store('osuIdx') || []).filter(function (k) { return k !== key; }), tot = text.length;
    idx = idx.filter(function (k) {   // نخلي الأحدث لحد ما نوصل الحد، والباقي ينمسح
      var n = 0; try { n = (localStorage.getItem(k) || '').length; } catch (e) { /* */ }
      if (n && tot + n <= 2e6) { tot += n; return true; }
      try { localStorage.removeItem(k); } catch (e) { /* */ } return false;
    }).slice(0, 29);
    idx.unshift(key);
    (store('osuIdx') || []).forEach(function (k) { if (idx.indexOf(k) < 0) try { localStorage.removeItem(k); } catch (e) { /* */ } });
    store('osuIdx', idx);
    var put = function () { try { localStorage.setItem(key, JSON.stringify(obj)); return true; } catch (e) { return false; } };
    if (!put()) { freeSpace(key); put(); }
  }
  function subGet(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } }
  (function () {   // نقل قائمة الترجمات الآلية القديمة (oscIdx) للقائمة الوحدة، مرة وحدة
    var old = store('oscIdx'); if (!old) return;
    var idx = store('osuIdx') || [];
    old.forEach(function (k) { if (idx.indexOf(k) < 0) idx.push(k); });
    store('osuIdx', idx.slice(0, 30)); idx.slice(30).forEach(function (k) { try { localStorage.removeItem(k); } catch (e) { /* */ } });
    try { localStorage.removeItem('oscIdx'); } catch (e) { /* */ } storeFlush();
  })();
  function osuSave(nb, sub, text) { subSave('osu:' + nb, { t: text, l: sub.label, u: sub.url, on: 1 }); }
  function osuLoad(nb) {   // ترجع الترجمة المحفوظة (أو null)، و on = آخر مرة چانت هي المختارة
    var o = osuGet(nb); if (!o || !o.t) return null;
    return { sub: { url: o.u, label: o.l + ' 💾', ext: 'srt', cues: parseCues(o.t) }, on: !!o.on };
  }
  function osuOn(nb, url) { var o = osuGet(nb); if (!o) return; var on = url === o.u ? 1 : 0; if (o.on !== on) { o.on = on; osuPut(nb, o); } }
  /* ---- 🌍 ترجمة عربية تلقائية: إذا العمل أجنبي وماكو ترجمة عربية بسينمانا، نجيبها من OpenSubtitles (حتى الآلية) ---- */
  function autoArabicSubs(item, show, tok) {
    if (!osKey() || store('autoArSubs') === false || store('subOff')) return;
    var key = 'osc:' + item.nb, saved = subGet(key);
    var apply = function (text, label, id) {
      if (P.tok !== tok) return;
      var sub = { url: 'opensubtitles:' + id, label: label, ext: 'srt', cues: parseCues(text) };
      P.subs.push(sub);
      if (P.userSub || (P.sub && /عربي/.test(P.sub.label))) return;   // اختار ترجمة (أو بدون) بنفسه
      P.sub = sub; P.cues = sub.cues;
      toast('🌍 ما جانت بيه ترجمة عربية، فجبت ترجمة «' + label + '» من الإنترنت', 5000);
    };
    if (saved && saved.t) { apply(saved.t, saved.l, saved.id); return; }
    setTimeout(function () {
      if (P.tok !== tok) return;
      osSearch(item, show, P.meta || {}).then(function (list) {
        var ar = list.filter(function (s) { return s.lang === 'ar'; })[0];
        if (!ar || P.tok !== tok) return;
        return osDownload(ar.id).then(function (r) {
          var text = decodeText(r.buf), label = 'عربي' + (ar.auto ? ' (آلي)' : ' (إنترنت)');
          subSave(key, { t: text, l: label, id: ar.id });   // تنحفظ ويا باقي الترجمات حتى ما ينحسب تنزيل جديد كل مرة
          apply(text, label, ar.id);
        });
      }).catch(function () {});
    }, 2500);
  }
  function openOnlineSubs() {
    if (!osKey()) { toast('لازم تحط مفتاح OpenSubtitles من الإعدادات أول مرة', 6000); return; }
    $('#menu').hidden = true;
    toast('🌐 جاي أدوّر على ترجمة…', 2500);
    osSearch(P.item, P.show, P.meta || {}).then(function (list) {
      if (!list.length) { toast('ما لكيت ترجمة لهذا العنوان بالموقع', 5000); return; }
      openMenu('🌐 ترجمات من الإنترنت', list.map(function (s) {
        return { label: (s.lang === 'ar' ? '🇮🇶 عربي' + (s.auto ? ' (آلي)' : '') : '🇬🇧 English') + ' — <bdi dir="ltr">' + esc(String(s.name).slice(0, 48)) + '</bdi> <small>(' + s.dl + ')</small>', s: s };
      }), function (o) {
        toast('جاي أنزّل الترجمة…', 2000);
        osDownload(o.s.id).then(function (r) {
          var sub = { url: 'opensubtitles:' + o.s.id, label: (o.s.lang === 'ar' ? 'عربي' : 'English') + (o.s.auto ? ' (آلي)' : ' (إنترنت)'), ext: 'srt' };
          var text = decodeText(r.buf);
          sub.cues = parseCues(text);
          P.subs = P.subs.filter(function (x) { return x.url !== sub.url; });
          P.subs.push(sub); P.sub = sub; P.cues = sub.cues; P.userSub = true;
          if (P.item) osuSave(P.item.nb, sub, text);
          toast('✅ اشتغلت الترجمة' + (r.left != null ? ' — باقي لك ' + r.left + ' تنزيل اليوم' : '') + '. إذا ما مضبوطة استخدم الزر الأصفر والأزرق', 6000);
        }).catch(function (e) { plog('ترجمة: تنزيل فشل', { to: String(e.status || e.message).slice(0, 70) }); toast('❌ ما زبط التنزيل: ' + (e.status === 406 || e.status === 429 ? 'خلص حد التنزيل اليومي' : e.message), 6000); });
      });
    }).catch(function (e) { plog('ترجمة: بحث فشل', { to: String(e.status || e.message).slice(0, 70) }); toast('❌ ' + (e.status === 401 || e.status === 403 ? 'مفتاح OpenSubtitles غلط' : e.message), 6000); });
  }
  function renderOsKey() {
    var k = store('osKey') || '', caps = false;
    view.innerHTML = '<div class="page"><div class="page-title">🌐 مفتاح OpenSubtitles</div>' +
      '<p class="hint" style="font-size:24px;color:#9fb0c2;line-height:1.6">سوّ حساب مجاني بموقع opensubtitles.com ← من صفحتك اختار API consumers ← أنشئ مفتاح، واكتبه هنا.</p>' +
      '<div class="qbox" id="ok" style="direction:ltr;font-family:monospace;font-size:30px;margin:14px 0"></div><div class="kb" id="okb"></div><div id="okMsg" class="hint" style="font-size:26px;text-align:center"></div></div>';
    var rows = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
    function draw() { $('#ok').textContent = k || ' '; }
    function kb(fa) {
      $('#okb').innerHTML = rows.map(function (r) {
        return '<div class="kb-row" dir="ltr">' + r.split('').map(function (c) { c = caps ? c.toUpperCase() : c; return '<button class="f key" data-c="' + c + '">' + c + '</button>'; }).join('') + '</div>';
      }).join('') + '<div class="kb-row" dir="ltr"><button class="f key" data-a="caps">' + (caps ? 'abc' : 'ABC') + '</button><button class="f key del-k" data-a="del">' + DELICON + '</button>' +
        '<button class="f key clr-k" data-a="clear">مسح الكل</button><button class="f key go-k" data-a="save">حفظ وتجربة</button></div>';
      $$('#okb .key').forEach(function (b) {
        b.onclick = function () {
          var c = b.getAttribute('data-c'), a = b.getAttribute('data-a');
          if (c) k += c; else if (a === 'del') k = k.slice(0, -1); else if (a === 'clear') k = '';
          else if (a === 'caps') { caps = !caps; kb('caps'); return; }
          else if (a === 'save') {
            store('osKey', k.trim()); $('#okMsg').textContent = 'جاري التجربة…';
            osReq('GET', OS + 'infos/formats', null, osHeaders()).then(function () { toast('✅ المفتاح يشتغل', 3000); back(); })
              .catch(function (e) { $('#okMsg').textContent = e.status === 401 || e.status === 403 ? '❌ المفتاح غلط' : '❌ ' + e.message; });
            return;
          }
          draw();
        };
      });
      if (fa) focus($('#okb .key[data-a="' + fa + '"]'));
    }
    view._typing = function (e) { if (e.key && e.key.length === 1 && /[\w-]/.test(e.key)) { k += e.key; draw(); return true; } return false; };
    draw(); kb(); focus($('#okb .key'));
  }

  /* ---------- dev mode session (تجديد وضع المطوّر) ---------- */
  // نفس اللي يسويه أمر LG الرسمي: ares-launch com.palmdts.devmode -p extend=true
  function luna(uri, params, cb) {
    try {
      var b = new window.PalmServiceBridge();
      b.onservicecallback = function (m) { try { cb && cb(JSON.parse(m)); } catch (e) { cb && cb({}); } };
      b.call(uri, JSON.stringify(params || {}));
      return true;
    } catch (e) { return false; }
  }
  function devRenew() {
    var ok = luna('luna://com.webos.applicationManager/launch', { id: 'com.palmdts.devmode', params: { extend: true } }, function (r) {
      if (r && r.returnValue === false) toast('ما كدرت أفتح تطبيق Developer Mode: ' + (r.errorText || ''), 5000);
    });
    if (!ok) { toast('هذا الخيار يشتغل بس على التلفزيون', 3000); return; }
    store('devRenewAt', Date.now());
    toast('✅ تم التجديد. ارجع للتطبيق بزر الرجوع', 4000);
  }
  function devAge() { var t = store('devRenewAt'); return t ? Math.floor((Date.now() - t) / 86400e3) : null; }
  function devAuto() {
    var d = devAge();
    if (d === null) { store('devRenewAt', Date.now()); return; }   // أول تشغيل
    if (d >= 30) toast('⚠️ صار ' + d + ' يوم من آخر تجديد لوضع المطوّر. روح للإعدادات واضغط «جدّد الآن» حتى ما ينمسح التطبيق', 9000);
  }

  /* ---------- settings + diagnostics ---------- */
  function renderSettings() {
    var m = mode(), q = store('quality') || 720;
    var B = function (t) { return '<bdi dir="ltr">' + t + '</bdi>'; };
    var opt = function (grp, val, label, on) {
      return '<button class="f chip' + (on ? ' on' : '') + '" data-g="' + grp + '" data-v="' + val + '">' + label + '</button>';
    };
    view.innerHTML = '<div class="page settings"><div class="page-title">الإعدادات</div>' +
      '<h2>سيرفر سينمانا</h2><p class="hint">إذا المحتوى ما يطلع أو جودة معينة بيها خلل، بدّل بين ' + B('.com') + ' و ' + B('.cc') +
      '. بالوضع التلقائي التطبيق يبدّل بروحه. السيرفر الحالي: <b dir="ltr">.' + tld() + '</b></p>' +
      '<div class="chips">' + opt('d', 'auto', 'تلقائي (مستحسن)', m === 'auto') + opt('d', 'com', 'دائماً ' + B('.com'), m === 'com') +
      opt('d', 'cc', 'دائماً ' + B('.cc'), m === 'cc') + '</div>' +
      '<h2>الجودة المفضلة</h2><div class="chips">' + [2160, 1080, 720, 480, 360].map(function (x) { return opt('q', x, x === 2160 ? '4K' : x + 'p', +q === x); }).join('') + '</div>' +
      '<h2>الترجمة</h2><div class="chips">' + opt('s', 'on', 'تشغيل تلقائي', !store('subOff')) + opt('s', 'off', 'بدون ترجمة', !!store('subOff')) + '</div>' +
      '<h2>حجم خط الترجمة</h2><div class="chips">' + SUB_SIZES.map(function (z) { return opt('ss', z[0], z[1], (store('subSize') || '48') === z[0]); }).join('') +
      opt('sb', 'tog', store('subBg') ? 'خلفية سوداء: مفعّلة' : 'خلفية سوداء: بدون', !!store('subBg')) + '</div>' +
      '<p class="hint" id="subPrev" style="font-size:' + (store('subSize') || 48) + 'px;color:#fff">مثال على حجم الترجمة</p>' +
      '<h2>حجم الصورة</h2><div class="chips">' + FITS.map(function (f) { return opt('fit', f[0], f[1], (store('fit') || 'contain') === f[0]); }).join('') + '</div>' +
      '<h2>زر الرجوع أثناء المشاهدة</h2><div class="chips">' + opt('bk', 'direct', 'يطلع من ضغطة وحدة', backMode() === 'direct') +
      opt('bk', 'osd', 'أول ضغطة تخفي الشريط والثانية تطلع', backMode() === 'osd') +
      opt('bk', 'confirm', 'يطلب ضغطتين دائماً', backMode() === 'confirm') + '</div>' +
      '<h2>مدة ظهور شريط التحكم</h2><div class="chips">' + [3, 5, 8, 15].map(function (x) { return opt('os', x, x + ' ثواني', osdSecs() === x); }).join('') + '</div>' +
      '<h2>مؤشر الريموت يظهر شريط التحكم</h2><div class="chips">' + opt('po', 'always', 'أي حركة', (store('ptrOsd') || 'bottom') === 'always') +
      opt('po', 'bottom', 'بس إذا نزلته لأسفل الشاشة', (store('ptrOsd') || 'bottom') === 'bottom') + opt('po', 'never', 'أبداً', store('ptrOsd') === 'never') + '</div>' +
      (TVX && !TIZEN ? '<h2>📱 ريموت الآيفون</h2><p class="hint">صوّر QR بالآيفون ويصير ريموت للتطبيق: أسهم، تشغيل، تقديم، كيبورد عربي، المقص والترجمة، وتختار فلم من الموبايل يشتغل هنا. ' + (store('rmOn') ? 'الريموت مفعّل ويشتغل وحده ويا التطبيق.' : '') + '</p><div class="chips">' + opt('rmt', 'qr', '📱 اعرض الـ QR', false) + (store('rmOn') ? opt('rmt', 'off', 'إطفاء الريموت', false) : '') + '</div>' : '') +
      '<h2>سجل المشاهدة</h2><div class="chips">' + opt('c', 'clear', 'مسح سجل المشاهدة', false) + '</div>' +
      (TIZEN ? '' : '<h2>وضع المطوّر (حتى ما ينمسح التطبيق)</h2><p class="hint">وضع المطوّر يبقى حوالي 41 يوم. اضغط «جدّد الآن» مرة بالشهر ويرجع العداد لـ 999 ساعة. ' +
      (devAge() !== null ? 'آخر تجديد: قبل ' + devAge() + ' يوم.' : '') + '</p><div class="chips">' + opt('dv', 'renew', '🔄 جدّد الآن', false) + '</div>') +
      '<h2>☁️ حساب سينمانا (مزامنة ويا الموبايل)</h2><p class="hint">' + (loggedIn() ? 'مسجّل باسم: <b>' + esc(acct().name || acct().user || '') + '</b>. «تابع المشاهدة» و«المشاهدة لاحقاً» و«المفضلة» تطلع بالرئيسية.' :
        'سجّل بحسابك حتى يطلع نفس «تابع المشاهدة» و«المفضلة» اللي بموبايلك.') + '</p><div class="chips">' +
      (loggedIn() ? opt('ac', 'out', 'تسجيل خروج', false) : opt('ac', 'in', 'تسجيل الدخول', false)) + '</div>' +
      '<h2>🌐 ترجمة من الإنترنت (OpenSubtitles)</h2><p class="hint">' + (osKey() ? 'المفتاح محفوظ ✓. من قائمة الترجمة بالمشغّل اختار «دوّر ترجمة من الإنترنت».' : 'تحتاج مفتاح مجاني من opensubtitles.com مرة وحدة.') + '</p><div class="chips">' +
      opt('osk', 'key', osKey() ? 'تغيير المفتاح' : 'إدخال المفتاح', false) + '</div>' +
      '<h2>🌍 ترجمة عربية تلقائية للأفلام الأجنبية</h2><p class="hint">إذا الفلم ما بيه ترجمة عربية، التطبيق يجيبها من OpenSubtitles وحده، حتى لو مترجمة آلياً. الأعمال العربية والمدبلجة تبقى بدون ترجمة.</p><div class="chips">' +
      opt('aas', 'on', 'شغّالة', store('autoArSubs') !== false) + opt('aas', 'off', 'مطفية', store('autoArSubs') === false) + '</div>' +
      '<h2>📶 الجودة حسب النت</h2><p class="hint">إذا الفيديو قطّع 3 مرات بدقيقتين، التطبيق ينزّل الجودة وحده ويتذكرها ساعة.</p><div class="chips">' +
      opt('na', 'on', 'تلقائي', netAuto()) + opt('na', 'off', 'دائماً الجودة المفضلة', !netAuto()) + '</div>' +
      '<h2>🎬 معلومات TMDB</h2><p class="hint">تقييم TMDB، سلاسل الأفلام، الممثلين، الجواهر المخفية، وتصحيح التصنيف. البيانات والصور من themoviedb.org.</p><div class="chips">' +
      opt('tm', 'on', 'شغّالة', !store('tmdbOff')) + opt('tm', 'off', 'مطفية', !!store('tmdbOff')) + '</div>' +
      '<h2>🎞️ المعاينة المتحركة على الكروت</h2><div class="chips">' + opt('spv', 'on', 'شغّالة', spriteOn()) + opt('spv', 'off', 'مطفية', !spriteOn()) + '</div>' +
      '<h2>🌙 قسم رمضان</h2><div class="chips">' + opt('rm', 'auto', 'تلقائي (بموسمه)', (store('ramadanMode') || 'auto') === 'auto') +
      opt('rm', 'on', 'دائماً ظاهر', store('ramadanMode') === 'on') + opt('rm', 'off', 'مخفي', store('ramadanMode') === 'off') + '</div>' +
      '<h2>🎄 أشرطة المواسم بالرئيسية</h2><p class="hint">الكرسمس، رأس السنة، الشتاء، عيد الحب، عيد الأم، الصيف، المدارس، الهالوين، عيد الفطر، عيد الأضحى، المولد النبوي: كل شريط يطلع قرب مناسبته ويختفي بعدها.' + (seasonsNow().length ? ' هسه ظاهر: ' + esc(seasonsNow().map(function (S) { return S.t; }).join('، ')) + '.' : '') + '</p><div class="chips">' +
      opt('ssn', 'auto', 'تلقائي (بموسمها)', store('seasonMode') !== 'off') + opt('ssn', 'off', 'مخفية', store('seasonMode') === 'off') + '</div>' +
      '<h2>🎨 شكل المواسم والمناسبات</h2><p class="hint">الألوان ورسمة صغيرة وكتابة المناسبة بالواجهة تتبدل وحدها: رمضان، العيدين، محرم، المولد، العيد الوطني، عيد الأم، الشتاء، الربيع، الصيف، الخريف.' + (lookNow() ? ' هسه: ' + esc(lookNow().t) + '.' : '') + '</p><div class="chips">' +
      opt('lk', 'auto', 'تلقائي', (store('seasonLook') || 'auto') !== 'off') + opt('lk', 'off', 'الشكل العادي دائماً', store('seasonLook') === 'off') + '</div>' +
      '<h2>🖼️ شاشة التوقف السينمائية</h2><div class="chips">' + [[0, 'مطفية'], [3, 'بعد 3 دقايق'], [5, 'بعد 5 دقايق'], [10, 'بعد 10 دقايق']].map(function (o) { return opt('sv', o[0], o[1], saverMins() === o[0]); }).join('') + '</div>' +
      '<h2>▶ المعاينة التلقائية (مثل نتفلكس)</h2><p class="hint">تقف على فلم بالواجهة أو تفتح صفحته، وبعد ثانيتين يشتغل مقطع منه بالخلفية.</p><div class="chips">' +
      opt('pv', 'on', 'شغّالة', previewOn()) + opt('pv', 'off', 'مطفية', !previewOn()) +
      opt('pvs', 'tog', store('previewSound') ? 'الصوت: مسموع' : 'الصوت: مكتوم', !!store('previewSound')) + '</div>' +
      '<h2>شاشة البداية</h2><div class="chips">' + opt('sp', 'on', 'تظهر', !store('noSplash')) + opt('sp', 'off', 'لا تظهر', !!store('noSplash')) + '</div>' +
      '<h2>تشخيص</h2><div class="chips">' + opt('x', 'diag', 'فحص الاتصال بسينمانا', false) + opt('x', 'pdiag', 'فحص تشغيل الفيديو', false) + opt('x', 'plog', 'سجل التشغيل', false) + opt('x', 'hud', '⏱️ عداد السرعة', false) + opt('x', 'cut', '✂️ فحص المقص', false) + opt('x', 'hid', '🔎 فحص الأفلام المخفية', false) + opt('x', 'send', '📤 ابعث الفحص لـ Sentry', false) + '</div><pre id="diag"></pre>' +
      '<p class="hint">سينمانا TV — إصدار ' + VERSION + (window.__webBuild ? ' · تحديث الويب ' + window.__webBuild : '') + '</p></div>';
    $$('.settings .chip').forEach(function (b) {
      b.onclick = function () {
        var g = b.getAttribute('data-g'), v = b.getAttribute('data-v');
        if (g === 'd') { store('domainMode', v); if (v !== 'auto') store('tld', v); }
        else if (g === 'q') store('quality', +v);
        else if (g === 's') store('subOff', v === 'off');
        else if (g === 'ss') store('subSize', v);
        else if (g === 'sb') store('subBg', !store('subBg'));
        else if (g === 'fit') store('fit', v);
        else if (g === 'bk') { store('backMode', v); store('backConfirm', v === 'confirm'); }
        else if (g === 'os') store('osdSecs', +v);
        else if (g === 'po') store('ptrOsd', v);
        else if (g === 'dv') { devRenew(); return; }
        else if (g === 'rmt') { if (v === 'qr') { phoneTyping(); return; } store('rmOn', false); luna('luna://com.home.cinemanatv.service/remoteStop', {}, null); toast('الريموت انطفى', 2000); }
        else if (g === 'sp') store('noSplash', v === 'off');
        else if (g === 'pv') store('noPreview', v === 'off');
        else if (g === 'pvs') store('previewSound', !store('previewSound'));
        else if (g === 'ac') { if (v === 'in') { go(renderLogin); return; } accLogout(); toast('تم تسجيل الخروج'); }
        else if (g === 'osk') { go(renderOsKey); return; }
        else if (g === 'aas') store('autoArSubs', v === 'on');
        else if (g === 'na') store('netAuto', v === 'on');
        else if (g === 'tm') store('tmdbOff', v === 'off');
        else if (g === 'spv') store('noSpritePv', v === 'off');
        else if (g === 'rm') { store('ramadanMode', v); var rn = $('.nav[data-tab="ramadan"]'); if (rn) rn.hidden = !ramadanNow(); }
        else if (g === 'ssn') store('seasonMode', v);
        else if (g === 'lk') { store('seasonLook', v); seasonLook(); }
        else if (g === 'sv') { store('saverMins', +v); armSaver(); }
        else if (g === 'tr') store('noTrailers', v === 'off');
        else if (g === 'x') { if (v === 'send') sendDiag('تشخيص', ($('#diag') || {}).textContent); else if (v === 'pdiag') go(renderPlayDiag); else if (v === 'plog') go(renderPlayLog); else if (v === 'cut') cutDiag(); else if (v === 'hid') hiddenDiag(); else if (v === 'hud') { perfHud(!store('perfHud')); toast(store('perfHud') ? 'عداد السرعة شغّال (فوگ يسار). اضغط مرة ثانية حتى تطفيه' : 'انطفى عداد السرعة'); } else runDiag(); return; }
        else if (g === 'c') {
          var pre = 'P' + curProfile() + '|';
          Object.keys(localStorage).forEach(function (k) {
            if (k.indexOf(pre) === 0 && /^(pos|last):|^cw$|^stats$|^epCount$|^newEps$/.test(k.slice(pre.length))) localStorage.removeItem(k);
            else if (/^c:/.test(k)) localStorage.removeItem(k);
            storeFlush();
          });
          toast('تم المسح');
        }
        var keepTop = view.scrollTop;
        renderSettings(); view.scrollTop = keepTop;
        focus($('.settings .chip[data-g="' + g + '"][data-v="' + v + '"]'));
      };
    });
    focus($('.settings .chip.on') || $('.settings .chip'));
  }
  // ✂️ فحص المقص: شنو ترجع سينمانا لآخر فيديو اشتغل (أوقات التخطي، حقول allVideoInfo، وأسماء طلبات محتملة)
  function cutDiag() {
    var out = $('#diag'), it = store('cutProbe');
    if (!it) { out.textContent = 'شغّل الفلم (أو الحلقة) اللي بيه مقص بسينمانا كم ثانية، وارجع هنا اضغط الفحص.'; return; }
    out.textContent = '✂️ ' + it.t + ' (' + it.nb + ')\n';
    var get = function (p) { return xhr(host(API_PATH) + p).then(function (r) { return typeof r === 'string' ? r : JSON.stringify(r); }); };
    var line = function (s) { out.textContent += s + '\n'; };
    var seq = get('skippingDurations/id/' + it.nb).then(function (t) { line('skippingDurations: ' + t.slice(0, 400)); }, function (e) { line('skippingDurations: ERR ' + e.message); })
      .then(function () { return get('allVideoInfo/id/' + it.nb); }).then(function (t) {
        var o = {}; try { o = JSON.parse(t); } catch (e) { /* */ } if (Array.isArray(o)) o = o[0] || {};
        var ks = Object.keys(o);
        line('allVideoInfo: ' + ks.length + ' حقل');
        line('الحقول: ' + ks.join(' ').slice(0, 1500));
        ks.filter(function (k) { return /skip|cut|scen|famil|censor|parent|kid|age|rate|mpaa|clean|safe|scissor|block/i.test(k); })
          .forEach(function (k) { line('  ' + k + ' = ' + JSON.stringify(o[k]).slice(0, 200)); });
      }, function (e) { line('allVideoInfo: ERR ' + e.message); });
    ['cutScenes', 'skipScenes', 'censoredScenes', 'familyMode', 'familySkip', 'videoCuts', 'scenes', 'censorship', 'parentalControl', 'skippingScenes'].forEach(function (n) {
      seq = seq.then(function () { return get(n + '/id/' + it.nb).then(function (t) { line(n + ': OK ' + t.slice(0, 200).replace(/\s+/g, ' ')); }, function (e) { line(n + ': ✗ ' + String(e.message).slice(0, 40)); }); });
    });
    seq = seq.then(function () { if (CUTLOG.length) { line('سجل المقص (آخر تشغيل):'); line(CUTLOG.slice(-30).join(' | ')); } });
    seq.then(function () { line('خلص. صوّر الشاشة ودزها.'); focus($('[data-v="cut"]')); try { out.scrollIntoView({ block: 'end' }); } catch (e) { /* */ } });
  }
  // 🔎 فحص الأفلام المخفية: نفس البحث بمستويات سينمانا (level 0/1/2) لأفلام المستخدم گال ما تطلع
  function hiddenDiag() {
    var out = $('#diag'), line = function (x) { out.textContent += x + '\n'; };
    out.textContent = '🔎 فحص الأفلام المخفية\n';
    var seq = Promise.resolve();
    // 2.9.4: يفحص آخر شي دورت عليه بالبحث (مثلاً «برشامة»)، وكل نتيجة نشوف ملفاتها تشتغل لو لا
    var lq = store('lastQ');
    line(lq ? 'يفحص آخر بحث: «' + lq + '»' : 'ماكو بحث سابق: دور على الاسم بصفحة البحث أول، وارجع هنا');
    line('السيرفر: .' + tld() + ' · TMDB: ' + (tmOn() ? 'شغّال' : 'مطفي (الأشرطة العربية ما تجيب المخفي)'));
    var nq = lq ? normAr(lq) : '', hasQ = function (o) { return nq && [o.ar_title, o.en_title, o.other_title].some(function (t) { return t && normAr(t).indexOf(nq) >= 0; }); };
    // 2.10.0: نفس بحث التطبيق: شنو يطلع للمستخدم أول 8
    if (lq) seq = seq.then(function () {
      return runSearch({ q: lq, type: '' }).then(function (l) {
        line('البحث بالتطبيق يطلّع ' + l.length + ': ' + l.slice(0, 8).map(function (x) { return x.title + ' ' + (x.year || '') + ' #' + x.nb; }).join(' ، '));
      }, function (e) { line('البحث بالتطبيق: ✗ ' + e.message); });
    });
    if (lq) ['com', 'cc'].forEach(function (t) { [['1900,2100', 'كل السنين'], [(Math.max(new Date().getFullYear(), 2026) - 3) + ',' + (Math.max(new Date().getFullYear(), 2026) + 1), 'آخر 3 سنين']].forEach(function (yy) { [0, 1].forEach(function (lv) {
      ['movies', 'series'].forEach(function (ty) {
        seq = seq.then(function () {
          return xhr(host(API_PATH, t) + 'AdvancedSearch?' + qs({ level: lv, videoTitle: lq, staffTitle: '', year: yy[0], page: 0, type: ty })).then(function (r) {
            var l = []; try { l = asList(typeof r === 'string' ? JSON.parse(r) : r); } catch (e) { /* */ }
            var eq = l.filter(function (o) { return [o.ar_title, o.en_title].some(function (x) { return x && normAr(x) === nq; }); });
            line('.' + t + ' ' + yy[1] + ' level ' + lv + ' ' + (ty === 'movies' ? 'أفلام' : 'مسلسلات') + ': ' + l.length + (eq.length ? ' ✓ الاسم بالضبط: ' + eq.map(function (o) { return (o.ar_title || o.en_title) + ' ' + (o.year || '') + ' #' + o.nb; }).join(' ، ') : ' ✗ ماكو الاسم بالضبط'));
          }, function (e) { line('.' + t + ' ' + yy[1] + ' level ' + lv + ' ' + ty + ': ✗ ' + e.message); });
        });
      });
    }); }); });
    if (lq) [0, 1, 2].forEach(function (lv) {
      ['movies', 'series'].forEach(function (ty) {
        seq = seq.then(function () {
          // 3 صفحات: العمل المقصود ممكن يكون بعد عشرات المشابهات
          return Promise.all([0, 1, 2].map(function (pg) {
            return xhr(host(API_PATH) + 'AdvancedSearch?' + qs({ level: lv, videoTitle: lq, staffTitle: '', year: '1900,2100', page: pg, type: ty })).then(function (r) {
              var l = []; try { l = asList(typeof r === 'string' ? JSON.parse(r) : r); } catch (e) { /* */ } return l;
            });
          })).then(function (ps) {
            var l = [].concat.apply([], ps), ex = l.filter(hasQ);
            line('«' + lq + '» level ' + lv + ' ' + (ty === 'movies' ? 'أفلام' : 'مسلسلات') + ': ' + l.length + ' (' + ps.map(function (x) { return x.length; }).join('+') + ')' +
              (ex.length ? ' — بالاسم نفسه: ' + ex.slice(0, 5).map(function (o) { return (o.ar_title || o.en_title) + ' ' + (o.year || '') + ' #' + o.nb + ' ص' + (ps[0].indexOf(o) >= 0 ? 1 : ps[1].indexOf(o) >= 0 ? 2 : 3); }).join(' ، ') : ' — ماكو عنوان بيه الاسم كامل') +
              (l.length ? ' | أولهم: ' + l.slice(0, 3).map(function (o) { return (o.ar_title || o.en_title) + ' #' + o.nb; }).join(' ، ') : ''));
            (ex.length ? ex : l).slice(0, 3).forEach(function (o) { lqIds[o.nb] = (o.ar_title || o.en_title) + (lv ? ' (level ' + lv + ')' : ''); });
          }, function (e) { line('level ' + lv + ' ' + ty + ': ✗ ' + e.message); });
        });
      });
    });
    var lqIds = {};
    if (lq) seq = seq.then(function () {
      var ids = Object.keys(lqIds).slice(0, 6), s2 = Promise.resolve();
      if (!ids.length) line('«' + lq + '» ما موجود بسينمانا بأي مستوى (لو اسمه مكتوب غير شكل: جرب حرف ة/ه أو الاسم الإنگليزي)');
      ids.forEach(function (id) {
        s2 = s2.then(function () {
          return xhr(host(API_PATH) + 'transcoddedFiles/id/' + id).then(function (r) {
            var o = []; try { o = asList(typeof r === 'string' ? JSON.parse(r) : r); } catch (e) { /* */ }
            line('ملفات ' + lqIds[id] + ' #' + id + ': ' + (o.length ? '✓ ' + o.length + ' جودة (يشتغل)' : '✗ ماكو ملفات'));
          }, function (e) { line('ملفات #' + id + ': ✗ ' + e.message); });
        });
      });
      return s2;
    });
    (store('epsFail') || lq ? [] : ['الست', 'الجواهرجي', 'فيها ايه يعني']).forEach(function (t) {
      [0, 1, 2].forEach(function (lv) {
        ['movies', 'series'].forEach(function (ty) {
          seq = seq.then(function () {
            return xhr(host(API_PATH) + 'AdvancedSearch?' + qs({ level: lv, videoTitle: t, staffTitle: '', year: '1900,2100', page: 0, type: ty })).then(function (r) {
              var l = []; try { l = asList(typeof r === 'string' ? JSON.parse(r) : r); } catch (e) { /* */ }
              line(t + ' | level ' + lv + ' | ' + ty + ': ' + l.length + (l.length ? ' — ' + l.slice(0, 3).map(function (o) { return (o.ar_title || o.en_title) + ' ' + (o.year || '') + ' #' + o.nb + (o.language_id ? ' lang' + o.language_id : '') + (o.filmRating ? ' r' + o.filmRating : ''); }).join(' ، ') : ''));
            }, function (e) { line(t + ' | level ' + lv + ' | ' + ty + ': ✗ ' + e.message); });
          });
        });
      });
    });
    var ef = store('epsFail');
    if (ef && ef.nb && !lq) {
      var id = ef.nb;
      seq = seq.then(function () { line('— حلقات ' + ef.t + ' (' + id + '): ' + ef.e); });
      ['videoSeason/id/' + id, 'videoSeason/id/' + id + '/level/0', 'videoSeason/id/' + id + '/level/1', 'allVideoInfo/id/' + id, 'videoEpisodes/id/' + id, 'episodes/id/' + id, 'seasons/id/' + id,
        'relatedVideos/id/' + id + '/kind/2/level/0', 'transcoddedFiles/id/' + id].forEach(function (path) {
        seq = seq.then(function () {
          return xhr(host(API_PATH) + path).then(function (r) {
            var t = typeof r === 'string' ? r : JSON.stringify(r), o = null; try { o = JSON.parse(t); } catch (e) { /* */ }
            var x = Array.isArray(o) ? o[0] : o, info = x && typeof x === 'object' ? ' kind=' + x.kind + ' root=' + x.rootSeries + ' season=' + x.season + ' ep=' + x.episodeNummer + ' del=' + x.isDeleted + ' rate=' + x.filmRating : '';
            line(path + ': OK ' + (Array.isArray(o) ? o.length + ' عنصر' : t.length + ' حرف') + info + ' ' + t.slice(0, 120).replace(/\s+/g, ' '));
          }, function (e) { line(path + ': ✗ ' + e.message); });
        });
      });
      [0, 1, 2].forEach(function (lv) {
        seq = seq.then(function () {
          return xhr(host(API_PATH) + 'AdvancedSearch?' + qs({ level: lv, videoTitle: ef.t, staffTitle: '', year: '1900,2100', page: 0, type: 'series' })).then(function (r) {
            var l = []; try { l = asList(typeof r === 'string' ? JSON.parse(r) : r); } catch (e) { /* */ }
            line('بحث «' + ef.t + '» مسلسلات level ' + lv + ': ' + l.length + (l.length ? ' — ' + l.slice(0, 3).map(function (o) { return (o.ar_title || o.en_title) + ' #' + o.nb + ' root=' + o.rootSeries; }).join(' ، ') : ''));
          }, function (e) { line('بحث level ' + lv + ': ✗ ' + e.message); });
        });
      });
    }
    seq.then(function () { line('خلص. صوّر الشاشة ودزها.'); focus($('[data-v="hid"]')); try { out.scrollIntoView({ block: 'end' }); } catch (e) { /* */ } });
  }
  function runDiag() {
    var out = $('#diag'); out.textContent = 'جاري الفحص…\n';
    var paths = ['latestMovies/level/0/itemsPerPage/24/page/0/', 'videoGroups/lang/ar/level/0', 'banner/level/0', 'newlyVideosItems/level/0/offset/12/'];
    var seq = Promise.resolve();
    ['com', 'cc'].forEach(function (t) {
      paths.forEach(function (p, i) {
        seq = seq.then(function () {
          return xhr(host(API_PATH, t) + p).then(function (r) {
            var txt = typeof r === 'string' ? r : JSON.stringify(r);
            out.textContent += '.' + t + ' #' + (i + 1) + '  OK  ' + txt.length + ': ' + txt.slice(0, 60).replace(/\s+/g, ' ') + '\n';
          }, function (e) { out.textContent += '.' + t + ' #' + (i + 1) + '  ERR ' + e.message + '\n'; });
        });
      });
    });
    seq.then(function () { out.textContent += 'خلص الفحص'; focus($('[data-v="diag"]')); try { out.scrollIntoView({ block: 'end' }); } catch (e) { /* */ } });
  }
  // ⏱️ عداد السرعة: لكل ضغطة زر نقيس لحد ما الشاشة تترسم (فريمين)، ونجمع حسب المكان (الإعلان، الشريط، اسم الصف…)
  var hudEl = null, hudOn = false, hudStat = {};
  function hudWhere(el) {
    if (!el || !el.closest) return '?';
    if (el.closest('#side')) return 'القائمة الجانبية';
    if (el.closest('.hero')) return 'الإعلان الكبير';
    if (el.closest('.strip')) return 'شريط الإعلان';
    var r = el.closest('.row'); if (r) { var h = $('h2', r); return 'صف: ' + (h ? h.textContent.slice(0, 22) : '?'); }
    if (el.closest('.grid')) return 'شبكة';
    if (el.closest('.fbar') || el.closest('.chips')) return 'أزرار';
    return el.className ? String(el.className).slice(0, 20) : el.tagName;
  }
  // 🐢 الضغطات البطيئة: نسجل شنو اشتغل قربها (تبديل الإعلان، صورته، صفوف انضافت، رسم صف، شارات TMDB، تجهيز كارت)
  var hudMarks = [], hudSlow = [], hudPageAt = -1e9;
  function hudMark(n) { if (hudOn) { hudMarks.push([performance.now(), n]); if (hudMarks.length > 60) hudMarks.splice(0, 30); } }
  function hudKey() {
    if (!hudOn) return;
    var t0 = performance.now();
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      var t1 = performance.now(), ms = Math.round(t1 - t0), w = hudWhere(document.activeElement), st = hudStat[w] || (hudStat[w] = { n: 0, sum: 0, max: 0 });
      st.n++; st.sum += ms; st.max = Math.max(st.max, ms);
      if (ms > 400) {
        var why = {}; hudMarks.forEach(function (m) { if (m[0] > t0 - 800 && m[0] < t1) why[m[1]] = (why[m[1]] || 0) + 1; });
        var ws = Object.keys(why).map(function (k) { return k + (why[k] > 1 ? '×' + why[k] : ''); });
        if (t0 - hudPageAt < 6000) ws.unshift('أول ' + Math.round((t0 - hudPageAt) / 1000) + ' ثواني من فتح الصفحة');
        hudSlow.unshift(ms + ' ' + w.slice(0, 12) + ': ' + (ws.length ? ws.join('، ') : 'ماكو شغل (رسم/ذاكرة)')); hudSlow = hudSlow.slice(0, 3);
      }
      var rows = Object.keys(hudStat).sort(function (a, b) { return hudStat[b].sum / hudStat[b].n - hudStat[a].sum / hudStat[a].n; }).slice(0, 6);
      hudEl.innerHTML = '<b>' + ms + 'ms</b> ' + esc(w) + '<br>' + rows.map(function (k) { var x = hudStat[k]; return esc(k) + ': ' + Math.round(x.sum / x.n) + ' (أكثر ' + x.max + ') ×' + x.n; }).join('<br>') +
        (hudSlow.length ? '<div class="hud-slow">🐢 ' + hudSlow.map(esc).join('<br>🐢 ') + '</div>' : '');
    }); });
  }
  function perfHud(on) {
    store('perfHud', on ? 1 : null); hudOn = !!on; hudStat = {};
    if (on && !hudEl) { hudEl = document.createElement('div'); hudEl.id = 'perfHud'; document.body.appendChild(hudEl); hudEl.textContent = '⏱️ اضغط أي سهم…'; }
    if (!on && hudEl) { hudEl.remove(); hudEl = null; }
  }
  document.addEventListener('keydown', hudKey, true);
  if (store('perfHud')) setTimeout(function () { perfHud(true); }, 0);
  // سجل التشغيل: كل بداية وتقطيع وخطأ وتبديل سيرفر/جودة ينحفظ بالجهاز (آخر 60)، حتى نعرف المشكلة بدون صور
  function deviceName() { return window.AndroidBridge ? 'أندرويد' : /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'آيفون/آيباد' : window.__rotated ? 'متصفح' : TIZEN ? 'تلفزيون سامسونج' : 'تلفزيون LG'; }
  // 📤 بدل تصوير الشاشة: يبعث نص الفحص لـ Sentry (crash.js). بالويب يحتاج رمز الإعداد الجديد اللي بيه Sentry
  function sendDiag(title, txt) {
    txt = String(txt || '').trim();
    if (!txt) { toast('سوّي فحص أول (اختار واحد من الأزرار) وبعدين ابعثه', 3500); return; }
    if (!window.__report || !window.__sentryOn || !window.__sentryOn()) { toast(window.__webSetup ? 'Sentry مو مفعّل بهذا الجهاز: الإعدادات ← «🐞 تفعيل Sentry» والصق الرمز' : 'Sentry مو مضبوط بهذا الجهاز. صوّر الشاشة بدالها', 5000); return; }
    window.__report('📤 ' + title + ' — ' + deviceName() + ' — ' + VERSION + '\n\n' + txt.slice(0, 7800), { kind: 'diag', title: title }, 'info');
    toast('انبعث لـ Sentry ✅ گول لـ Claude «شوف آخر تشخيص»', 4000);
  }
  function renderPlayLog() {
    var l = store('plog') || [], two = function (n) { return (n < 10 ? '0' : '') + n; };
    var lines = [], st = {}, cnt = {};
    l.forEach(function (o) {
      var d = new Date(o.t);
      cnt[o.ev] = (cnt[o.ev] || 0) + 1;
      if (o.ev === 'بداية' && o.ms) { var k = (o.dom ? '.' + o.dom : '') + ' ' + o.q; st[k] = st[k] || []; st[k].push(o.ms); }
      lines.push(d.getDate() + '/' + (d.getMonth() + 1) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + '  ' + o.ev +
        (o.ms ? ' ' + (o.ms / 1000).toFixed(1) + 'ث' : '') + (o.code ? ' code=' + o.code : '') + (o.to ? ' ← ' + o.to : '') +
        '  ' + (o.q || '') + (o.dom ? ' .' + o.dom : '') + (o.at ? ' @' + fmtTime(o.at) : '') + '  ' + (o.title || ''));
    });
    var ss = store('srvStat') || {};
    var sum = ['الجهاز: ' + deviceName() + ' — ' + VERSION, 'سيرفر الفيديو الجاي: .' + vidTld() + '  (قياسات .com ' + (ss.com || []).length + '، .cc ' + (ss.cc || []).length + ')', 'العدد: ' + Object.keys(cnt).map(function (k) { return k + ' ' + cnt[k]; }).join('، ')];
    Object.keys(st).forEach(function (k) { var a = st[k]; sum.push('معدل البداية ' + k + ': ' + (a.reduce(function (x, y) { return x + y; }, 0) / a.length / 1000).toFixed(1) + 'ث (' + a.length + ')'); });
    var txt = sum.join('\n') + '\n\n' + (lines.length ? lines.join('\n') : 'السجل فارغ. شغّل كم فلم وارجع هنا.');
    view.innerHTML = '<div class="page"><div class="page-title">سجل التشغيل</div><div class="chips">' +
      (navigator.clipboard ? '<button class="f chip" id="plCopy">📋 نسخ</button>' : '') + '<button class="f chip" id="plSend">📤 ابعث لـ Sentry</button><button class="f chip" id="plClear">🗑 مسح</button></div><pre class="pd" id="plTxt"></pre></div>';
    $('#plTxt').textContent = txt;
    if ($('#plCopy')) $('#plCopy').onclick = function () { navigator.clipboard.writeText(txt).then(function () { toast('انسخ، الصقه بالمحادثة', 2500); }, function () { toast('ما گدرت أنسخ، صوّر الشاشة', 3000); }); };
    $('#plClear').onclick = function () { store('plog', []); renderPlayLog(); };
    $('#plSend').onclick = function () { sendDiag('سجل التشغيل', txt); };
    focus(firstContent());
  }
  function renderPlayDiag() {
    var nb = store('lastNb') || '3137252';
    view.innerHTML = '<div class="page"><div class="page-title">فحص تشغيل الفيديو</div><div class="chips"><button class="f chip" id="pdSend">📤 ابعث لـ Sentry</button></div><pre id="pd" class="pd"></pre></div>';
    $('#pdSend').onclick = function () { sendDiag('فحص تشغيل الفيديو', $('#pd').textContent); };
    var out = $('#pd'), w = function (t) { out.textContent += t + '\n'; };
    var le = store('lastErr');
    if (le) w('آخر خطأ: code=' + le.code + ' ' + le.msg + ' | ' + le.q + '\n  ' + String(le.url).slice(0, 160));
    w('العنوان: ' + nb);
    api('translationFiles/id/' + nb).then(function (d) {
      var s = collectSubs(d); w('ترجمات: ' + s.length + ' ' + s.map(function (x) { return x.label + '/' + x.ext; }).join(', '));
    }).catch(function (e) { w('ترجمات: خطأ ' + e.message); }).then(function () {
      return api('transcoddedFiles/id/' + nb);
    }).then(function (r) {
      var files = asList(r).filter(function (x) { return x && x.videoUrl; });
      w('ملفات: ' + files.map(function (f) { return f.resolution; }).join(', '));
      var seq = Promise.resolve();
      // وقت طلب واحد بس (لحد ما يرد السيرفر بأول جواب): API وسيرفر الفيديو، مرتين (الثانية على اتصال مفتوح)
      var one = function (label, url, cors) {
        return new Promise(function (ok) {
          var t0 = Date.now(), done = function (r) { w(label + ': ' + r + ' ' + ((Date.now() - t0) / 1000).toFixed(2) + 'ث'); ok(); };
          if (cors) { xhr(url).then(function () { done('OK'); }, function (e) { done('ERR ' + e.message); }); return; }
          if (!window.fetch || !window.AbortController) { ok(); return; }
          var ac = new AbortController(), tm = setTimeout(function () { ac.abort(); }, 15000);
          fetch(url, { mode: 'no-cors', cache: 'no-store', signal: ac.signal }).then(function () { clearTimeout(tm); done('رد'); ac.abort(); }, function (e) { clearTimeout(tm); done('ERR ' + (e && e.name)); });
        });
      };
      var f0 = files.filter(function (f) { return resNum(f) === 360; })[0] || files[0];
      ['com', 'cc'].forEach(function (t) {
        seq = seq.then(function () { return one('API .' + t, host(API_PATH, t) + 'transcoddedFiles/id/' + nb + '?x=' + Date.now(), true); })
          .then(function () { return one('فيديو .' + t + ' (1)', host(f0.videoUrl, t), false); })
          .then(function () { return one('فيديو .' + t + ' (2)', host(f0.videoUrl, t), false); });
      });
      // نجرب بعنصر فيديو حقيقي (مثل المشغل بالضبط، وما يحتاج CORS مثل XHR): وقت أول معلومات، وأول صورة، والقفز لنص الفلم (مثل الإكمال)
      var pick = files.filter(function (f) { var n = resNum(f); return n >= 360 && n <= 720; });
      if (!pick.length) pick = files.slice(0, 2);
      pick.forEach(function (f) {
        ['com', 'cc'].forEach(function (t) {
          seq = seq.then(function () {
            return new Promise(function (ok) {
              var v = document.createElement('video'), t0 = Date.now(), res = [], fin = false, step = 'meta';
              v.muted = true; v.preload = 'auto'; v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
              v.style.cssText = 'position:fixed;left:0;top:0;width:4px;height:4px;opacity:0.01;pointer-events:none';
              var end = function (why) {
                if (fin) return; fin = true; clearTimeout(to);
                if (why) res.push(why);
                w(resLabel(f) + ' .' + t + ': ' + res.join('، '));
                try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
                if (v.parentNode) v.parentNode.removeChild(v); ok();
              };
              var to = setTimeout(function () { end('⛔ ما وصل (' + step + ') خلال 20 ثانية'); }, 20000);
              v.addEventListener('loadedmetadata', function () {
                res.push('معلومات ' + ((Date.now() - t0) / 1000).toFixed(1) + 'ث');
                step = 'صورة'; var p = v.play(); if (p && p.catch) p.catch(function (e) { res.push('play: ' + e.name); });
              });
              v.addEventListener('playing', function () {
                if (step !== 'صورة') return;
                res.push('أول صورة ' + ((Date.now() - t0) / 1000).toFixed(1) + 'ث');
                step = 'قفز'; var t1 = Date.now();
                v.addEventListener('playing', function () { if (step === 'قفز') { res.push('بعد القفز ' + ((Date.now() - t1) / 1000).toFixed(1) + 'ث'); end(); } });
                v.currentTime = Math.min((v.duration || 0) * 0.4, 2400);
              });
              v.addEventListener('error', function () { end('خطأ ' + (v.error ? v.error.code : '?')); });
              document.body.appendChild(v);
              v.src = host(f.videoUrl, t); v.load();
            });
          });
        });
      });
      return seq;
    }).catch(function (e) { w('خطأ: ' + e.message); }).then(function () { w('خلص — صوّر الشاشة ودزها'); });
  }

  /* ================= player ================= */
  var P = { el: $('#player'), v: $('#video'), item: null, show: null, files: [], q: null, subs: [], sub: null, cues: [], next: null, osdT: 0 };

  // يجمع ملفات الترجمة من رد translationFiles أو allVideoInfo
  function collectSubs(d) {
    var out = [], seen = {};
    function add(url, label, ext) {
      if (!url || typeof url !== 'string') return;
      ext = (ext || (url.split('?')[0].match(/\.(\w+)$/) || [])[1] || '').toLowerCase();
      if (ext !== 'srt' && ext !== 'vtt') return;
      var key = url.split('?')[0].replace(/\.(srt|vtt)$/i, '');
      if (seen[key]) return; seen[key] = 1;
      out.push({ url: url, label: label, ext: ext });
    }
    d = d || {};
    var lab = function (t, n) { t = String(t || n || '').toLowerCase(); return /^ar|arab/.test(t) ? 'عربي' : /^en|eng/.test(t) ? 'English' : (n || t || 'ترجمة'); };
    add(d.arTranslationFilePath, 'عربي');
    add(d.enTranslationFilePath, 'English');
    (d.translations || []).forEach(function (t) { add(t.file, lab(t.type, t.name), t.extention); });
    return out;
  }
  var SUB_SIZES = [['36', 'صغير'], ['48', 'متوسط'], ['62', 'كبير'], ['78', 'كبير جداً']];
  // التمديد بدون قص جرّبناه بكل الطرق والتلفزيون يرفضه (Unknown method / Access denied)، فبقت الخيارات اللي تشتغل
  var FITS = [['contain', 'عادي (الصورة كاملة)'], ['cover', 'ملء الشاشة (يقص الأطراف شوية)'], ['z133', 'إزالة الأشرطة المطبوعة بالفيديو']];
  function stopCanvas() {}
  function lunaToast(label, r) {
    if (!r) return;
    if (r.returnValue === false) toast(label + ': ما زبط (' + (r.errorText || r.errorCode || '?') + ')', 6000);
  }
  // التمديد الحقيقي: نطلب من مشغّل webOS نفسه يرسم كامل الفيديو على كامل الشاشة
  function setDisplayWindow(stretch) {
    var v = P.v, id = v.mediaId;
    if (!id) { if (stretch) toast('التلفزيون ما عطى رقم المشغّل (mediaId)، فالتمديد ما يشتغل بهذي الطريقة', 6000); return; }
    var vw = v.videoWidth || 1920, vh = v.videoHeight || 1080;
    luna('luna://com.webos.media/setDisplayWindow', stretch
      ? { mediaId: id, source: { x: 0, y: 0, width: vw, height: vh }, destination: { x: 0, y: 0, width: 1920, height: 1080 } }
      : { mediaId: id, destination: { x: 0, y: 0, width: 1920, height: 1080 } }, function (r) { if (stretch) lunaToast('التمديد', r); });
  }
  // إعداد نسبة العرض بالتلفزيون (Vertical Zoom) لهذا التطبيق
  function setTvAspect(mode) {
    var ok = luna('luna://com.webos.settingsservice/setSystemSettings', { category: 'aspectRatio', settings: { arcPerApp: mode } }, function (r) {
      if (mode !== '16x9') lunaToast('إعداد التلفزيون', r);
    });
    if (!ok && mode !== '16x9') toast('هذا الخيار يشتغل بس على التلفزيون', 3000);
  }
  var lastFit = null;
  // الفيديو داخل صندوق ثابت بحجم الشاشة (#vbox) حتى التكبير ما يزحلق الواجهة
  function applyLook() {
    var sz = store('subSize') || '48', bg = store('subBg');
    var el = $('#subs'); el.style.fontSize = sz + 'px'; el.classList.toggle('boxed', !!bg);
    var ps = window.__playerSize ? window.__playerSize() : null;   // نسخة الويب: المشغل ممكن يكون مدوّر بالموبايل الواقف
    var fit = store('fit') || 'contain', v = P.v, W = ps ? ps.w : Math.max(1920, document.body.clientWidth || 1920), H = ps ? ps.h : Math.max(1080, document.body.clientHeight || 1080);   // التلفزيون 1920×1080، والتابلت أطول، والآيفون أعرض
    if (!FITS.some(function (x) { return x[0] === fit; })) fit = 'contain';
    var vw = v.videoWidth || 16, vh = v.videoHeight || 9, a = vw / vh, w = W, h = H, tf = '';
    var sc = Math.max(W / vw, H / vh);
    if (fit === 'cover') { w = Math.round(vw * sc); h = Math.round(vh * sc); }
    else if (fit === 'z133') { var z = a > 1.9 ? 1 : 1.34; w = Math.round(vw * sc * z); h = Math.round(vh * sc * z); }
    else if (fit === 'stretch' && !v.mediaId) { var k = a > (16 / 9) + 0.02 ? a / (16 / 9) : 1; tf = 'scaleY(' + k.toFixed(3) + ')'; }
    v.style.width = w + 'px'; v.style.height = h + 'px';
    v.style.left = Math.round((W - w) / 2) + 'px'; v.style.top = Math.round((H - h) / 2) + 'px';
    v.style.objectFit = fit === 'contain' || fit === 'stretch' || fit === 'tvzoom' ? (fit === 'stretch' ? 'fill' : 'contain') : 'cover';
    v.style.transform = tf;
    resetScroll();
    if (v.readyState >= 1) {
      if (fit === 'stretch') { setDisplayWindow(true); setTimeout(function () { if ((store('fit') || '') === 'stretch') setDisplayWindow(true); }, 800); }
      else if (lastFit === 'stretch') setDisplayWindow(false);
      if (fit === 'tvzoom') setTvAspect('vertZoom'); else if (lastFit === 'tvzoom') setTvAspect('16x9');
      lastFit = fit;
    }
  }
  function resetScroll() { var b = $('#vbox'); b.scrollLeft = 0; b.scrollTop = 0; P.el.scrollLeft = 0; P.el.scrollTop = 0; }
  $('#vbox').addEventListener('scroll', resetScroll);
  P.el.addEventListener('scroll', resetScroll);
  P.v.addEventListener('loadedmetadata', function () { lastFit = null; applyLook(); });
  window.addEventListener('resize', function () { if (!P.el.hidden) applyLook(); });
  window.addEventListener('resize-player', function () { if (!P.el.hidden) applyLook(); });   // نسخة الويب: بعد ما يتدوّر الموبايل
  P.v.addEventListener('playing', function () { if ((store('fit') || '') === 'stretch') setDisplayWindow(true); });
  function decodeText(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) { try { return new TextDecoder('windows-1256').decode(buf); } catch (e2) { return ''; } }
  }
  function parseCues(text) {
    var cues = [];
    var t = function (s) {
      var m = s.trim().replace(',', '.').match(/(?:(\d+):)?(\d+):(\d+)\.(\d+)/);
      if (!m) return 0;
      return (+m[1] || 0) * 3600 + (+m[2]) * 60 + (+m[3]) + (+('0.' + m[4]));
    };
    // سطر بسطر: يتحمّل ملفات ناقصها الأسطر الفارغة بين الجمل
    var cur = null, flush = function () {
      if (!cur) return;
      while (cur.lines.length && /^\s*\d+\s*$/.test(cur.lines[cur.lines.length - 1])) cur.lines.pop();
      var body = cur.lines.join('\n').replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').trim();
      if (body) cues.push({ a: cur.a, b: cur.b, t: body });
      cur = null;
    };
    var L = text.replace(/^﻿/, '').replace(/\r/g, '').split('\n');
    L.forEach(function (line, li) {
      if (line.indexOf('-->') > 0) {
        flush();
        var p = line.split('-->');
        cur = { a: t(p[0]), b: t(p[1].trim().split(' ')[0] || ''), lines: [] };
      } else if (cur) {
        if (!line.trim()) { if (cur.lines.length) cur.blank = true; return; }
        if (cur.blank && (/^\s*\d+\s*$/.test(line) || (L[li + 1] || '').indexOf('-->') > 0)) return;   // رقم الجملة / معرّف VTT
        cur.lines.push(line);
      }
    });
    flush();
    cues.sort(function (x, y) { return x.a - y.a; });
    return cues;
  }
  // عمل عربي أو مدبلج؟ (من الاسم، التصنيف، حقول اللغة، أو TMDB لما تتوفر original_language)
  function speaksArabic(it) {
    var r = (it && it.raw) || {}, txt = [it.title, it.en, r.other_title, r.ar_title, r.en_title].join(' ');
    if (/مدبلج|دبلجة|dubbed|\bdub\b/i.test(txt)) return true;
    var lang = String(r.language || r.lang || r.videoLanguage || r.language_id || r.langNb || it.origLang || '').toLowerCase();
    if (lang === '9' || lang === 'ar' || lang === 'arabic' || lang === 'عربي') return true;
    var tr = tmRec(it); if (tr && tr.ol) return tr.ol === 'ar';
    return (it.cats || []).concat((r.categories || []).map(function (c) { return c.ar_title || ''; }))
      .some(function (c) { return /عربي|خليجي|مصري|عراقي|سوري|شامي|لبناني|مسرحي/.test(c); });
  }
  function setSub(s) {
    P.sub = s; P.cues = []; $('#subs').textContent = '';
    if (!s) return;
    if (/^opensubtitles:/.test(s.url)) { if (s.cues) P.cues = s.cues; return; }   // ترجمة نازلة من الإنترنت: محفوظة بالذاكرة
    withFallback(s.url, function (u) { return xhr(u, 'arraybuffer'); }).then(function (buf) {
      if (P.sub !== s) return;
      P.cues = parseCues(decodeText(buf));
      if (!P.cues.length) toast('ملف الترجمة فارغ');
    }).catch(function () { toast('تعذر تحميل الترجمة'); });
  }
  function resNum(f) {
    var s = String((f && (f.resolution || f.name)) || '');
    if (/4k|2160/i.test(s)) return 2160;
    var m = s.match(/\d+/); return m ? +m[0] : 0;
  }
  function resLabel(f) { var n = resNum(f); return n >= 2160 ? '4K' : n ? n + 'p' : (f.resolution || '?'); }

  /* ---------- ▶ معاينة تشتغل بالخلفية (مثل نتفلكس) ---------- */
  var PV = { el: null, t: 0, stopT: 0 };
  function stopPreview() {
    clearTimeout(PV.t); clearTimeout(PV.stopT); PV.t = 0;
    if (PV.el) {
      var v = PV.el; PV.el = null;
      try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
      if (v.parentNode) { v.parentNode.classList.remove('pv-on'); v.parentNode.removeChild(v); }
    }
  }
  function previewOn() { return !store('noPreview'); }
  function schedulePreview(item, box, delay) {
    stopPreview();
    if (!previewOn() || !item || !box || item.series || item.root) return;
    PV.t = setTimeout(function () {
      if (!document.body.contains(box) || !P.el.hidden) return;
      api('transcoddedFiles/id/' + item.nb, 10 * 60e3).then(function (d) {
        if (!document.body.contains(box) || !P.el.hidden || PV.el) return;
        var files = asList(d).filter(function (f) { return f && f.videoUrl; }).sort(function (a, b) { return resNum(a) - resNum(b); });
        var f = files.filter(function (x) { return resNum(x) >= 480; })[0] || files[files.length - 1];
        if (!f) return;
        var v = document.createElement('video');
        v.muted = !store('previewSound'); v.preload = 'auto'; v.setAttribute('playsinline', '');
        v.className = 'pv';
        v.src = host(f.videoUrl, tld());
        v.addEventListener('loadedmetadata', function () {
          var dur = v.duration || 0;
          if (dur > 120) v.currentTime = Math.min(dur * 0.2, 900);
          v.play();
        });
        v.addEventListener('playing', function () { if (PV.el === v) box.classList.add('pv-on'); });
        v.addEventListener('error', function () { if (PV.el === v) stopPreview(); });
        PV.el = v; box.appendChild(v);
        PV.stopT = setTimeout(stopPreview, 45000);
      }).catch(function () {});
    }, delay || 2500);
  }

  /* ---------- «لأن شفت…» ---------- */
  function addSeen(it) {
    if (!it || !it.nb) return;
    var l = (store('seen') || []).filter(function (x) { return x.nb !== it.nb; });
    l.unshift({ nb: it.nb, title: it.title, series: !!(it.series || it.root) });
    store('seen', l.slice(0, 30));
  }
  // «لأنك شفت…»: توصيات TMDB (الموجود منها بسينمانا) + الأعمال المشابهة من سينمانا
  function whenIdle(fn) { if (Date.now() - keyAt < 900) setTimeout(function () { whenIdle(fn); }, 600); else { hudMark('صف انضاف'); fn(); } }
  function becauseRows(box, me) {
    var seen = store('seen') || [], seeds = seen.slice(0, 3);
    if (!box || !seeds.length) return;
    var skip = {}; seen.forEach(function (x) { skip[x.nb] = 1; });
    seeds.forEach(function (s) {
      var d = document.createElement('div'); box.appendChild(d);
      var rel = api('relatedVideos/id/' + s.nb + '/kind/' + (s.series ? 2 : 1) + '/level/0', 60 * 60e3).then(function (r) { return mapList(r, s.series); }).catch(function () { return []; });
      var tm = !tmOn() ? Promise.resolve([]) : (cache[s.nb] && cache[s.nb].en ? Promise.resolve(cache[s.nb]) :
        api('allVideoInfo/id/' + s.nb, 60 * 60e3).then(function (r) { var o = norm(Array.isArray(r) ? r[0] : r); o.series = s.series; remember([o]); return o; }))
        .then(function (it) { return tmMatchItem(it); })
        .then(function (m) { return m ? tmdb(m.t + '/' + m.id + '/recommendations', { language: 'ar' }, 864e5).then(function (d) { return tmRow(d.results, m.t, 14); }) : []; })
        .catch(function () { return []; });
      Promise.all([tm, rel]).then(function (r) {
        if (current !== me) return;
        var u = {}, l = r[0].concat(r[1]).filter(function (x) { if (skip[x.nb] || u[x.nb] || x.nb === s.nb) return false; u[x.nb] = 1; return true; });
        if (l.length < 3) return;
        whenIdle(function () { d.innerHTML = rowHTML('🧠 لأنك شفت «' + s.title + '»', l.slice(0, 20)); bindCards(d); });
      });
    });
  }
  function play(item, startAt, nextFn, show, prevFn, canFn) {
    stopPreview();
    store('lastNb', item.nb);
    addSeen(show || item);
    loadThumbs(item.nb);
    P.nextShown = false;
    flushStats();
    P.statAcc = 0; P.lastStatT = null; P.meta = { cats: [], actors: [] };
    var metaId = show ? show.nb : item.nb;
    api('allVideoInfo/id/' + metaId, 30 * 60e3).then(function (d) {
      var r = Array.isArray(d) ? d[0] : d; r = r || {};
      P.meta = { cats: (r.categories || []).map(function (c) { return c.ar_title || c.en_title; }).filter(Boolean),
        actors: (r.actorsInfo || []).map(function (a) { return a.name; }).filter(Boolean),
        imdb: show ? '' : r.imdbUrlRef, showImdb: show ? r.imdbUrlRef : '' };
    }).catch(function () {});
    P.subKey = 'subShift:' + metaId; P.subShift = +(store(P.subKey) || 0);
    accAdd(KIND.continueW, metaId); accAdd(KIND.history, item.nb);
    P.userSub = false; P.lastSaveS = -1;
    P.item = item; P.show = show || null; P.next = nextFn || null; P.files = []; P.subs = []; P.sub = null; P.cues = []; P.dom = null; P.lastT = 0; P.tried = {};
    P.el.hidden = false; $('#menu').hidden = true; $('#spinner').hidden = false; tvSaver(false);
    $('#osdTitle').textContent = item.title || '';
    P.prev = prevFn || null; P.can = canFn || null;
    if (!show) P.eps = null;
    $('#btnEps').hidden = !P.eps;
    $('#btnNext').hidden = !nextFn || (canFn && !canFn(1));
    $('#btnPrev').hidden = !prevFn || (canFn && !canFn(-1));
    $('#subs').textContent = '';
    showOSD();
    var subsP = api('translationFiles/id/' + item.nb, 10 * 60e3).then(collectSubs).catch(function () {
      return api('allVideoInfo/id/' + item.nb).then(function (d) { return collectSubs(Array.isArray(d) ? d[0] : d); }).catch(function () { return []; });
    });
    var playTok = P.tok = (P.tok || 0) + 1;
    // ✂️ المقص: skippingDurations = لقطات تنقطع بالمشاهدة العائلية (مو المقدمة). المقدمة من allVideoInfo.introSkipping
    P.skip = []; P.cuts = []; P.cutNext = 0; P.cutJ = null; P.cutJAt = 0; P.cutHold = null; cutMask(false); store('cutProbe', { nb: item.nb, t: item.title || '' });
    $('#btnCut').hidden = true;
    api('skippingDurations/id/' + item.nb, 10 * 60e3).then(function (d) {
      if (P.tok !== playTok) return;
      var st = (d && d.start) || [], en = (d && d.end) || [], l = [];
      for (var i = 0; i < st.length; i++) if (+en[i] > +st[i]) l.push({ a: +st[i], b: +en[i] });
      l.sort(function (x, y) { return x.a - y.a; }); P.cuts = l; cutBtn();
      if (l.length && cutOn()) toast('✂️ المشاهدة العائلية: ' + l.length + ' لقطة راح تنقطع', 3000);
    }).catch(function () {});
    api('allVideoInfo/id/' + item.nb, 30 * 60e3).then(function (d) {
      if (P.tok !== playTok) return;
      var r = (Array.isArray(d) ? d[0] : d) || {};
      (Array.isArray(r.introSkipping) ? r.introSkipping : []).forEach(function (x) { if (+x.end > +x.start) P.skip.push({ a: +x.start, b: +x.end }); });
      if (P.skip.length) $('#btnSkip').hidden = false;   // الأفلام هم إذا إلها مقدمة
    }).catch(function () {});
    $('#btnSkip').hidden = !show;
    applyLook(); P.v.playbackRate = 1; hideNextCard();
    P.started = false; P.fastTried = 0; P.playAt = Date.now(); P.switched = false;
    // الفيديو يبدي أول ما توصل الملفات، والترجمة تنربط من توصل (قبل جان ينتظرها)
    subsP.then(function (subs) {
      if (P.tok !== playTok) return;
      P.subs = subs.concat(P.subs.filter(function (s) { return /^opensubtitles:/.test(s.url); }));
      var mine = osuLoad(item.nb);   // ترجمة نزّلتها قبل لهالفيديو
      if (mine) {
        P.subs = P.subs.filter(function (s) { return s.url !== mine.sub.url; }); P.subs.push(mine.sub);
        if (mine.on && !P.sub) { setSub(mine.sub); P.userSub = true; return; }
      }
      var ar = subs.filter(function (s) { return s.label === 'عربي'; })[0] || subs[0] || null;
      // الأعمال العربية والمدبلجة: بدون ترجمة إلا إذا شغّلتها انت لهالعمل
      var noSubs = (speaksArabic(item) || (show && speaksArabic(show))) && !store('subOn:' + (item.root || item.nb));
      if (!P.sub) setSub(store('subOff') || noSubs ? null : ar);
      if (!noSubs && !subs.some(function (s) { return s.label === 'عربي'; })) autoArabicSubs(item, show, playTok);
    });
    api('transcoddedFiles/id/' + item.nb, 10 * 60e3).then(function (r0) {
      if (P.tok !== playTok || P.el.hidden) return;   // طلعت من المشغل أو بدّلت حلقة قبل ما توصل الملفات
      var files = asList(r0).filter(function (f) { return f && f.videoUrl; });
      if (!files.length) throw new Error('ماكو ملفات تشغيل لهذا العنوان');
      files.sort(function (a, b) { return resNum(b) - resNum(a); });
      P.files = files;
      var pref = startQuality();
      P.q = files.filter(function (f) { return resNum(f) <= pref; })[0] || files[files.length - 1];
      P.stalls = []; P.okSecs = 0; P.userQ = false; P.downs = 0; P.upAfter = 240; P.autoQ = netAuto() && pref < (store('quality') || 720);   // بدينا بأقل من المفضلة بسبب النت الضعيف قبل
      load(P.q.videoUrl, startAt || 0);
    }).catch(function (e) {
      if (P.tok !== playTok || P.el.hidden) return;
      $('#spinner').hidden = true;
      toast(e.message || 'تعذر التشغيل', 4000);
      closePlayer();
    });
  }
  // نفتح الاتصال بسيرفر الفيديو من قبل (DNS + TLS) حتى التشغيل يبدي أسرع
  var warmed = {};
  function warmVideo(r) {
    var f = asList(r).filter(function (x) { return x && x.videoUrl; })[0]; if (!f) return;
    var m = String(host(f.videoUrl)).match(/^https?:\/\/[^\/]+/); if (!m || warmed[m[0]]) return;
    warmed[m[0]] = 1;
    var l = document.createElement('link'); l.rel = 'preconnect'; l.href = m[0]; document.head.appendChild(l);
  }
  // الويب بس: من تنفتح صفحة الفلم، المشغل نفسه يبدي يحمّل نفس الملف اللي راح يشتغل (وهو مخفي)، فلما تدوس تشغيل يكون جاهز.
  // سيرفر سينمانا ياخذ 6–9 ثواني بس حتى يرد بأول معلومات الفلم. ينلغي إذا طلعت من الصفحة.
  function prewarm(r, t) {
    if (!window.__rotated || !P.el.hidden) return;
    var files = asList(r).filter(function (f) { return f && f.videoUrl; });
    if (!files.length) return;
    files.sort(function (a, b) { return resNum(b) - resNum(a); });
    var pref = startQuality(), f = files.filter(function (x) { return resNum(x) <= pref; })[0] || files[files.length - 1];
    var url = host(f.videoUrl, vidTld());
    if (P.pre && P.pre.url === url) return;
    P.v.preload = 'auto'; P.v.src = url + (t > 5 ? '#t=' + Math.floor(t) : ''); P.v.load();
    P.pre = { url: url };
  }
  function cancelPre() {
    if (!P.pre || !P.el.hidden) return;
    P.pre = null;
    try { P.v.removeAttribute('src'); P.v.load(); } catch (e) { /* */ }
  }
  function load(url, t, keepTried) {
    var v = P.v;
    if (!keepTried) P.tried = {};
    url = host(url, P.dom || vidTld());
    var pre = P.pre; P.pre = null;
    if (pre && pre.url === url && !keepTried && v.getAttribute('src')) {   // جاهز من صفحة الفلم: لا نعيد التحميل
      P.cur = url; P.tried[url] = 1; P.loadAt = Date.now(); P.waitAt = 0; armStall();
      var go2 = function () {
        if (t > 5 && Math.abs((v.currentTime || 0) - t) > 3 && (!v.duration || t < v.duration - 10)) v.currentTime = t;
        v.play();
      };
      if (v.readyState >= 1) go2(); else v.addEventListener('loadedmetadata', function h() { v.removeEventListener('loadedmetadata', h); go2(); });
      return;
    }
    P.cur = url; P.tried[url] = 1; P.loadAt = Date.now(); P.waitAt = 0;
    v.src = url + (t > 5 ? '#t=' + Math.floor(t) : ''); v.load();
    var once = function () {
      v.removeEventListener('loadedmetadata', once);
      if (t > 5 && (!v.duration || t < v.duration - 10)) v.currentTime = t;
      v.play();
    };
    v.addEventListener('loadedmetadata', once);
  }
  function flushStats() {
    if (P.item && P.statAcc > 1) statsAdd(P.statAcc, P.item, P.show, P.meta);
    P.statAcc = 0;
  }
  function savePos() {
    flushStats();
    var v = P.v;
    if (!P.item || !v.duration) return;
    if (v.currentTime > 10 && v.currentTime < v.duration - 60) store('pos:' + P.item.nb, Math.floor(v.currentTime));
    else if (v.currentTime >= v.duration - 60) store('pos:' + P.item.nb, 1);
    if (v.currentTime > 10) cwSave(P.item, v.currentTime, v.duration, P.show);
  }
  function backMode() { var m = store('backMode'); return m || (store('backConfirm') ? 'confirm' : 'direct'); }
  function osdSecs() { return +(store('osdSecs') || 5); }
  window.__closePlayer = function () { if (!P.el.hidden) closePlayer(); };   // زر الرجوع باللمس (الويب/الأندرويد)
  function closePlayer() {
    P.tok = (P.tok || 0) + 1;   // أي طلب تشغيل معلّق ما يشتغل بعد الإغلاق
    savePos(); hideNextCard(); stopCanvas(); clearTimeout(P.cutTm); cutMask(false);
    if (lastFit === 'tvzoom') setTvAspect('16x9');
    lastFit = null;
    clearTimeout(stallT);
    P.pre = null;
    P.v.pause(); P.v.removeAttribute('src'); P.v.load();
    P.el.hidden = true; P.el.classList.remove('osd'); tvSaver(true);
    // صفحة التفاصيل نعيد رسمها (حتى يتحدث «إكمال»)، وباقي الصفحات نرجع لنفس المكان بدل ما تنرسم من الأول
    if ($('.det', view) && current) current();
    else { var lf = lastContentFocus; if (lf && view.contains(lf)) lf.focus(); else focus(firstContent()); }
  }
  function showOSD() {
    P.el.classList.add('osd');
    clearTimeout(P.osdT);
    P.osdT = setTimeout(function () { if ($('#menu').hidden && !P.v.paused) P.el.classList.remove('osd'); }, osdSecs() * 1000);
    if (!P.el.contains(document.activeElement) || !visible(document.activeElement)) focus($('#btnPlay'));
  }
  function seek(d) {
    var v = P.v; if (!v.duration) return;
    var base = P.seekTo != null && Date.now() - P.seekAt < 1500 ? P.seekTo : v.currentTime;
    var t = Math.max(0, Math.min(v.duration - 1, base + d));
    P.seekTo = t; P.seekAt = Date.now();
    v.currentTime = t;
    showOSD(); showTip(t, true);
  }
  // صور مصغّرة فوق شريط التحكم (سينمانا تعطي صور sprite كل 10 ثواني، 10×10 بكل صورة)
  function loadThumbs(nb) {
    P.thumbs = null;
    api('video_thumbnails/video_id/' + nb, 6 * 3600e3).then(function (d) {
      var l = ((d && d.videoThumbnails) || []).filter(function (x) { return x && x.sprite_url; })
        .sort(function (a, b) { return (+a.order || 0) - (+b.order || 0); });
      if (!l.length || !P.item || P.item.nb !== nb) return;
      P.thumbs = l.map(function (x) { return { url: host(x.sprite_url), h: +x.height || 680 }; });
      P.thumbs.slice(0, 2).forEach(function (x) { var im = new Image(); im.src = x.url; });
    }).catch(function () {});
  }
  var tipHideT = 0;
  function showTip(t, auto) {
    var v = P.v; if (!v.duration) return;
    var html = '';
    if (P.thumbs) {
      var idx = Math.floor(t / 10), sp = P.thumbs[Math.floor(idx / 100)];
      if (sp) {
        var k = idx % 100, col = k % 10, row = Math.floor(k / 10), S = 2;
        if ((row + 1) * 68 <= sp.h) {
          html = '<div class="th" style="background-image:url(&quot;' + sp.url.replace(/"/g, '%22') + '&quot;);background-size:' + (1200 * S) + 'px ' + (sp.h * S) + 'px;background-position:-' + (col * 120 * S) + 'px -' + (row * 68 * S) + 'px"></div>';
          var nxt = P.thumbs[Math.floor(idx / 100) + 1]; if (nxt && !nxt.pre) { nxt.pre = 1; var im = new Image(); im.src = nxt.url; }
        }
      }
    }
    tip.innerHTML = html + '<span>' + fmtTime(t) + '</span>';
    tip.classList.toggle('big', !!html);
    tip.style.left = Math.max(7, Math.min(93, t / v.duration * 100)) + '%';
    tip.hidden = false;
    clearTimeout(tipHideT);
    if (auto) tipHideT = setTimeout(function () { tip.hidden = true; }, 1600);
  }
  function togglePlay() { if (P.v.paused) P.v.play(); else P.v.pause(); showOSD(); }
  function openMenu(title, opts, onPick) {
    var m = $('#menu'); m.classList.remove('eps-menu');
    m.innerHTML = '<h3>' + esc(title) + '</h3>' + opts.map(function (o, i) {
      return '<button class="f' + (o.on ? ' on' : '') + '" data-i="' + i + '">' + o.label + (o.on ? ' ✓' : '') + '</button>';
    }).join('');
    m.hidden = false;
    $$('button', m).forEach(function (b) { b.onclick = function () { m.hidden = true; onPick(opts[+b.getAttribute('data-i')]); showOSD(); }; });
    focus($('button.on', m) || $('button', m));
  }
  function shiftSubs(d) {
    P.subShift = d === 0 ? 0 : Math.round(((P.subShift || 0) + d) * 10) / 10;
    store(P.subKey, P.subShift);
    toast('توقيت الترجمة: ' + (P.subShift > 0 ? '+' : '') + P.subShift.toFixed(1) + ' ثانية', 1500);
  }
  // ✂️ المشاهدة العائلية: محفوظة لكل حساب؛ حساب الأطفال شغّالة دائماً
  function cutOn() { return isKids() || !!store('familyCut'); }
  function cutBtn() {
    var b = $('#btnCut'); if (!b) return;
    b.hidden = !(P.cuts && P.cuts.length);
    b.textContent = '✂️ المقص: ' + (cutOn() ? 'شغّال' : 'مطفي') + ' (' + (P.cuts || []).length + ')';
  }
  function cutToggle() {
    if (isKids()) { toast('بحساب الأطفال المقص شغّال دائماً', 2500); return; }
    store('familyCut', !store('familyCut')); cutBtn();
    toast(cutOn() ? '✂️ المقص شغّال: اللقطات تنقطع وحدها' : 'المقص انطفى', 2500);
    cutCheck();
  }
  // إذا الوقت داخل لقطة مقصوصة نطفر لنهايتها (مرة وحدة لكل لقطة)، والشاشة سودة والصوت مكتوم لحد ما نطلع منها.
  // التلفزيون ممكن يوگف بعد الطفرة قبل نهاية اللقطة (أقرب keyframe) أو يرجع وقت قديم وهو بعده يطفر،
  // فما نطفر مرة ثانية لنفس اللقطة: نخليها تمشي وهي مخفية (قبل چان يعيد الطفرة بلا نهاية)
  function cutMask(on) {
    var m = $('#cutMask'), v = P.v;
    if (!m) { m = document.createElement('div'); m.id = 'cutMask'; m.style.cssText = 'position:absolute;left:0;top:0;right:0;bottom:0;background:#000;display:none'; $('#vbox').appendChild(m); }
    if (on === !!P.cutMasked) return;
    P.cutMasked = on; m.style.display = on ? 'block' : 'none'; v.style.visibility = on ? 'hidden' : '';
    if (on) { P.cutMuted = v.muted; v.muted = true; } else v.muted = !!P.cutMuted;
    cutLog(on ? 'أسود' : 'ظاهر');
  }
  // سجل المقص (آخر 60 حدث) حتى نشوفه بـ «✂️ فحص المقص» إذا بانت لقطة
  var CUTLOG = [];
  function cutLog(ev) {
    var v = P.v; CUTLOG.push((Date.now() % 1e6 / 1000).toFixed(1) + ' ' + ev + ' t=' + (v ? v.currentTime.toFixed(1) : '?') + (v && v.seeking ? ' seeking' : ''));
    if (CUTLOG.length > 60) CUTLOG.shift();
  }
  function cutCheck() {
    clearTimeout(P.cutTm);
    var v = P.v;
    if (!cutOn() || !P.cuts || !P.cuts.length) { P.cutHold = null; cutMask(false); return; }
    if (v.seeking) return;
    var t = v.currentTime, now = Date.now(), H = P.cutHold;
    // بعد الطفرة: الشاشة تبقى سودة لحد ما نتأكد الفيديو دا يمشي فعلاً بعد نهاية اللقطة
    // (التلفزيون يگول وقت الهدف قبل ما يوصله، ويعرض فريمات من أقرب keyframe داخل اللقطة)
    if (H) {
      if ((now - H.at > 2000 && (t < H.c.a - 1 || t > H.c.b + 8)) || now - H.at > (H.c.b - H.c.a) * 1000 + 20000) { P.cutHold = null; }   // المستخدم راح لمكان ثاني
      else {
        if (t >= H.c.b + 0.8 && t > H.lastT + 0.02 && now - H.at > 1200) H.ok++;
        H.lastT = t;
        if (H.ok < 3) { cutMask(true); return; }
        cutLog('خلصت اللقطة'); P.cutHold = null;
      }
    }
    for (var i = 0; i < P.cuts.length; i++) {
      var c = P.cuts[i];
      if (t >= c.a - 1.5 && t < c.b) {   // نطفر قبل ما تبدي اللقطة بثانية ونص (التلفزيون بطيء بالتحديث)
        cutMask(true);
        if (P.cutJ === c && now - P.cutJAt < 15000) return;   // طفرنا لهاي اللقطة قبل شوية: نخليها تخلص وهي مخفية
        P.cutJ = c; P.cutJAt = now; P.cutHold = { c: c, at: now, ok: 0, lastT: 1e9 };
        cutLog('طفرة ' + c.a.toFixed(1) + '→' + c.b.toFixed(1));
        v.currentTime = Math.min(c.b + 0.4, (v.duration || 1e9) - 1);
        if (now - (P.cutToast || 0) > 4000) { P.cutToast = now; toast('✂️', 900); }
        return;
      }
      if (c.a > t) { cutMask(false); if (!v.paused && c.a - t < 3) P.cutTm = setTimeout(cutCheck, Math.max(0, (c.a - 1.5 - t) * 1000 / (v.playbackRate || 1) - 60)); return; }
    }
    cutMask(false);
  }
  function skipIntro() {
    var v = P.v;
    if (P.seg) v.currentTime = P.seg.b;
    else if (P.skip && P.skip.length && v.currentTime < P.skip[0].b) v.currentTime = P.skip[0].b;
    else v.currentTime = Math.min((v.duration || 1e9) - 5, v.currentTime + 85);
    $('#skipIntro').hidden = true; P.seg = null;
    toast('تم تخطي المقدمة', 1500);
  }
  $('#skipIntro').onclick = skipIntro;
  var bar = $('#seekbar'), tip = $('#seektip');
  function barFrac(e) { var r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); }
  bar.addEventListener('click', function (e) { if (!P.v.duration) return; P.v.currentTime = barFrac(e) * P.v.duration; showOSD(); });
  bar.addEventListener('mousemove', function (e) {
    if (!P.v.duration) return;
    var f = barFrac(e); showTip(f * P.v.duration, false); showOSD();
  });
  bar.addEventListener('mouseleave', function () { tip.hidden = true; });
  // حركة مؤشر الريموت: دائماً / بس أسفل الشاشة / أبداً
  var ptr = { x: -1, y: -1, quietUntil: 0 };
  // webOS يطلق حدث لما المؤشر يختفي أو يظهر؛ نتجاهل الحركة الوهمية حوله
  document.addEventListener('keyboardStateChange', function (e) {
    var a = document.activeElement;
    /* لا نسد خانة الصوت لما الكيبورد يختفي: شاشة المايك نفسها تخفيه */
  });
  document.addEventListener('cursorStateChange', function (e) {
    ptr.quietUntil = Date.now() + 1500;
    if (e && e.detail && e.detail.visibility === false && !P.el.hidden && backMode() !== 'direct' && P.osdHiddenAt) P.el.classList.remove('osd');
  });
  P.el.addEventListener('mousemove', function (e) {
    if (P.el.hidden) return;
    var dx = Math.abs(e.clientX - ptr.x), dy = Math.abs(e.clientY - ptr.y), first = ptr.x < 0;
    ptr.x = e.clientX; ptr.y = e.clientY;
    if (first || (dx < 6 && dy < 6)) return;              // مو حركة حقيقية
    if (Date.now() < ptr.quietUntil) return;
    var m = store('ptrOsd') || 'bottom';
    if (m === 'never') return;
    if (m === 'bottom' && e.clientY < 1080 - 360 && !P.el.classList.contains('osd')) return;
    if (P.osdHiddenAt && Date.now() - P.osdHiddenAt < 2500) return;  // بعد ما تخفيه بزر الرجوع لا يرجع فوراً
    showOSD();
  });
  function showNextCard() {
    P.nextShown = true;
    var c = $('#nextCard'), n = 10;
    $('#nextLbl').textContent = P.show ? 'الحلقة التالية' : '⏭ الجزء الجاي من السلسلة';
    c.hidden = false;
    var tick = function () {
      $('#nextCount').textContent = n;
      if (n-- <= 0) { hideNextCard(); playNext(); return; }
      P.nextT = setTimeout(tick, 1000);
    };
    tick();
    focus($('#nextGo'));
  }
  function hideNextCard() { clearTimeout(P.nextT); $('#nextCard').hidden = true; }
  $('#nextGo').onclick = function () { hideNextCard(); playNext(); };
  $('#nextCancel').onclick = function () { hideNextCard(); focus($('#btnPlay')); };
  function playNext() {
    savePos();
    var n = P.next && P.next();
    if (!n) { closePlayer(); return; }
    play(n, resumePos(n.nb), P.next, P.show, P.prev, P.can);
  }
  function openEpisodes(selS) {
    var E = P.eps; if (!E) return;
    var c = E.cur(), s = selS || c.s, m = $('#menu');
    m.innerHTML = '<h3>الحلقات</h3>' + (E.seasons.length > 1 ? '<div class="m-seasons">' + E.seasons.map(function (x) {
      return '<button class="f mseason' + (x === s ? ' on' : '') + '" data-s="' + x + '">الموسم ' + x + '</button>';
    }).join('') + '</div>' : '') + '<div class="m-eps">' + E.bySeason[s].map(function (e, i) {
      var p = store('pos:' + e.nb), cls = (s === c.s && i === c.i) ? ' on' : (p ? ' seen' : '');
      return '<button class="f mep' + cls + '" data-i="' + i + '">' + esc(e.ep || i + 1) + '</button>';
    }).join('') + '</div>';
    m.classList.add('eps-menu'); m.hidden = false;
    $$('.mseason', m).forEach(function (b) { b.onclick = function () { openEpisodes(+b.getAttribute('data-s')); focus($('.mseason.on', m)); }; });
    $$('.mep', m).forEach(function (b) {
      b.onclick = function () {
        m.hidden = true; m.classList.remove('eps-menu'); savePos();
        var ep = E.go(s, +b.getAttribute('data-i'));
        play(ep, resumePos(ep.nb), P.next, P.show, P.prev, P.can);
      };
    });
    if (!selS) focus($('.mep.on', m) || $('.mep', m));
  }
  function playPrev() {
    savePos();
    var n = P.prev && P.prev();
    if (!n) { toast('هذي أول حلقة'); return; }
    play(n, resumePos(n.nb), P.next, P.show, P.prev, P.can);
  }

  // ظلال التحميل: نرسم كل جزء محمّل من الفيديو بشريط التحكم
  var bufT = 0;
  function drawBuf() {
    var v = P.v, box = $('#barBuf'); if (!box) return;
    var d = v.duration, html = '';
    if (d && isFinite(d)) {
      try {
        for (var i = 0; i < v.buffered.length; i++) {
          var a = v.buffered.start(i) / d * 100, b = v.buffered.end(i) / d * 100;
          if (b - a > 0.05) html += '<i style="left:' + a.toFixed(2) + '%;width:' + (b - a).toFixed(2) + '%"></i>';
        }
      } catch (e) {}
    }
    if (box._h !== html) { box._h = html; box.innerHTML = html; }
  }
  ['progress', 'loadedmetadata', 'seeked', 'emptied'].forEach(function (ev) { P.v.addEventListener(ev, drawBuf); });
  ['seeked', 'waiting', 'playing'].forEach(function (ev) { P.v.addEventListener(ev, function () { if (P.cutHold || P.cutMasked) cutLog(ev); }); });
  ['seeked', 'playing'].forEach(function (ev) { P.v.addEventListener(ev, cutCheck); });
  P.v.addEventListener('timeupdate', function () {
    var v = P.v;
    if (v.duration) {
      $('#barFill').style.width = (v.currentTime / v.duration * 100) + '%';
      $('#barKnob').style.left = (v.currentTime / v.duration * 100) + '%';
      var nowT = Date.now(); if (nowT - bufT > 1000) { bufT = nowT; drawBuf(); }
      if (P.next && (!P.can || P.can(1)) && v.duration - v.currentTime < 25 && v.duration > 300 && !P.nextShown && !P.v.paused) showNextCard();
      $('#tCur').textContent = fmtTime(v.currentTime); $('#tDur').textContent = fmtTime(v.duration);
    }
    var c = P.cues, t = v.currentTime - (P.subShift || 0), txt = '';
    if (!v.paused && P.lastStatT != null) { var dd = v.currentTime - P.lastStatT; if (dd > 0 && dd < 3) { P.statAcc = (P.statAcc || 0) + dd; if (P.autoQ && (P.okSecs = (P.okSecs || 0) + dd) > (P.upAfter || 240)) netUp(); } }
    P.lastStatT = v.currentTime;
    if (v.currentTime > 0) P.lastT = v.currentTime;
    cutCheck();
    var seg = null;
    var calm = !v.seeking && !P.cutMasked && !(P.cutJAt && Date.now() - P.cutJAt < 5000) && !(v.currentTime < 1 && P.lastT > 60);   // وقت الطفرة التلفزيون ممكن يگول 0 لحظة
    if (calm) for (var j = 0; j < (P.skip || []).length; j++) if (v.currentTime >= P.skip[j].a && v.currentTime < P.skip[j].b - 1) seg = P.skip[j];
    P.seg = seg;
    var sb = $('#skipIntro'); if (sb.hidden === !!seg) { sb.hidden = !seg; if (!seg && document.activeElement === sb) sb.blur(); }   // ما يتحدد وحده: OK تطلّع شريط التحكم
    for (var i = 0; i < c.length; i++) { if (c[i].a > t) break; if (t <= c[i].b) { txt = c[i].t; break; } }
    var s = $('#subs'); if (s.textContent !== txt) s.innerText = txt;
    var sec = Math.floor(v.currentTime);
    if (sec % 15 === 0 && sec !== P.lastSaveS) { P.lastSaveS = sec; savePos(); }   // مرة وحدة كل 15 ثانية (timeupdate يجي 4 مرات بالثانية)
  });
  var stallT = 0;
  // السيرفر الأذكى للفيديو: نحفظ وقت البداية لكل سيرفر (آخر 8)، ونبدي بالأسرع (إذا أسرع بـ 15% أو أكثر).
  // لحد ما يصير عدنا 3 قياسات للثاني، نجربه مرة كل 4 تشغيلات. إذا المستخدم ثبّت سيرفر من الإعدادات، نحترمه
  function vidTld() {
    if (mode() !== 'auto') return mode();
    var st = store('srvStat') || {}, a = st.com || [], b = st.cc || [], cur = tld();
    var med = function (x) { var y = x.slice().sort(function (p, q) { return p - q; }); return y[Math.floor(y.length / 2)]; };
    if (a.length < 3 || b.length < 3) {
      var need = a.length < 3 && cur !== 'com' ? 'com' : b.length < 3 && cur !== 'cc' ? 'cc' : null;
      return need && (st.n || 0) % 4 === 3 ? need : cur;
    }
    var ma = med(a), mb = med(b);
    return ma < mb * 0.85 ? 'com' : mb < ma * 0.85 ? 'cc' : cur;
  }
  function srvAdd(dom, ms) {
    if (dom !== 'com' && dom !== 'cc') return;
    var st = store('srvStat') || {};
    st[dom] = [ms].concat(st[dom] || []).slice(0, 8); st.n = (st.n || 0) + 1;
    store('srvStat', st);
  }
  function curDom() { var m = String(P.cur || '').match(/\.shabakaty\.(com|cc)/i); return m ? m[1].toLowerCase() : ''; }
  function plog(ev, extra) {
    try {
      var l = store('plog') || [], m = String(P.cur || '').match(/\.shabakaty\.(com|cc)/i);
      var o = { t: Date.now(), ev: ev, q: P.q ? resLabel(P.q) : '', dom: m ? m[1].toLowerCase() : '', title: String((P.show && P.show.title) || (P.item && P.item.title) || '').slice(0, 40), at: Math.floor(P.v.currentTime || 0) };
      for (var k in extra) o[k] = extra[k];
      l.unshift(o); store('plog', l.slice(0, 60));
    } catch (e) { /* */ }
  }
  // أول تشغيل: إذا 8 ثواني ما وصلت ولا بيانات (progress يعيد العداد) نجرب السيرفر الثاني مرة وحدة (قبل جان 20). بعدها 20 ثانية مثل قبل
  function armStall() {
    clearTimeout(stallT);
    var fast = !P.started && !P.fastTried;
    stallT = setTimeout(function () { if (P.el.hidden || !P.v.src) return; if (fast) P.fastTried = 1; recover('stall'); }, fast ? 8000 : 20000);
  }
  P.v.addEventListener('waiting', function () { $('#spinner').hidden = false; if (P.started && !P.waitAt && Date.now() - (P.seekAt || 0) > 4000) { P.waitAt = Date.now(); P.okSecs = 0; } armStall(); netStall(); });
  P.v.addEventListener('loadstart', armStall);
  P.v.addEventListener('progress', function () { if (!P.started && !P.el.hidden && P.v.src) armStall(); });   // قبل ما يبدي: ما نبدّل السيرفر إذا البيانات دا توصل (بطيء بس شغّال)
  P.v.addEventListener('playing', function () { if (!P.started && P.playAt) { plog('بداية', { ms: Date.now() - P.playAt }); if (!P.switched) srvAdd(curDom(), Date.now() - P.playAt); } if (P.waitAt) { plog('تقطيع', { ms: Date.now() - P.waitAt }); P.waitAt = 0; } P.started = true; clearTimeout(stallT); $('#spinner').hidden = true; $('#btnPlay').textContent = '⏸ إيقاف'; });
  P.v.addEventListener('pause', function () { clearTimeout(stallT); $('#btnPlay').textContent = '▶ تشغيل'; if (!P.el.hidden) showOSD(); });
  P.v.addEventListener('ended', function () { store('pos:' + (P.item && P.item.nb), 1); hideNextCard(); if (P.next) playNext(); else closePlayer(); });

  /* ---- 📶 وضع النت الضعيف: إذا التقطيع تكرر 3 مرات بدقيقتين ننزّل الجودة وحدنا، ونتذكر لساعة ---- */
  function netAuto() { return store('netAuto') !== false; }
  function startQuality() {
    var pref = store('quality') || 720, slow = store('netSlow');
    if (netAuto() && slow && Date.now() - slow.at < 3600e3) return Math.min(pref, slow.q);
    return pref;
  }
  function netStall() {
    var v = P.v, now = Date.now();
    if (!netAuto() || !P.q || P.el.hidden || v.currentTime < 2) return;
    if (now - (P.loadAt || 0) < 8000 || now - (P.seekAt || 0) < 4000) return;   // التحميل الأول والتقديم مو تقطيع
    P.stalls = (P.stalls || []).filter(function (t) { return now - t < 120000; }); P.stalls.push(now);
    if (P.stalls.length < 3) return;
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent);   // الآيفون: 360/480 القفز بيها ما يوصل، فما ننزل تحت 720
    var lower = P.files.filter(function (f) { return resNum(f) < resNum(P.q) && (!ios || resNum(f) >= 720); })[0];
    if (!lower) return;
    P.downs = (P.downs || 0) + 1; P.upAfter = 240 * Math.pow(2, P.downs - 1);   // كل ما ينزل مرة ثانية، ينتظر ضعف الوقت قبل ما يصعد (حتى ما يتأرجح)
    P.stalls = []; P.autoQ = true; P.okSecs = 0; store('netSlow', { q: resNum(lower), at: now }); plog('نت ضعيف', { to: resLabel(lower) });
    toast('📶 النت ضعيف، نزّلت الجودة لـ ' + resLabel(lower) + ' حتى ما يقطّع', 5000);
    var t = v.currentTime; P.q = lower; load(lower.videoUrl, t, true);
  }
  // الجودة ترجع وحدها: إذا نزّلناها (أو بدينا بأقل من المفضلة بسبب النت)، و4 دقايق تشغيل بدون تقطيع → نصعد درجة وحدة
  function netUp() {
    var v = P.v;
    if (!P.autoQ || !netAuto() || !P.q || P.el.hidden || v.paused) return;
    var pref = store('quality') || 720;
    var ups = P.files.filter(function (f) { return resNum(f) > resNum(P.q) && resNum(f) <= pref; });
    var up = ups[ups.length - 1];   // الملفات مرتبة من الأعلى، فالأخير = الدرجة اللي فوگها مباشرة
    P.okSecs = 0;
    if (!up) { P.autoQ = false; return; }
    if (resNum(up) >= pref) { store('netSlow', null); P.autoQ = false; } else store('netSlow', { q: resNum(up), at: Date.now() });
    plog('النت تحسّن', { to: resLabel(up) });
    toast('📶 النت تحسّن، رجّعت الجودة لـ ' + resLabel(up), 4000);
    var t = v.currentTime; P.q = up; P.stalls = []; load(up.videoUrl, t, true);
  }
  function recover(why) {
    clearTimeout(stallT);
    if (P.el.hidden || !P.q) return;
    var t = P.v.currentTime || P.lastT || 0;
    var m = String(P.cur || '').match(/\.shabakaty\.(com|cc)/i);
    if (m) {
      var o = otherTld(m[1].toLowerCase()), alt = host(P.q.videoUrl, o);
      if (!P.tried[alt]) {
        toast(why === 'stall' ? 'الفيديو واكف، جاي أجرب سيرفر .' + o : 'مشكلة بالتشغيل، جاي أجرب سيرفر .' + o);
        plog(why === 'stall' ? 'واكف' : 'تبديل', { to: '.' + o }); if (!P.started && !P.switched) srvAdd(m[1].toLowerCase(), 20000); P.switched = true; P.dom = o; if (mode() === 'auto') store('tld', o);
        load(P.q.videoUrl, t, true); return;
      }
    }
    var lower = P.files.filter(function (f) { return resNum(f) < resNum(P.q); })[0];
    if (lower) { plog(why === 'stall' ? 'واكف' : 'تبديل', { to: resLabel(lower) }); toast('جاي أجرب جودة أقل: ' + resLabel(lower)); P.q = lower; P.dom = null; load(lower.videoUrl, t, true); return; }
    $('#spinner').hidden = true;
    if (window.__report) window.__report('التشغيل فشل بكل الجودات (' + why + ')', { lastErr: store('lastErr'), nb: store('lastNb'), title: ($('#osdTitle') || {}).textContent, tld: vidTld() }, 'warning');
    toast('سيرفر الفيديو مال هذا العنوان عطلان حالياً من سينمانا نفسها. جرّب بعدين أو اختار عنوان ثاني', 7000);
  }
  P.v.addEventListener('error', function () {
    var e = P.v.error || {};
    if (!P.el.hidden) plog('خطأ', { code: e.code });
    store('lastErr', { code: e.code, msg: e.message || '', url: P.cur, q: P.q && (P.q.resolution || resNum(P.q)) });
    recover('error');
  });

  $$('.pc').forEach(function (b) {
    b.onclick = function () {
      var a = b.getAttribute('data-act');
      if (a === 'play') togglePlay();
      else if (a === 'back10') seek(-10);
      else if (a === 'fwd10') seek(10);
      else if (a === 'next') playNext();
      else if (a === 'prev') playPrev();
      else if (a === 'eps') openEpisodes();
      else if (a === 'skip') skipIntro();
      else if (a === 'cut') cutToggle();
      else if (a === 'fit') {
        var curF = store('fit') || 'contain';
        openMenu('حجم الصورة', FITS.map(function (f) { return { label: f[1], v: f[0], on: f[0] === curF }; }), function (o) {
          store('fit', o.v); applyLook();
          toast('حجم الصورة: ' + o.label, 1500);
        });
      } else if (a === 'speed') {
        var r = P.v.playbackRate;
        openMenu('سرعة التشغيل', [0.75, 1, 1.25, 1.5].map(function (x) { return { label: x === 1 ? 'عادي' : x + 'x', v: x, on: x === r }; }), function (o) { P.v.playbackRate = o.v; });
      }
      else if (a === 'quality') {
        openMenu('الجودة', P.files.map(function (f) { return { label: resLabel(f), f: f, on: f === P.q }; }),
          function (o) { var t = P.v.currentTime; P.q = o.f; P.userQ = true; P.autoQ = false; store('netSlow', null); store('quality', resNum(o.f)); load(o.f.videoUrl, t); });
      } else if (a === 'server') {
        var curT = (String(P.cur || '').match(/\.shabakaty\.(com|cc)/i) || [0, tld()])[1].toLowerCase();
        openMenu('السيرفر', [{ label: '.com', t: 'com', on: curT === 'com' }, { label: '.cc', t: 'cc', on: curT === 'cc' }],
          function (o) { if (o.t === curT) return; var tt = P.v.currentTime; P.dom = o.t; if (mode() === 'auto') store('tld', o.t); load(P.q.videoUrl, tt); });
      } else if (a === 'subs') {
        var opts = [{ label: '🌐 دوّر ترجمة من الإنترنت', online: 1 }].concat(P.subs.length ? [{ label: 'بدون ترجمة', s: null, on: !P.sub }] : [{ label: 'ماكو ترجمة من سينمانا', s: null, on: true }]).concat(P.subs.map(function (s) {
          return { label: esc(s.label) + ' <bdi dir="ltr">(' + s.ext + ')</bdi>', s: s, on: s === P.sub };
        }));
        var curS = store('subSize') || '48';
        opts = opts.concat(SUB_SIZES.map(function (z) { return { label: 'حجم الخط: ' + z[1], size: z[0], on: z[0] === curS }; }))
          .concat([{ label: store('subBg') ? 'خلفية الترجمة: مفعّلة' : 'خلفية الترجمة: بدون', bg: 1 }])
          .concat(P.subs.length ? [{ label: '⏪ الترجمة تطلع أبكر بنص ثانية', shift: -0.5 }, { label: '⏩ الترجمة تطلع أبطأ بنص ثانية', shift: 0.5 },
            { label: 'توقيت الترجمة: ' + (P.subShift > 0 ? '+' : '') + (P.subShift || 0).toFixed(1) + ' ث (تصفير)', shift: 0 }] : []);
        openMenu('الترجمة', opts, function (o) {
          if (o.online) { openOnlineSubs(); return; }
          if (o.size) { store('subSize', o.size); applyLook(); return; }
          if (o.bg) { store('subBg', !store('subBg')); applyLook(); return; }
          if (o.shift !== undefined) { shiftSubs(o.shift); setTimeout(function () { $('#btnS').click(); focus($$('#menu button')[o.shift < 0 ? opts.length - 3 : o.shift > 0 ? opts.length - 2 : opts.length - 1]); }, 0); return; }
          setSub(o.s); P.userSub = true;
          if (P.item) osuOn(P.item.nb, o.s && o.s.url);
          if (P.item && (speaksArabic(P.item) || (P.show && speaksArabic(P.show)))) store('subOn:' + (P.item.root || P.item.nb), !!o.s || null);   // يخص هالعمل بس
          else store('subOff', !o.s);
        });
      }
    };
  });

  /* ================= keys ================= */
  function onKey(e) {
    keyAt = Date.now();
    var k = e.keyCode, inPlayer = !P.el.hidden, act = document.activeElement;
    var isBack = k === KEY.BACK || k === KEY.TBACK || k === KEY.ESC || (k === KEY.BKSP && (!act || act.tagName !== 'INPUT') && !(view._typing && $('.kb', view)));

    // webOS يبعث أزرار وهمية لما مؤشر الريموت يظهر أو يختفي (1536/1537) — نتجاهلها
    if (k === 1536 || k === 1537 || k === 0 || k === 229) return;
    // ماسك السهم: حركة وحدة كل ~70ms حتى الأوامر ما تتراكم وتعلك الشاشة
    if (e.repeat && !inPlayer && k >= 37 && k <= 40) {
      var now = Date.now(); if (now - (window.__lastMove || 0) < 70) { e.preventDefault(); return; }
      window.__lastMove = now;
    }
    if (saverOn) { e.preventDefault(); stopSaver(k === KEY.ENTER); return; }
    armSaver();
    if (inPlayer) {
      var osd = P.el.classList.contains('osd');
      if (isBack) {
        e.preventDefault();
        if (!$('#nextCard').hidden) { hideNextCard(); focus($('#btnPlay')); }
        else if (!$('#menu').hidden) { $('#menu').hidden = true; showOSD(); }
        else if (backMode() === 'osd' && osd) { clearTimeout(P.osdT); P.el.classList.remove('osd'); P.osdHiddenAt = Date.now(); }
        else if (backMode() === 'confirm') {
          var t = Date.now();
          if (t - (P.lastBack || 0) < 2500) closePlayer();
          else { P.lastBack = t; toast('اضغط رجوع مرة ثانية للخروج من الفيديو', 2500); }
        }
        else closePlayer();
        return;
      }
      if (k === KEY.PLAY) { P.v.play(); showOSD(); return; }
      if (k === KEY.PAUSE) { P.v.pause(); return; }
      if (k === KEY.PLAYPAUSE) { togglePlay(); return; }
      if (k === KEY.STOP) { closePlayer(); return; }
      if (k === KEY.FF) { seek(30); return; }
      if (k === KEY.RW) { seek(-30); return; }
      if (k === 405) { shiftSubs(-0.5); return; }   // الزر الأصفر
      if (k === 406) { shiftSubs(0.5); return; }    // الزر الأزرق
      if (act === bar && (k === KEY.LEFT || k === KEY.RIGHT)) { e.preventDefault(); seek(k === KEY.RIGHT ? 10 : -10); return; }
      if (!osd && $('#menu').hidden) {
        e.preventDefault();
        if (k === KEY.ENTER && !$('#skipIntro').hidden && document.activeElement === $('#skipIntro')) { skipIntro(); return; }
        if (k === KEY.DOWN && !$('#skipIntro').hidden && document.activeElement !== $('#skipIntro')) { $('#skipIntro').focus(); return; }   // تحت = تروح لزر تخطي المقدمة
        if (k === KEY.RIGHT) seek(10);
        else if (k === KEY.LEFT) seek(-10);
        else if (k === KEY.ENTER) togglePlay();
        else if (k === KEY.UP || k === KEY.DOWN) showOSD();
        return;
      }
      if ([KEY.LEFT, KEY.RIGHT, KEY.UP, KEY.DOWN, KEY.ENTER].indexOf(k) >= 0) showOSD();
    }

    if (!$('#trailer').hidden) { if (isBack) { e.preventDefault(); closeTrailer(); } return; }
    if (!$('#pick').hidden && isBack) { e.preventDefault(); $('#pick')._close(); return; }
    if (k === KEY.BKSP && !inPlayer && view._typing && $('.kb', view) && !(act && act.id === 'vin')) { e.preventDefault(); var d = $('.kb .key[data-a="del"]', view); if (d) d.click(); return; }
    if (!isBack && !inPlayer && view._typing && $('.kb', view) && !(act && act.id === 'vin') && view._typing(e)) { e.preventDefault(); return; }
    if (isBack) {
      e.preventDefault();
      if (act && act.id === 'vin' && view._micOff) { view._micOff(); return; }
      if (act && act.tagName === 'INPUT') { act.blur(); return; }
      if (side.contains(act)) { focus(lastContentFocus || firstContent()); return; }
      if (back()) return;
      var now = Date.now();
      if (now - lastBack < 2000) { appExit(); return; }
      lastBack = now; toast('اضغط رجوع مرة ثانية للخروج');
      return;
    }
    if (act && act.tagName === 'INPUT' && (k === KEY.LEFT || k === KEY.RIGHT)) return;
    if (act && act.id === 'vin' && !isBack) return;   // خلي كيبورد التلفزيون والمايك يشتغلون
    var dir = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' }[k];
    if (dir) { e.preventDefault(); move(dir); return; }
    if (k === KEY.ENTER && act && act.tagName === 'BUTTON') { e.preventDefault(); act.click(); }
  }
  document.addEventListener('keydown', onKey);

  // عجلة الماجك ريموت: تمرير القوائم
  document.addEventListener('wheel', function (e) {
    var dy = e.deltaY || 0, dx = e.deltaX || 0;
    if (!P.el.hidden) { if (!$('#menu').hidden) { var mm = $('.m-eps', $('#menu')); if (mm) mm.scrollTop += dy; } return; }
    var pk = $('#pick'); if (!pk.hidden) { var pl = $('.pick-list', pk); if (pl) pl.scrollTop += dy; e.preventDefault(); return; }
    var mn = e.target.closest && e.target.closest('#side'); if (mn) { $('#menu-nav').scrollTop += dy; e.preventDefault(); return; }   // العجلة فوق القائمة الجانبية تمررها هي
    var row = e.target.closest && e.target.closest('.cards, .frow .chips, .m-seasons');
    if (row && Math.abs(dx) > Math.abs(dy)) { if (TVX && row.classList.contains('cards')) slideTo(row, slideX(row) - dx); else row.scrollLeft += dx; e.preventDefault(); return; }
    if (row && e.shiftKey) { if (TVX && row.classList.contains('cards')) slideTo(row, slideX(row) + dy); else row.scrollLeft -= dy; e.preventDefault(); return; }
    view.scrollTop += dy * 1.6;
    var g = $('.grid', view);
    if (g && g._more && view.scrollTop + view.clientHeight > view.scrollHeight - 400) g._more();
    e.preventDefault();
  }, { passive: false });
  // مؤشر الماجك ريموت على طرف القائمة الجانبية (فوگ أو جوه): تتمرر وحدها، وتوگف من يطلع المؤشر من الطرف
  (function () {
    var nav = $('#menu-nav'), sp = 0, tm = 0;
    if (!nav) return;
    var tick = function () { if (!sp) { tm = 0; return; } nav.scrollTop += sp; tm = setTimeout(tick, 30); };
    var setSp = function (v) { sp = v; if (sp && !tm) tick(); };
    $('#side').addEventListener('mousemove', function (e) {
      var r = nav.getBoundingClientRect(), edge = 110;
      if (nav.scrollHeight <= nav.clientHeight + 2) return setSp(0);
      setSp(e.clientY > r.bottom - edge ? 14 : e.clientY < r.top + edge && nav.scrollTop > 0 ? -14 : 0);
    });
    $('#side').addEventListener('mouseleave', function () { setSp(0); });
    document.addEventListener('keydown', function () { setSp(0); }, true);
  })();
  document.addEventListener('mouseover', function (e) {
    var t = e.target.closest && e.target.closest('.f');
    if (t && document.activeElement !== t) t.focus();
  });
  $$('.nav').forEach(function (t) { t.onclick = function () { openTab(t.getAttribute('data-tab')); }; });
  document.addEventListener('webOSRelaunch', function () { if (!P.el.hidden) closePlayer(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden && tmSaveT) { clearTimeout(tmSaveT); tmSaveT = 0; try { store('tmMatch', tmMatches()); } catch (e) { /* */ } }
    if (document.hidden && !P.el.hidden) { savePos(); P.v.pause(); } });

  // شاشة البداية: تبقى 2.7 ثانية أقل شي (حتى تبين الحركة وكتابة «تصميم منتظر & Claude») وأكثر شي 3.2، أو بأي زر
  (function () {
    var sp = $('#splash'); if (!sp) return;
    if (store('noSplash')) { sp.remove(); return; }
    var gone = false;
    var end = function () {
      if (gone) return; gone = true;
      sp.classList.add('out');
      setTimeout(function () { if (sp.parentNode) sp.parentNode.removeChild(sp); }, 650);
      document.removeEventListener('keydown', skip, true);
    };
    var skip = function (e) { if (e.keyCode === 1536 || e.keyCode === 1537) return; e.stopPropagation(); e.preventDefault(); end(); };
    document.addEventListener('keydown', skip, true);
    var t0 = Date.now();
    window.__homeReady = function () { window.__homeReady = null; setTimeout(end, Math.max(0, 2700 - (Date.now() - t0))); };
    setTimeout(end, 3200);
  })();
  document.addEventListener('click', function () { if (saverOn) stopSaver(false); else armSaver(); }, true);
  document.addEventListener('wheel', function () { if (saverOn) stopSaver(false); else armSaver(); }, true);
  armSaver();
  seasonLook(); setInterval(seasonLook, 6 * 3600e3);
  applyProfile();
  openTab(profiles().length > 1 ? 'who' : 'home');
  ['nightMode', 'nightFail'].forEach(function (k) { localStorage.removeItem(k); });
  (function () {
    var ra = store('resumeAfter'); if (!ra) return;
    store('resumeAfter', null);
    if (profiles().length <= 1) setTimeout(function () { openDetails(ra.nb, ra.series); }, 300);
  })();
  // إذا نزلت للصفوف، نوقف معاينة الواجهة
  var lzT = 0; view.addEventListener('scroll', function () { if (TVX && !lzT) lzT = setTimeout(function () { lzT = 0; lazyIdle(); }, 200); });
  view.addEventListener('scroll', function () { if (PV.el && view.scrollTop > 380 && $('#heroVid') && $('#heroVid').contains(PV.el)) stopPreview(); });
  if (!TIZEN) setTimeout(devAuto, 4500);
  setTimeout(checkNewEpisodes, 8000);
  setInterval(function () { if (ramadanNow()) checkNewEpisodes(); }, 2 * 3600e3);   // برمضان نفحص الحلقات الجديدة كل ساعتين
  if (ramadanNow()) { var rn = $('.nav[data-tab="ramadan"]'); if (rn) rn.hidden = false; }
})();
