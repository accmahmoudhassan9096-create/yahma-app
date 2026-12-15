/* ===== modules/proactive-alerts.js — تنبيهات قبل الموعد =====
   بناءً على قواعد المنصة نفسها:
     • الرخصة/الكارت منتهي أو خلال 30 / 60 / 90 يوم → تنبيه
     • الرخصة خلال 90 يوم = السيارة «تحتاج فحص» (القاعدة الجديدة)
     • سيارة في أي مرحلة دفع = تم الفحص → مفيش تنبيه فحص عليها

   كل تنبيه له معرّف (سيارة + نوع + نطاق). لما السيارة تنتقل من
   نطاق 90 لـ 60 لـ 30 بيظهر تنبيه جديد — يعني «بكرا وبعده» شغّال
   من غير تكرار لنفس التنبيه في نفس النطاق.

   الملف مش بيلمس DOM وقت التحميل — كل حاجة جوّه الدوال، عشان
   يشتغل في اختبارات node والـmodule graph من غير متصفح. */
(function (global) {
  'use strict';

  var KEY = 'yahma-proactive-alerts-v1';
  var CAP = 2000;
  var BUCKETS = [30, 60, 90]; // الأقرب أولاً — 20 يوم يبقى d30 مش d90
  var lastAlerts = [];

  function todayIso(d) {
    var x = d ? new Date(d) : new Date();
    if (isNaN(x.getTime())) x = new Date();
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }

  function readState() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(KEY);
      var s = raw ? JSON.parse(raw) : null;
      return s && typeof s === 'object' ? s : { date: '', sent: {} };
    } catch (_) { return { date: '', sent: {} }; }
  }

  function writeState(s) {
    try {
      var ids = Object.keys(s.sent || {});
      if (ids.length > CAP) {
        ids.sort(function (a, b) { return String(s.sent[a]).localeCompare(String(s.sent[b])); });
        var keep = {};
        ids.slice(ids.length - CAP).forEach(function (k) { keep[k] = s.sent[k]; });
        s.sent = keep;
      }
      if (global.localStorage) global.localStorage.setItem(KEY, JSON.stringify(s));
    } catch (_) {}
  }

  /* مراحل الدفع: كاش خفيف 400ms — الدالة بتتندى لكل سيارة. */
  var _payCache = { at: 0, ids: null };
  function payIds() {
    var now = Date.now();
    if (_payCache.ids && (now - _payCache.at) < 400) return _payCache.ids;
    var ids = new Set();
    try {
      var P = global.YahmaPayments;
      if (P && typeof P.localAll === 'function') {
        P.localAll().forEach(function (p) { if (p) ids.add(String(p.carId)); });
      } else {
        ['loadInspectionPayments', 'loadPaidInspections', 'loadRenewedInspections'].forEach(function (name) {
          if (typeof global[name] !== 'function') return;
          try { global[name]().forEach(function (p) { if (p) ids.add(String(p.carId)); }); } catch (_) {}
        });
      }
    } catch (_) {}
    _payCache = { at: now, ids: ids };
    return ids;
  }

  function bucketOf(days) {
    if (days === null || days === undefined) return '';
    if (days < 0) return 'expired';
    for (var i = 0; i < BUCKETS.length; i++) if (days <= BUCKETS[i]) return 'd' + BUCKETS[i];
    return '';
  }

  var BUCKET_LABEL = {
    expired: 'منتهي', d30: 'خلال 30 يوم', d60: 'خلال 60 يوم', d90: 'خلال 90 يوم'
  };

  function addAlert(out, c, type, days, bucket) {
    if (!bucket) return;
    var insp = false;
    try {
      insp = type === 'license' && typeof global.inspectionDisplayStatus === 'function'
        && global.inspectionDisplayStatus(c).level !== 'green';
    } catch (_) {}
    out.push({
      id: String(c.id) + '-' + type + '-' + bucket,
      type: type,
      bucket: bucket,
      carId: String(c.id),
      plate: c.plate || '—',
      branch: c.branch || '—',
      days: days,
      label: BUCKET_LABEL[bucket] || bucket,
      inspection: insp
    });
  }

  function build(cars) {
    var out = [];
    var paying = payIds();
    (Array.isArray(cars) ? cars : []).forEach(function (c) {
      if (!c || !c.id || paying.has(String(c.id))) return;
      try {
        var lic = typeof global.dateStatus === 'function' ? global.dateStatus(c.licenseExpiry) : null;
        if (lic && lic.days !== null) addAlert(out, c, 'license', lic.days, bucketOf(lic.days));
        var card = typeof global.dateStatus === 'function' ? global.dateStatus(c.cardExpiry) : null;
        if (card && card.days !== null) addAlert(out, c, 'card', card.days, bucketOf(card.days));
      } catch (_) {}
    });
    var rank = { expired: 0, d30: 1, d60: 2, d90: 3 };
    out.sort(function (a, b) {
      return (rank[a.bucket] - rank[b.bucket]) || String(a.branch).localeCompare(String(b.branch), 'ar');
    });
    return out;
  }

  function due(cars) {
    var s = readState();
    return build(cars).filter(function (a) { return !s.sent[a.id]; });
  }

  function mark(alerts) {
    var s = readState();
    var day = todayIso();
    (Array.isArray(alerts) ? alerts : []).forEach(function (a) { s.sent[a.id] = day; });
    s.date = day;
    writeState(s);
    return s;
  }

  function text(alerts, title) {
    var list = (Array.isArray(alerts) ? alerts : []).slice(0, 70);
    var date = typeof global.fmtDate === 'function' ? global.fmtDate(new Date()) : todayIso();
    var lines = [
      '🔔 يهماء — ' + (title || 'تنبيهات قبل الموعد'),
      'التاريخ: ' + date,
      'العدد: *' + (Array.isArray(alerts) ? alerts.length : 0) + '* تنبيه',
      '————————————'
    ];
    if (!list.length) lines.push('✅ لا توجد تنبيهات حالياً.');
    list.forEach(function (a, i) {
      lines.push((i + 1) + ') ' + (a.plate || '—') + ' — ' + (a.branch || '—'));
      lines.push('   ' + (a.type === 'card' ? 'كارت' : 'رخصة') + ': ' + a.label + (a.inspection ? ' · فحص مطلوب' : ''));
    });
    if (Array.isArray(alerts) && alerts.length > list.length) {
      lines.push('… و' + (alerts.length - list.length) + ' تنبيه آخر — افتح المنصة للقائمة الكاملة.');
    }
    lines.push('————————————', 'مرسل من نظام إدارة الأسطول — يهماء');
    return lines.join('\n');
  }

  function mount() {
    var slot = global.document && global.document.getElementById('pa-slot');
    if (!slot || slot._paMounted) return;
    slot._paMounted = true;
    slot.innerHTML =
      '<button class="btn tb-icon pa-btn" id="pa-btn" type="button" title="تنبيهات قبل الموعد" aria-label="تنبيهات قبل الموعد" style="position:relative;color:#B45309;background:#FBF3E6;border:1px solid #E6CBA0">' +
        '<span aria-hidden="true">🔔</span><span id="pa-badge" style="display:none;position:absolute;top:-4px;left:-5px;min-width:17px;height:17px;line-height:17px;border-radius:999px;background:#D97706;color:#fff;font-size:10px;font-weight:800;text-align:center;padding:0 3px"></span>' +
      '</button>' +
      '<div id="pa-modal" class="overlay" style="display:none;position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.45);align-items:center;justify-content:center;padding:18px">' +
        '<div style="width:min(680px,100%);max-height:82vh;overflow:auto;background:#fff;border-radius:16px;padding:20px;box-shadow:0 18px 60px rgba(0,0,0,.2)">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px">' +
            '<h3 style="margin:0;font-size:17px">🔔 التنبيهات قبل الموعد</h3>' +
            '<button type="button" id="pa-close" style="border:0;background:none;font-size:20px;cursor:pointer">✕</button>' +
          '</div>' +
          '<div id="pa-list" style="font-size:13px"></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">' +
            '<button type="button" id="pa-wa" class="btn btn-primary btn-small">💬 إرسال على واتساب</button>' +
            '<button type="button" id="pa-copy" class="btn btn-ghost btn-small">📋 نسخ النص</button>' +
            '<button type="button" id="pa-read" class="btn btn-ghost btn-small">✓ تحديد كمقروء</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    global.document.getElementById('pa-btn').addEventListener('click', openPanel);
    global.document.getElementById('pa-close').addEventListener('click', function () {
      global.document.getElementById('pa-modal').style.display = 'none';
    });
    global.document.getElementById('pa-wa').addEventListener('click', function () {
      if (typeof global.shareOnWhatsApp === 'function') global.shareOnWhatsApp(text(lastAlerts));
    });
    global.document.getElementById('pa-copy').addEventListener('click', function () {
      var value = text(lastAlerts);
      try {
        if (global.navigator && global.navigator.clipboard) global.navigator.clipboard.writeText(value);
        else {
          var ta = global.document.createElement('textarea');
          ta.value = value; global.document.body.appendChild(ta); ta.select();
          global.document.execCommand('copy'); global.document.body.removeChild(ta);
        }
      } catch (_) {}
    });
    global.document.getElementById('pa-read').addEventListener('click', function () {
      mark(lastAlerts);
      lastAlerts = [];
      updateBadge(0);
      global.document.getElementById('pa-list').innerHTML = '✅ ما فيش تنبيهات جديدة.';
      global.document.getElementById('pa-modal').style.display = 'none';
    });
  }

  function updateBadge(n) {
    var badge = global.document && global.document.getElementById('pa-badge');
    if (!badge) return;
    badge.textContent = String(n);
    badge.style.display = n ? 'block' : 'none';
  }

  function openPanel() {
    mount();
    if (!global.document) return;
    var list = global.document.getElementById('pa-list');
    if (!list) return;
    if (!lastAlerts.length) lastAlerts = build(typeof global.fleet === 'undefined' ? [] : global.fleet);
    var groups = {};
    lastAlerts.forEach(function (a) { groups[a.type] = (groups[a.type] || 0) + 1; });
    var head = Object.keys(groups).map(function (k) {
      return (k === 'card' ? '🪪 كارت' : '📄 رخصة') + ': ' + groups[k];
    }).join(' · ') || 'لا توجد تنبيهات';
    list.innerHTML = '<p style="margin:0 0 10px;color:#9A5B12;font-weight:700">' + head + '</p>' +
      (lastAlerts.length ? lastAlerts.slice(0, 120).map(function (a) {
        return '<div style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid #EDF0F5">' +
          '<span>' + (a.plate || '—') + ' <span style="color:#718096">· ' + (a.branch || '—') + '</span></span>' +
          '<span style="color:' + (a.bucket === 'expired' ? '#B91C1C' : '#B45309') + ';font-weight:700">' +
            (a.type === 'card' ? 'كارت' : 'رخصة') + ' ' + a.label + (a.inspection ? ' · فحص' : '') +
          '</span></div>';
      }).join('') : '<div class="empty">كل حاجة سارية ✅</div>');
    global.document.getElementById('pa-modal').style.display = 'flex';
  }

  /* بنادى منه بعد تحميل البيانات وتفتح القفل — مرة لكل دخول، والـdedup
     بيمنع تكرار نفس التنبيه في نفس النطاق. */
  function runOnce(cars) {
    var list = build(cars);
    var fresh = due(cars);
    lastAlerts = list;
    try { mount(); } catch (_) {}
    updateBadge(list.length);
    if (fresh.length) mark(fresh);
    return fresh;
  }

  /* ===== تنبيه الفحص الأحمر عند الدخول =====
     عدد السيارات اللي محتاجة فحص في نطاق المستخدم (الأسطول بيتفلتر
     بالفرع قبل كده). inspectionDisplayStatus(car) بترجع أخضر لو
     الرخصة سارية أو السيارة في مرحلة دفع. */
  function needsInspectionCount(cars) {
    return (Array.isArray(cars) ? cars : []).filter(function (c) {
      try { return c && c.id && global.inspectionDisplayStatus(c).level !== 'green'; }
      catch (_) { return false; }
    }).length;
  }

  function showInspectionAlert(cars) {
    var n = needsInspectionCount(cars);
    if (!n || !global.document || !global.document.body) return n;
    /* مرة واحدة لكل جلسة دخول — مش مع كل تنقل بين التبويبات */
    var key = 'yahma-insp-alert-' + todayIso();
    try {
      if (global.sessionStorage && global.sessionStorage.getItem(key)) return n;
      if (global.sessionStorage) global.sessionStorage.setItem(key, '1');
    } catch (_) {}
    if (global.document.getElementById('pa-insp-alert')) return n;
    var overlay = global.document.createElement('div');
    overlay.id = 'pa-insp-alert';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:18px;direction:rtl';
    overlay.innerHTML =
      '<style>@keyframes paRedPulse{0%,100%{box-shadow:0 0 0 5px rgba(220,38,38,.16),0 0 14px 3px rgba(220,38,38,.5)}50%{box-shadow:0 0 0 9px rgba(220,38,38,.10),0 0 22px 7px rgba(220,38,38,.75)}}</style>' +
      '<div style="width:min(540px,100%);background:#fff;border:2px solid #DC2626;border-radius:18px;padding:22px;box-shadow:0 20px 60px rgba(220,38,38,.28);text-align:right;font-family:inherit">' +
        '<div style="display:flex;align-items:center;gap:11px;margin-bottom:12px">' +
          '<span aria-hidden="true" style="width:14px;height:14px;border-radius:999px;background:#DC2626;display:inline-block;animation:paRedPulse 1.6s ease-in-out infinite"></span>' +
          '<strong style="font-size:17px;color:#B91C1C">تنبيه فحص السيارات</strong>' +
        '</div>' +
        '<p style="margin:0 0 10px;font-size:15px;color:#111827">عندك <b style="color:#B91C1C;font-size:21px">' + n + '</b> سيارة محتاجة فحص.</p>' +
        '<p style="margin:0 0 16px;font-size:13px;color:#7F1D1D;background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:10px 12px;line-height:1.9">تأخير فحص السيارة يؤدي إلى إلغاء بطاقة التشغيل، وهي مسؤولية مشرف الفرع.</p>' +
        '<div style="display:flex;gap:8px;justify-content:flex-start;flex-wrap:wrap">' +
          '<button type="button" id="pa-insp-go" class="btn btn-primary btn-small">الذهاب لتبويب الفحص</button>' +
          '<button type="button" id="pa-insp-close" class="btn btn-ghost btn-small">إغلاق</button>' +
        '</div>' +
      '</div>';
    global.document.body.appendChild(overlay);
    global.document.getElementById('pa-insp-close').addEventListener('click', function () { overlay.remove(); });
    global.document.getElementById('pa-insp-go').addEventListener('click', function () {
      overlay.remove();
      try {
        var nav = global.document.querySelector('.nav-item[data-tab="renewals"]');
        if (nav) nav.click();
        else if (typeof global.goTabFromRouter === 'function') global.goTabFromRouter('renewals');
      } catch (_) {}
    });
    return n;
  }

  var api = {
    build: build,
    due: due,
    mark: mark,
    text: text,
    runOnce: runOnce,
    openPanel: openPanel,
    needsInspectionCount: needsInspectionCount,
    showInspectionAlert: showInspectionAlert
  };
  global.YahmaProactiveAlerts = api;
})(typeof window !== 'undefined' ? window : this);
