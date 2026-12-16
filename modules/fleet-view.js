/*
 * modules/fleet-view.js — عرض الأسطول والفلترة والجدولة
 *
 * render, renderFleet، وكل ما يلمس الـDOM في تبويب الأسطول.
 * تستورد readinessStats / uniqueFieldValues / optionList من window.YahmaFleetCore.
 * تُصدر render كـ window.YahmaFleetView.render.
 */
(function (global) {
  'use strict';

  let globalSearchValue = '';

  function findDuplicateCars(list) {
    const cars = Array.isArray(list) ? list : [];
    const normPlate = typeof normalizePlateKey === 'function'
      ? normalizePlateKey
      : (p => String(p || '').replace(/\s+/g, '').toLowerCase());

    const plateGroups = new Map();
    const serialGroups = new Map();

    cars.forEach(c => {
      const pKey = normPlate(c.plate);
      if (pKey) {
        if (!plateGroups.has(pKey)) plateGroups.set(pKey, []);
        plateGroups.get(pKey).push(c);
      }

      const sKey = String(c.serial || '').trim().toLowerCase();
      const isPlaceholder = !sKey || sKey === '0' || sKey === 'بدون' || sKey === 'لا يوجد' || sKey === '-';
      if (!isPlaceholder) {
        if (!serialGroups.has(sKey)) serialGroups.set(sKey, []);
        serialGroups.get(sKey).push(c);
      }
    });

    const processedIds = new Set();
    const clusters = [];

    plateGroups.forEach((group, pKey) => {
      if (group.length > 1) {
        clusters.push({ type: 'plate', key: group[0].plate || pKey, cars: group });
        group.forEach(c => processedIds.add(String(c.id)));
      }
    });

    serialGroups.forEach((group, sKey) => {
      const unclustered = group.filter(c => !processedIds.has(String(c.id)));
      if (unclustered.length > 1) {
        clusters.push({ type: 'serial', key: 'شاسيه: ' + (unclustered[0].serial || sKey), cars: unclustered });
        unclustered.forEach(c => processedIds.add(String(c.id)));
      }
    });

    let totalDupsCount = 0;
    const plan = [];

    clusters.forEach(cl => {
      const scored = cl.cars.map(c => {
        let score = 0;
        ['plate', 'brand', 'type', 'model', 'year', 'serial', 'cardNumber', 'branch', 'carStatus',
          'inspectionStatus', 'licenseExpiry', 'insuranceStatus', 'owner', 'odometer', 'notes', 'accountNo', 'companyName'].forEach(f => {
          if (c[f] !== undefined && c[f] !== null && String(c[f]).trim() !== '') score += 10;
        });
        if (c.updatedAt) score += 5;
        return { car: c, score, id: String(c.id) };
      });

      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return String(b.car.updatedAt || '').localeCompare(String(a.car.updatedAt || ''));
      });

      const keeper = scored[0].car;
      const duplicates = scored.slice(1).map(s => s.car);
      totalDupsCount += duplicates.length;
      plan.push({ keeper, duplicates, key: cl.key, type: cl.type });
    });

    return { clusters, totalDupsCount, plan };
  }

  global.yahmaFindDuplicates = findDuplicateCars;

  function render(content, cars) {
    renderFleet(content, cars);
  }

  function renderFleet(content, cars){
    content = content || document.getElementById('content');
    if (!content) return;
    /* الشريط نفسه ≠ زر الحذف. كان الاتنين نفس الشرط. */
    const canBulk=(typeof window.YahmaPerms==='object') ? window.YahmaPerms.canBulk() : !(typeof currentRole!=='undefined'&&currentRole==='view');
    /* الحذف للمدير بس — مطابق لـ yahma_is_admin() في القاعدة. */
    const canDelete=(typeof window.YahmaPerms==='object') ? window.YahmaPerms.canDelete() : currentRole==='admin';
    const fleet = Array.isArray(cars) ? cars : (typeof window.fleet !== 'undefined' && Array.isArray(window.fleet) ? window.fleet : []);
  document.getElementById('topbar-title').textContent='إدارة الأسطول';
  document.getElementById('topbar-sub').textContent = fleet.length + ' سيارة — إدارة الجاهزية للتأجير';
  const fleetStats=readinessStats();
  const fleetAttention=Math.max(0, fleetStats.total-fleetStats.ready-fleetStats.out);

  const uniq=(field)=>{
    const map=new Map(); // normalized -> display
    fleet.forEach(c=>{
      const raw=String(c[field]??'').trim();
      if(!raw) return;
      const canon=(field==='brand'&&typeof canonicalBrand==='function')?canonicalBrand(raw):raw;
      const key=canon.replace(/[يى]/g,'ي').replace(/أ|إ|آ/g,'ا');
      if(!map.has(key)) map.set(key, canon);
    });
    return [...map.values()].sort((a,b)=>a.localeCompare(b,'ar',{numeric:true}));
  };
  const optionList=(items,placeholder)=>`<option value="">${placeholder}</option>${items.map(x=>`<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join('')}`;
  
  /* شاشة تحميل مؤقتة إذا كانت البيانات فارغة أو أول تحميل */
  if(!fleet.length){
    content.innerHTML=`
      <div class="fleet-summary-strip" aria-label="ملخص حالة الأسطول">
        <button type="button" class="fleet-summary-card total" data-fleet-quick="all"><span class="fleet-summary-icon">🚗</span><span><b>0</b><small>إجمالي السيارات</small></span></button>
        <button type="button" class="fleet-summary-card ready" data-fleet-quick="ready"><span class="fleet-summary-icon">✓</span><span><b>0</b><small>جاهزة للتأجير</small></span></button>
        <button type="button" class="fleet-summary-card attention" data-fleet-quick="not_ready"><span class="fleet-summary-icon">!</span><span><b>0</b><small>تحتاج إجراء</small></span></button>
        <button type="button" class="fleet-summary-card out" data-fleet-quick="out"><span class="fleet-summary-icon">×</span><span><b>0</b><small>خارج الخدمة</small></span></button>
      </div>
      <div class="fleet-tools-head">
        <button class="btn btn-ghost" id="fleet-back-branches" type="button" title="رجوع لدليل الفروع" style="display:none">→ رجوع للفروع</button>
        <div class="fleet-search-wrap"><span>⌕</span><input id="fleet-search" aria-label="بحث في الأسطول" placeholder="ابحث برقم اللوحة، الماركة، النوع، الموديل، الشاسيه، المالك أو الفرع..."></div>
        <div class="view-toggle" id="fleet-view-toggle">
          <button type="button" class="active" data-view="table">جدول</button>
          <button type="button" data-view="cards">كروت</button>
        </div>
        <button class="btn btn-ghost" id="fleet-clear-filters" title="إلغاء جميع الفلاتر">↺ مسح الفلاتر</button>
        <button class="btn btn-primary btn-small" id="fleet-excel-import" style="background:#0284c7!important;color:#fff!important;border-color:#0284c7!important;" title="رفع شيت إكسل لتحديث بيانات السيارات (المarka، النوع، الموديل، اللون، الرقم التسلسلي، حالة الرخصة، تاريخ انتهاء الرخصة، حالة التأمين، المالك، رقم المالك)">📥 رفع شيت تحديث البيانات</button>
      </div>
      <div class="fleet-skeleton-wrap" style="padding:24px">
        <div class="skeleton-card">
          <div class="skeleton-avatar"></div>
          <div class="skeleton-line short"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line short"></div>
        </div>
        <div class="skeleton-card">
          <div class="skeleton-avatar"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line short"></div>
        </div>
        <div class="skeleton-card">
          <div class="skeleton-avatar"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line short"></div>
          <div class="skeleton-line short"></div>
        </div>
        <div class="skeleton-card">
          <div class="skeleton-avatar"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line"></div>
        </div>
        <div class="skeleton-card">
          <div class="skeleton-avatar"></div>
          <div class="skeleton-line short"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line short"></div>
        </div>
      </div>
      <div class="muted-small" style="text-align:center;margin-top:12px">جارِ تحميل بيانات الأسطول...</div>
    `;
    return;
  }
  
  content.innerHTML=`
    <div class="fleet-summary-strip" aria-label="ملخص حالة الأسطول">
      <button type="button" class="fleet-summary-card total" data-fleet-quick="all"><span class="fleet-summary-icon">🚗</span><span><b>${fleetStats.total}</b><small>إجمالي السيارات</small></span></button>
      <button type="button" class="fleet-summary-card ready" data-fleet-quick="ready"><span class="fleet-summary-icon">✓</span><span><b>${fleetStats.ready}</b><small>جاهزة للتأجير</small></span></button>
      <button type="button" class="fleet-summary-card attention" data-fleet-quick="not_ready"><span class="fleet-summary-icon">!</span><span><b>${fleetAttention}</b><small>تحتاج إجراء</small></span></button>
      <button type="button" class="fleet-summary-card out" data-fleet-quick="out"><span class="fleet-summary-icon">×</span><span><b>${fleetStats.out}</b><small>خارج الخدمة</small></span></button>
    </div>
    <div class="fleet-tools-head">
      <button class="btn btn-ghost" id="fleet-back-branches" type="button" title="رجوع لدليل الفروع" style="display:none">→ رجوع للفروع</button>
      <div class="fleet-search-wrap"><span>⌕</span><input id="fleet-search" aria-label="بحث في الأسطول" placeholder="ابحث برقم اللوحة، الماركة، النوع، الموديل، الشاسيه، المالك أو الفرع..."></div>
      <div class="view-toggle" id="fleet-view-toggle">
        <button type="button" class="active" data-view="table">جدول</button>
        <button type="button" data-view="cards">كروت</button>
      </div>
      <button type="button" id="fleet-excel-import" title="رفع ملف إكسل لتحديث بيانات السيارات (الماركة، النوع، الموديل، اللون، الرقم التسلسلي، حالة الرخصة، تاريخ انتهاء الرخصة، حالة التأمين، المالك، رقم المالك)" style="display:inline-flex;align-items:center;gap:6px;padding:5px 14px;border-radius:999px;background:rgba(217,119,6,0.08);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid rgba(217,119,6,0.28);color:#d97706;font-size:12px;font-weight:800;cursor:pointer;box-shadow:0 2px 8px rgba(217,119,6,0.12)">
        <span style="font-size:14px">📥</span><span>تحديث الأسطول</span>
      </button>
      <input type="file" id="fleet-file-input" accept=".xlsx,.xls,.csv" style="display:none">
    </div>
    ${canDelete ? '<button class="btn btn-ghost" id="fleet-clean-duplicates" type="button" title="فحص الأسطول واكتشاف وحذف أي سيارات مكررة" style="color:var(--ds-teal)">🔍 فحص وحذف المكرر</button>' : ''}
    <button class="btn btn-ghost" id="fleet-excluded-btn" type="button" title="السيارات المستبعدة (اللي حذفتها يدويًا) — استعادتها أو إدارتها" style="color:#9A5B12;border-color:#E6CBA0;background:#FBF3E6">🚫 المستبعدة <span id="fleet-excluded-count" style="background:#E6CBA0;color:#7A4A08;border-radius:999px;padding:1px 7px;font-size:11px;font-weight:800">${(typeof excludedCars==='function'?excludedCars().length:0)}</span></button>
    <button class="btn btn-ghost" id="fleet-clear-filters" title="إلغاء جميع الفلاتر">↺ مسح الفلاتر</button>
    <button class="btn btn-ghost" id="fleet-export-custom" title="تصدير مخصص — اختيار الأعمدة">⚙️ تصدير مخصص</button>
    <div class="bulk-bar" id="bulk-bar" style="display:none">
      <div class="bulk-bar-info">
        <label class="bulk-check-all"><input type="checkbox" id="bulk-select-all"> تحديد الكل الظاهر</label>
        <span id="bulk-count">0 محددة</span>
      </div>
      <div class="bulk-bar-actions">
        ${canDelete ? `
          <button type="button" class="btn btn-primary btn-small" id="fleet-admin-to-renewals" style="background:#0284c7;color:#fff;border-color:#0284c7" title="نقل السيارات المحددة لتبويب الفحص">نقل للفحص</button>
          <button type="button" class="btn btn-primary btn-small" id="fleet-admin-to-payments" style="background:#d97706;color:#fff;border-color:#d97706" title="نقل السيارات المحددة لتبويب تحت الدفع">نقل لتحت الدفع</button>
          <button type="button" class="btn btn-primary btn-small" id="fleet-admin-to-paid" style="background:#059669;color:#fff;border-color:#059669" title="نقل السيارات المحددة لتبويب تم الدفع">نقل لتم الدفع</button>
          <button type="button" class="btn btn-primary btn-small" id="fleet-admin-to-renewed" style="background:#4f46e5;color:#fff;border-color:#4f46e5" title="نقل السيارات المحددة لتبويب تم التجديد">نقل لتم التجديد</button>
        ` : ''}
        <button class="btn btn-primary btn-small" id="bulk-renew-license">تجديد الرخصة</button>
        <button class="btn btn-ghost btn-small" id="bulk-renew-card">تجديد الكارت</button>
        <button class="btn btn-ghost btn-small" id="bulk-set-status">تغيير الحالة</button>
        <button class="btn btn-ghost btn-small" id="bulk-set-inspection">تحديث الفحص</button>
        <button class="btn btn-ghost btn-small" id="bulk-export">تصدير المحددة</button>
        ${canDelete?'<button class="btn btn-danger btn-small" id="bulk-mark-sold">بيع / حذف المحددة</button>':''}
        <button class="btn btn-danger btn-small" id="bulk-clear-sel">إلغاء التحديد</button>
      </div>
    </div>
    ${fleet.length === 0 ? `
    <div class="fleet-empty-state" style="text-align:center;padding:56px 20px;color:#666;background:#fafafa;border:1px dashed #ddd;border-radius:12px;margin:24px auto;max-width:420px;">
      <div style="font-size:56px;margin-bottom:16px;display:block;">🚗</div>
      <div style="font-size:18px;font-weight:bold;margin-bottom:8px;">لا توجد سيارات في الأسطول بعد</div>
      <div style="font-size:14px;margin-bottom:24px;line-height:1.5;">ابدأ بإضافة سيارة جديدة عبر الزر «إضافة سيارة» في الشريط العلوي.</div>
      <button type="button" class="btn btn-primary" id="fleet-empty-add-car" style="padding:10px 24px;">إضافة سيارة أولى</button>
    </div>
    ` : ''
    }
    <div class="filter-panel" id="fleet-filter-panel">
      <div class="filter-panel-title"><div><strong>🔎 فلاتر الأسطول</strong><span>كل فلتر مستقل ويمكن دمج أكثر من فلتر معًا</span></div><button type="button" class="btn btn-ghost btn-small fleet-filter-toggle" id="fleet-filter-toggle" aria-expanded="false">إظهار الفلاتر <span aria-hidden="true">⌄</span></button></div>
      <div class="filter-panel-body" id="fleet-filter-body">
      <div class="quick-filters">
        <button type="button" class="quick-filter" data-quick="in_payment">🕐 قيد الدفع</button>
        <button type="button" class="quick-filter" data-quick="inspection_only">🔍 تحتاج فحص</button>
        <button type="button" class="quick-filter" data-quick="license_only">📄 رخصة تحتاج متابعة</button>
        <button type="button" class="quick-filter" data-quick="card_only">🪪 كارت يحتاج متابعة</button>
        <button type="button" class="quick-filter" data-quick="any_doc">⚠️ أي وثيقة</button>
        <button type="button" class="quick-filter" data-quick="ready">🟢 جاهزة للتأجير</button>
        <button type="button" class="quick-filter" data-quick="not_ready">🔴 غير جاهزة</button>
        <button type="button" class="quick-filter" data-quick="maintenance">🔧 تحت الصيانة</button>
        <button type="button" class="quick-filter" data-quick="out">⛔ خارج الخدمة</button>
        <button type="button" class="quick-filter" data-quick="exp_now">🔴 انتهت بالفعل</button>
        <button type="button" class="quick-filter" data-quick="exp_30">⏳ 30 يوم</button>
        <button type="button" class="quick-filter" data-quick="exp_60">⏳ 60 يوم</button>
        <button type="button" class="quick-filter" data-quick="exp_90">⏳ 90 يوم</button>
      </div>
      <div class="fleet-filter-grid">
        <label>الماركة<select id="ff-brand">${optionList(uniq('brand'),'كل الماركات')}</select></label>
        <label>النوع<select id="ff-type">${optionList(uniq('type'),'كل الأنواع')}</select></label>
        <label>الموديل (السنة)<select id="ff-model">${optionList(uniq('model'),'كل الموديلات')}</select></label>
        <label>حالة البطاقة<select id="ff-card-status"><option value="">كل الحالات</option><option>نشط</option><option>ملغى</option><option>موقوف</option></select></label>
        <label>صلاحية البطاقة<select id="ff-card-condition"><option value="">كل الحالات</option><option value="green">🟢 سارية</option><option value="amber">🟡 قريبة الانتهاء</option><option value="red">🔴 منتهية / غير سارية</option></select></label>
        <label>حالة الرخصة<select id="ff-license-status"><option value="">كل الحالات</option><option>نشط</option><option>ملغى</option><option>موقوف</option><option>منتهي</option></select></label>
        <label>صلاحية الرخصة<select id="ff-license-condition"><option value="">كل الحالات</option><option value="green">🟢 سارية</option><option value="amber">🟡 قريبة الانتهاء</option><option value="red">🔴 منتهية / غير سارية</option></select></label>
        <label>حالة الفحص<select id="ff-inspection-status"><option value="">كل الحالات</option><option>ساري</option><option>تحتاج فحص</option></select></label>
        <label>نتيجة الفحص<select id="ff-inspection-condition"><option value="">كل الحالات</option><option value="green">🟢 تم الفحص</option><option value="red">🔴 لم يفحص</option></select></label>
        <label>المالك<select id="ff-owner">${optionList(uniq('owner'),'كل الملاك')}</select></label>
        <label>الفرع<select id="ff-branch">${optionList(uniq('branch'),'كل الفروع')}</select></label>
        <label>المدينة<select id="ff-city">${optionList(uniq('city'),'كل المدن')}</select></label>
        <label>حالة السيارة<select id="ff-car-status"><option value="">كل الحالات</option><option>تحت الصيانة</option><option>حجز</option><option>متاحة للايجار</option><option>محولة غير مستلمة</option><option>مسروقة</option><option>للبيع</option><option>مؤجرة</option><option>خدمة</option><option>مفقودة</option></select></label>
        <label>حالة التجهيز<select id="ff-prep-status"><option value="">كل الحالات</option><option value="green">جاهزة للتأجير</option><option value="amber">تحت التجهيز</option><option value="red">تحتاج إجراء</option><option value="blue">مراجعة نهائية</option></select></label>
      </div>
      <div class="filter-footer"><span id="fleet-filter-count">عرض 0 من ${fleet.length}</span><span id="fleet-filter-note">يمكنك اختيار الفحص فقط أو الرخصة فقط أو الكارت فقط لتحديد السيارات التي تحتاج إجراء محدد.</span></div>
      <div class="fleet-plate-filter" id="fleet-plate-filter-note" style="display:none"></div>
      </div>
    </div>
    <div class="table-scroll fleet-table-wrap" id="fleet-scroll">
      <table class="fleet-table"><thead><tr>
        <th class="th-check"><input type="checkbox" id="bulk-head-check" aria-label="تحديد الكل" title="تحديد الكل"></th>
        <th>رقم اللوحة</th><th>الماركة</th><th>النوع</th><th>الموديل</th><th>الرقم التسلسلي</th><th>رقم البطاقة</th><th>حالة البطاقة</th><th>تاريخ نهاية البطاقة</th><th>حالة الرخصة</th><th>تاريخ نهاية الرخصة</th><th>حالة الفحص</th><th>التبويب</th><th>المالك</th><th>الفرع</th><th>حالة السيارة</th><th>الإجراءات</th>
      </tr></thead><tbody id="fleet-tbody"></tbody></table>
    </div>
    <div class="fleet-cards" id="fleet-cards"></div>
    <div class="pager" id="fleet-pager">
      <div class="pager-info" id="pager-info">—</div>
      <div class="pager-controls">
        <button class="btn btn-ghost btn-small" id="pager-first" title="الأولى">«</button>
        <button class="btn btn-ghost btn-small" id="pager-prev" title="السابق">‹</button>
        <div class="pager-pages" id="pager-pages"></div>
        <button class="btn btn-ghost btn-small" id="pager-next" title="التالي">›</button>
        <button class="btn btn-ghost btn-small" id="pager-last" title="الأخيرة">»</button>
      </div>
      <label class="pager-size">عرض
        <select id="pager-size">
          <option value="10">10</option>
          <option value="25" selected>25</option>
          <option value="50">50</option>
          <option value="100">100</option>
          <option value="100">100 (حد أقصى سلس)</option>
        </select>
      </label>
    </div>

    <!-- مخصص التصدير — اختيار الأعمدة -->
    <div id="fleet-export-custom-modal" class="overlay" style="display:none">
      <div class="modal" style="max-width:520px">
        <h3>تصدير مخصص — اختر الأعمدة</h3>
        <div style="max-height:360px;overflow-y:auto;margin:16px 0">
          <div style="display:flex;gap:8px;margin-bottom:12px">
            <button type="button" id="export-select-all" class="btn btn-primary btn-small">تحديد الكل</button>
            <button type="button" id="export-select-none" class="btn btn-ghost btn-small">إلغاء الكل</button>
          </div>
          <div id="export-columns-list" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;padding:12px 0">
          <button type="button" id="export-custom-cancel" class="btn btn-ghost btn-small">إلغاء</button>
          <button type="button" id="export-custom-xlsx" class="btn btn-primary">تصدير Excel</button>
          <button type="button" id="export-custom-pdf" class="btn btn-primary">تصدير PDF</button>
        </div>
      </div>
    </div>`;

  const $=id=>document.getElementById(id);
  const search=$('fleet-search');
  const filters=['ff-brand','ff-type','ff-model','ff-card-status','ff-card-condition','ff-license-status','ff-license-condition','ff-inspection-status','ff-inspection-condition','ff-owner','ff-branch','ff-city','ff-car-status','ff-prep-status'].map($);
  let activeQuick=window.pendingFleetQuickFilter||'';
  window.pendingFleetQuickFilter='';
  // قادم من دليل الفروع: فلترة مسبقة على فرع (يكتبه تبويب الفروع عند الضغط على اسم فرع)
  const pendingBranch=String(window.pendingFleetBranch||'').trim();
  window.pendingFleetBranch='';
  // قادم من قائمة عمل الفروع (الرئيسية): فلترة دقيقة على لوحات نواقص ذلك الفرع
  let plateSet=null;
  const pendingPlates=Array.isArray(window.pendingFleetPlates)?window.pendingFleetPlates.map(String).filter(Boolean):null;
  window.pendingFleetPlates=null;
  if(pendingPlates && pendingPlates.length) plateSet=new Set(pendingPlates);
  const plateFilterNote=$('fleet-plate-filter-note');
  if(plateFilterNote){
    if(plateSet){
      plateFilterNote.style.display='';
      plateFilterNote.innerHTML='<span>مفلتر على <b>'+plateSet.size+'</b> سيارة من قائمة عمل الفروع (نواقص الأوراق)</span>';
      const clr=document.createElement('button');
      clr.type='button'; clr.className='btn btn-ghost btn-small'; clr.textContent='إزالة الفلتر';
      clr.onclick=()=>{ plateSet=null; _filterCacheKey=null; _filterCacheRows=null; resetAndDraw(); };
      plateFilterNote.appendChild(clr);
    } else plateFilterNote.style.display='none';
  }
  if(pendingBranch){
    const branchSel=$('ff-branch');
    if(branchSel){
      if(!Array.from(branchSel.options).some(o=>o.value===pendingBranch)){
        const opt=document.createElement('option'); opt.value=pendingBranch; opt.textContent=pendingBranch; branchSel.appendChild(opt);
      }
      branchSel.value=pendingBranch;
    }
    // زر رجوع لدليل الفروع — يظهر فقط عند القدوم من اسم فرع
    const backBtn=$('fleet-back-branches');
    if(backBtn){
      backBtn.style.display='';
      backBtn.onclick=()=>{
        document.querySelector('.nav-item[data-tab="branches"]')?.click();
        if(typeof global.render==='function') global.render();
      };
    }
  }
  // نتائج البحث الموحّد في الشريط العلوي (يكتبه dashboard عند الضغط على Enter)
  const pendingGlobalSearch=String(window.pendingFleetSearch||'').trim();
  window.pendingFleetSearch='';
  if(pendingGlobalSearch) globalSearchValue=pendingGlobalSearch;
  if(globalSearchValue && search && !search.value) search.value=globalSearchValue;
  if(search && !search._globBound){
    search._globBound=true;
    // أي تعديل يدوي للمستخدم يصبح هو الحالة الجديدة (وقطع البحث بالمسح يفضل مسحًا)
    search.addEventListener('input',()=>{ globalSearchValue=(search.value||'').trim(); });
  }
  let currentPage=1;
  let pageSize=25;
  /* كاش الفلترة — التنقل بين الصفحات لا يعيد حساب كل الأسطول */
  let _filterCacheKey = null;
  let _filterCacheRows = null;
  function _fleetFilterKey(){
    try{
      return [
        (search&&search.value)||'',
        activeQuick||'',
        val('ff-brand'),val('ff-type'),val('ff-model'),
        val('ff-card-status'),val('ff-card-condition'),
        val('ff-license-status'),val('ff-license-condition'),
        val('ff-inspection-status'),val('ff-inspection-condition'),
        val('ff-owner'),val('ff-branch'),val('ff-city'),val('ff-car-status'),val('ff-prep-status'),
        fleet.length,
        /* حالة طابور الدفع بتتغيّر من تبويبات تانية — لازم تدخل في مفتاح
           الكاش عشان الفلتر ما يفضلش على نسخة قديمة بعد ما سيارة تدخل/تطلع. */
        Array.from(getPaymentStages().entries()).sort().map(function(e){return e[0]+':'+e[1];}).join(','),
        /* قاعدة الفحص بتتغير كل يوم (رخصة تدخل نطاق الـ 3 شهور) —
           النهاردة داخل المفتاح عشان التصنيف ما يفضلش مجمد لو التاب فاتح. */
        (typeof todayStr==='function'?todayStr():new Date().toISOString().slice(0,10))
      ].join('\x1f');
    }catch(e){ return String(Date.now()); }
  }
  /* ⚠️ لازم Set محلي. كان مكتوب `_persistentFleetSelectedIds` — متغير
     مش معرّف في أي مكان بالمشروع، فالسطر ده كان بيعمل ReferenceError
     وتبويب «الأسطول» كان بيرمي استثناء ويرجع للـemergency fleet
     (والمستخدم يشوف السيارات بتتنقل بين التبويبات من غير سبب).
     التحديد المتعدد شغّال بـSet عادي — الـset بينبقى جوّه الدالة
     وبيتمسح لما الدالة تخلص (وهو المطلوب: تختفي لما تغيّر التبويب). */
  /* ⭐ الإجراءات الجماعية اتنقلت لملفها: modules/fleet-view-bulk.js
     (نفس الدوال — بتاخد Set التحديد وسياق الرسم من الـctx). */
  const selectedIds = new Set();
  /* ⭐ val بتقرأ قيمة فلتر — كانت جوه البلوك المنقول وبتستخدمها
     باقي الملف كمان، فبقت هنا وبتتشارك مع البلوك عبر الـctx. */
  const val = id => {
    const el = $(id);
    return (el && el.value || '').trim();
  };
  const FleetBulk = window.YahmaFleetViewBulk;
  const bulkCtx = { selectedIds, val, $: (id) => document.getElementById(id), draw: () => draw(), exportRows: (r) => exportRows(r), getFilteredRows: () => getFilteredRows() };
  const updateBulkBar = () => FleetBulk.updateBulkBar(bulkCtx);
  const getSelectedCars = () => FleetBulk.getSelectedCars(bulkCtx);
  const bulkRenewLicense = () => FleetBulk.bulkRenewLicense(bulkCtx);
  const bulkRenewCard = () => FleetBulk.bulkRenewCard(bulkCtx);
  const bulkSetStatus = (v) => FleetBulk.bulkSetStatus(bulkCtx, v);
  const bulkSetInspection = (v) => FleetBulk.bulkSetInspection(bulkCtx, v);
  const bulkExportSelected = () => FleetBulk.bulkExportSelected(bulkCtx);
  const fleetAdminMoveSelectedCars = (t) => FleetBulk.fleetAdminMoveSelectedCars(bulkCtx, t);
  const cardState=c=>cardDisplayStatus(c.cardExpiry,c.cardStatus);
  const licenseState=c=>licenseDisplayStatus(c.licenseExpiry);
  /* الفحص بيتحسب من تاريخ الرخصة (قاعدة 3 شهور) — مش من الحقل المخزّن. */
  const inspectionState=c=>inspectionDisplayStatus(c);
  const docIssueCount=c=>[cardState(c),licenseState(c),inspectionState(c)].filter(s=>s.level!=='green').length;

  /* ===== مكان السيارة في المنصة (عمود «التبويب») =====
     مش حالة carStatus — دي مرحلة في دورة
     الفحص ← تحت الدفع ← تم الدفع ← تم التجديد، ومصدرها YahmaPayments.
     بنقرأها في كل رسم عشان أي تغيير من تبويب تاني ينعكس فوراً. */
  let _stageCache={at:0,map:null};
  function getPaymentStages(){
    /* أداء: كان الرسم الواحد بينادي الدالة ٣ مرات، وكل مرة بترجّع
       مخزّن الدفع ٥ مرات (localByStatus + renewedList + pendingList).
       كاش 400ms كافي وبيخلي أي حركة من تاب تاني تظهر فوراً. */
    const now=Date.now();
    if(_stageCache.map && (now-_stageCache.at)<400) return _stageCache.map;
    const stages=new Map();
    const put=(list,label)=>{
      if(!Array.isArray(list)) return;
      list.forEach(function(p){ if(p) stages.set(String(p.carId),label); });
    };
    try{
      const P=window.YahmaPayments;
      if(P && typeof P.localByStatus==='function'){
        const paidAll=P.localByStatus('paid')||[];
        const isRen=typeof P.isRenewed==='function'?P.isRenewed:function(p){return String(p.note||'').indexOf('license-renewed')===0;};
        put(typeof P.renewedList==='function'?P.renewedList():paidAll.filter(isRen),'تم التجديد');
        put(typeof P.pendingList==='function'?P.pendingList():paidAll.filter(function(p){return !isRen(p);}),'تم الدفع');
        put(P.localByStatus('pending'),'تحت الدفع');
      } else {
        if(typeof loadRenewedInspections==='function') put(loadRenewedInspections(),'تم التجديد');
        if(typeof loadPaidInspections==='function') put(loadPaidInspections(),'تم الدفع');
        if(typeof loadInspectionPayments==='function') put(loadInspectionPayments(),'تحت الدفع');
      }
    }catch(_){}
    _stageCache={at:now,map:stages};
    return stages;
  }
  function stageOf(c,stages){ return (stages && stages.get(String(c.id))) || ''; }
  /* سيارة دخلت دورة الدفع = فحصها اعتُمد، فحالتها تظهر «تم الفحص» —
     في الجدول والفلاتر والتصدير كلهم (عرض واحد ما يتعارضش مع الفلتر). */
  function displayInspection(c,stages){
    return stageOf(c,stages) ? {level:'green',label:'تم الفحص'} : inspectionState(c);
  }
  function tabLabelOf(c,stages){
    const stage=stageOf(c,stages);
    if(stage) return stage;
    return inspectionState(c).level!=='green' ? 'الفحص' : '—';
  }
  /* ⭐ مصدر واحد لكل أعمدة التصدير في الأسطول.
     كان فيه ٤ قوائم مختلفة (شريط التصدير / تصدير الموديول / PDF / مخصص)،
     فكل زرار بيطلّع حاجة مختلفة والبيانات بتطلع ناقصة. دلوقتي كلهم
     بيقرروا من هنا — كل عمود ظاهر في الجدول + كل الحقول التانية. */
  const FLEET_EXPORT_COLUMNS = [
    { key:'plate',          label:'رقم اللوحة',         get:(c,s)=>c.plate||'—' },
    { key:'brand',          label:'الماركة',            get:(c,s)=>c.brand||'—' },
    { key:'type',           label:'النوع',              get:(c,s)=>c.type||'—' },
    { key:'model',          label:'الموديل',            get:(c,s)=>c.model||'—' },
    { key:'serial',         label:'الرقم التسلسلي',     get:(c,s)=>c.serial||'—' },
    { key:'cardNumber',     label:'رقم البطاقة',        get:(c,s)=>(typeof fmtCardNumber==='function'?fmtCardNumber(c.cardNumber):c.cardNumber)||'—' },
    { key:'cardStatus',     label:'حالة البطاقة',       get:(c,s)=>cardState(c).label },
    { key:'cardExpiry',     label:'تاريخ نهاية البطاقة', get:(c,s)=>fmtDate(c.cardExpiry) },
    { key:'licenseStatus',  label:'حالة الرخصة',        get:(c,s)=>licenseState(c).label },
    { key:'licenseExpiry',  label:'تاريخ نهاية الرخصة', get:(c,s)=>fmtDate(c.licenseExpiry) },
    { key:'inspectionStatus', label:'حالة الفحص',       get:(c,s)=>displayInspection(c,s).label },
    { key:'paymentStage',   label:'التبويب',            get:(c,s)=>tabLabelOf(c,s) },
    { key:'owner',          label:'المالك',             get:(c,s)=>c.owner||'—' },
    { key:'branch',         label:'الفرع',              get:(c,s)=>c.branch||'—' },
    { key:'carStatus',      label:'حالة السيارة',       get:(c,s)=>textTag(c.carStatus).label||'—' },
    { key:'prepStatus',     label:'حالة التجهيز',       get:(c,s)=>prepStatusForCar(c).label },
    { key:'readiness',      label:'الجاهزية',           get:(c,s)=>{try{return vehicleReadiness(c).label}catch(e){return'—'}} },
    { key:'insuranceStatus',label:'حالة التأمين',       get:(c,s)=>textTag(c.insuranceStatus).label },
    { key:'odometer',       label:'كم الحالي',          get:(c,s)=>String(c.odometer??'').trim()||'—' },
    { key:'city',           label:'المدينة',            get:(c,s)=>c.city||'—' },
    { key:'nextService',    label:'الصيانة القادمة',    get:(c,s)=>fmtDate(c.nextService) },
    { key:'notes',          label:'ملاحظات',            get:(c,s)=>c.notes||'—' }
  ];
  function colLetter(n){let s='';while(n>0){n--;s=String.fromCharCode(65+(n%26))+s;n=Math.floor(n/26);}return s;}
  function fleetExportData(rows){
    const stages=getPaymentStages();
    return {
      headers:FLEET_EXPORT_COLUMNS.map(col=>col.label),
      data:rows.map(c=>FLEET_EXPORT_COLUMNS.map(col=>col.get(c,stages)))
    };
  }
  const matchesQuick=(c,q,stages)=>{
    const card=cardState(c).level!=='green';
    const lic=licenseState(c).level!=='green';
    const insp=displayInspection(c,stages).level!=='green';
    const status=String(c.carStatus||'');
    // الفلاتر السريعة: تعرض كل السيارات التي لديها المشكلة (وليس الحصرية فقط)
    if(q==='inspection_only') return insp;
    if(q==='license_only') return lic;
    if(q==='card_only') return card;
    if(q==='any_doc') return card||lic||insp||textTag(c.insuranceStatus).level!=='green';
    if(q==='ready') return vehicleReadiness(c).ready;
    if(q==='not_ready') return !vehicleReadiness(c).ready;
    if(q==='maintenance') return status.includes('صيانة');
    if(q==='out') return carStatusOut(status);
    if(typeof carChurn==='function'){
      const b=carChurn(c).bucket;
      if(q==='exp_now') return b==='expired';
      if(q==='exp_30') return b==='d30';
      if(q==='exp_60') return b==='d60'||b==='d90';
      if(q==='exp_90') return b==='d60'||b==='d90'||b==='d180';
    }
    return true;
  };
  function getFilteredRows(){
    
    const _ck=_fleetFilterKey();
    if(_filterCacheKey===_ck && _filterCacheRows) return _filterCacheRows;
    const q = ((search && search.value) || '').trim().toLowerCase();
    const fBrand=val('ff-brand'), fType=val('ff-type'), fModel=val('ff-model');
    const fCardSt=val('ff-card-status'), fCardCond=val('ff-card-condition');
    const fLicSt=val('ff-license-status'), fLicCond=val('ff-license-condition');
    const fInspSt=val('ff-inspection-status'), fInspCond=val('ff-inspection-condition');
    const fOwner=val('ff-owner'), fBranch=val('ff-branch'), fCity=val('ff-city'), fCarSt=val('ff-car-status'), fPrep=val('ff-prep-status');
    const needStatus = !!(fCardCond || fLicCond || fInspCond || fPrep || activeQuick);
    /* «قيد الدفع» مش حالة سيارة (carStatus) — مرحلة في طابور الدفع،
       فبنفلتر بنفس الخريطة اللي بت رسم عمود «التبويب». */
    const paymentStages = getPaymentStages();
    const rows=[];
    const n=fleet.length;
    for(let i=0;i<n;i++){
      const c=fleet[i];
      if(fBrand && (typeof canonicalBrand==='function'?canonicalBrand(c.brand)!==fBrand:c.brand!==fBrand)) continue;
      if(fType && c.type!==fType) continue;
      if(fModel && c.model!==fModel) continue;
      if(fCardSt && String(c.cardStatus||'')!==fCardSt) continue;
      if(fLicSt && String(c.licenseStatus||'')!==fLicSt) continue;
      if(fInspSt && displayInspection(c,paymentStages).label!==fInspSt) continue;
      if(fOwner && c.owner!==fOwner) continue;
      if(fBranch && c.branch!==fBranch) continue;
      if(plateSet && !plateSet.has(String(c.plate||''))) continue;
      if(fCity && String(c.city||'')!==fCity) continue;
      if(fCarSt && !carStatusMatch(c.carStatus,fCarSt)) continue;
      if(q){
        /* البحث بقى بيفرّق بين اللوحة والرقم التسلسلي — modules/utils.js:
           carMatchesSearch. قبل كده «7615» كانت تجيب أي سيارة تسلسلها
           فيه 7615. */
        if(typeof carMatchesSearch === 'function'){
          if(!carMatchesSearch(c,q)) continue;
        } else {
          if(!c._searchHay){
            c._searchHay=[c.plate,c.brand,c.type,c.model,c.city,c.serial,c.cardNumber,c.owner,c.branch,c.carStatus].map(v=>String(v||'').toLowerCase()).join(' ');
          }
          if(!c._searchHay.includes(q)) continue;
        }
      }
      if(needStatus){
        if(fCardCond && cardState(c).level!==fCardCond) continue;
        if(fLicCond && licenseState(c).level!==fLicCond) continue;
        if(fInspCond && displayInspection(c,paymentStages).level!==fInspCond) continue;
        if(fPrep && prepStatusForCar(c).level!==fPrep) continue;
        if(activeQuick==='in_payment'){
          if(!stageOf(c,paymentStages)) continue;
        } else if(activeQuick && !matchesQuick(c,activeQuick,paymentStages)) continue;
      }
      rows.push(c);
    }
    _filterCacheKey=_ck; _filterCacheRows=rows;
    return rows;
  }
  /* شريط التصدير في الأعلى (Excel + PDF + واتساب) بيقرأ من هنا —
     لازم يكون نفس قائمة أعمدة الجدول بالظبط، من غير حذف. */
  window._yahmaCurrentPdfData=()=>{
    const rows=getFilteredRows();
    const d=fleetExportData(rows);
    return {title:'نتائج الأسطول المفلترة',subtitle:'عدد السيارات: '+rows.length,headers:d.headers,rows:d.data};
  };
  async function exportRows(rows){
    if(!rows.length){alert('لا توجد سيارات مطابقة للفلاتر لتصديرها.');return;}
    if(!(await ensureXlsxReady())){ alert('مكتبة Excel غير متاحة. تأكد من الاتصال بالإنترنت.'); return; }
    const d=fleetExportData(rows);
    const ws=XLSX.utils.aoa_to_sheet([d.headers,...d.data]);
    ws['!cols']=d.headers.map(()=>({wch:18}));
    ws['!autofilter']={ref:`A1:${colLetter(d.headers.length)}${d.data.length+1}`};
    const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'نتائج الفلترة');
    XLSX.writeFile(wb,`سيارات-الأسطول-المفلترة-${todayStr()}.xlsx`);
  }
  /* السيارات اللي عليها وسم «🕐 قيد الدفع» في الجدول — نفس مصدر خريطة
     المراحل بالظبط، فمفيش قراءة إضافية من المخزّن في كل رسم.
     function declaration (مش const) عشان نقدر نستخدمها في مفتاح الكاش
     اللي بيتحسب قبل تعريف الثوابت. */
  function getInPaymentIds() {
    return new Set(getPaymentStages().keys());
  }
  function draw(){
    const inPaymentIds = getInPaymentIds();
    const paymentStages = getPaymentStages();
    const allRows=getFilteredRows(),tb=$('fleet-tbody');
    const cardsEl=$('fleet-cards');
    if(!tb && !cardsEl) return;
    const total=allRows.length;
    const size=pageSize>0?pageSize:total||1;
    const totalPages=Math.max(1, Math.ceil((total||1)/size));
    if(currentPage>totalPages) currentPage=totalPages;
    if(currentPage<1) currentPage=1;
    const start=(currentPage-1)*size;
    const rows=pageSize>0?allRows.slice(start, start+size):allRows;

    // Pager UI
    const pagerInfo=$('pager-info');
    if(pagerInfo){
      if(!total) pagerInfo.textContent='لا نتائج';
      else {
        const from=start+1, to=Math.min(start+rows.length, total);
        pagerInfo.textContent=`عرض ${from}–${to} من ${total}`;
      }
    }
    const pagesEl=$('pager-pages');
    if(pagesEl){
      // show window of page buttons
      let htmlPages='';
      const windowSize=5;
      let pStart=Math.max(1, currentPage-Math.floor(windowSize/2));
      let pEnd=Math.min(totalPages, pStart+windowSize-1);
      pStart=Math.max(1, pEnd-windowSize+1);
      if(pStart>1) htmlPages+=`<button class="pager-num" data-page="1">1</button>${pStart>2?'<span class="pager-ellipsis">…</span>':''}`;
      for(let p=pStart;p<=pEnd;p++){
        htmlPages+=`<button class="pager-num ${p===currentPage?'active':''}" data-page="${p}">${p}</button>`;
      }
      if(pEnd<totalPages) htmlPages+=`${pEnd<totalPages-1?'<span class="pager-ellipsis">…</span>':''}<button class="pager-num" data-page="${totalPages}">${totalPages}</button>`;
      pagesEl.innerHTML=htmlPages;
      pagesEl.querySelectorAll('.pager-num').forEach(b=>b.onclick=()=>{ currentPage=+b.dataset.page; draw(); });
    }
    const disablePrev=currentPage<=1;
    const disableNext=currentPage>=totalPages;
    ['pager-first','pager-prev'].forEach(id=>{ const el=$(id); if(el) el.disabled=disablePrev; });
    ['pager-next','pager-last'].forEach(id=>{ const el=$(id); if(el) el.disabled=disableNext; });

    // Virtualization: رسم الصفوف الظاهرة فقط داخل #fleet-scroll
    (function(){
      const scrollEl = document.getElementById('fleet-scroll');
      function renderFleetRow(c){
        const card=cardState(c),lic=licenseState(c),insp=displayInspection(c,paymentStages),carTag=textTag(c.carStatus);
        const stage=stageOf(c,paymentStages), tabLabel=tabLabelOf(c,paymentStages);
        return `<tr data-id="${escapeHtml(c.id)}"><td class="td-check"><input type="checkbox" class="row-check" data-id="${escapeHtml(c.id)}" ${selectedIds.has(String(c.id))?'checked':''} aria-label="تحديد السيارة ${escapeHtml(c.plate||'—')}"></td><td class="plate">${escapeHtml(c.plate||'—')}</td><td>${escapeHtml(c.brand||'—')}</td><td>${escapeHtml(c.type||'—')}</td><td>${escapeHtml(c.model||'—')}</td><td class="serial-cell">${escapeHtml(c.serial||'—')}</td><td>${escapeHtml((typeof fmtCardNumber==='function'?fmtCardNumber(c.cardNumber):c.cardNumber)||'—')}</td><td><span class="tag ${card.level}">${escapeHtml(card.label)}</span></td><td>${fmtDate(c.cardExpiry)}</td><td><span class="tag ${lic.level}">${escapeHtml(lic.label)}</span></td><td>${fmtDate(c.licenseExpiry)}</td><td><span class="tag ${insp.level}">${escapeHtml(insp.label)}</span>${inPaymentIds.has(String(c.id)) ? ' <span class="tag amber" title="السيارة في طابور الدفع">🕐 قيد الدفع</span>' : ''}</td><td><span class="tag ${stage?'amber':'grey'}" title="مكان السيارة حالياً في المنصة">${escapeHtml(tabLabel)}</span></td><td>${escapeHtml(c.owner||'—')}</td><td>${escapeHtml(c.branch||'—')}</td><td><span class="tag ${carTag.level}">${escapeHtml(carTag.label)}</span></td><td><button type="button" class="btn btn-ghost btn-small fleet-edit-btn" data-edit-car="${escapeHtml(c.id)}" title="تعديل السيارة ${escapeHtml(c.plate||'')}">✏️</button><button type="button" class="btn btn-ghost btn-small fleet-view-btn" data-view-car="${escapeHtml(c.id)}">عرض الملف</button>${canDelete?` <button type="button" class="btn btn-danger btn-small fleet-del-btn" data-del-car="${escapeHtml(c.id)}" title="حذف السيارة ${escapeHtml(c.plate||'')}">🗑</button>`:''}</td></tr>`;
      }
      function bindFleetRows(tbody){
        tbody.querySelectorAll('tr[data-id]').forEach(tr => {
          tr.onclick = (e) => {
            if (e.target.closest('.td-check, button, a, input, select, textarea')) return;
            openModal(tr.dataset.id);
          };
        });
        tbody.querySelectorAll('.td-check').forEach(td => {
          td.onclick = (e) => {
            e.stopPropagation();
            const cb = td.querySelector('.row-check');
            if (!cb || cb.disabled) return;
            const id = String(cb.dataset.id);
            if (e.target === cb) {
              /* ⭐ نقرأ الحالة بعد ما المتصفح يقلب. وقت الـhandler
                 المتصفح لسه ما قلبش cb.checked (Chrome بيقلبها في
                 "pre-click activation" بس الـproperty لسه قديمة).
                 فكان السطر ده بيشوف القيمة القديمة وبيعمل delete
                 بدل add — والضغط بيحتاج ضغطتين. */
              setTimeout(() => {
                if (cb.checked) selectedIds.add(id); else selectedIds.delete(id);
                td.closest('tr')?.classList.toggle('is-selected', cb.checked);
                updateBulkBar();
              }, 0);
              return;
            }
            cb.checked = !cb.checked;
            if (cb.checked) selectedIds.add(id); else selectedIds.delete(id);
            td.closest('tr')?.classList.toggle('is-selected', cb.checked);
            updateBulkBar();
          };
        });
        tbody.querySelectorAll('[data-view-car]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();openVehicle360(btn.dataset.viewCar)}));
        tbody.querySelectorAll('[data-edit-car]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();openModal(btn.dataset.editCar)}));
        tbody.querySelectorAll('[data-del-car]').forEach(btn=>btn.addEventListener('click',async e=>{
          e.stopPropagation();
          const car=fleet.find(c=>String(c.id)===String(btn.dataset.delCar)); if(!car) return;
          if(!confirm('حذف السيارة '+(car.plate||'')+' نهائيًا من الأسطول؟')) return;
          selectedIds.delete(String(car.id));
          await removeSoldVehiclesByPlates([car.plate],{skipConfirm:true,silent:true});
          if(typeof global.render==='function') global.render();
        }));
        tbody.querySelectorAll('.row-check').forEach(cb=>{
          const id = String(cb.dataset.id);
          cb.checked = selectedIds.has(id);
          /* ⭐ منطق واحد في مكان واحد.
             كان في onchange و onclick الاتنين بينادوا onToggle — وكمان
             الـtd.onclick فوق كان بيقلب. فالتحديد كان بيتقلب ٣ مرات
             والضغط بيحتاج ضغطتين.

             الحل: onchange بس هو اللي بيفعّل (المتصفح بيطلقه بعد ما
             يقلب الـcheckbox)، والـonclick بيبطّل السلوك الافتراضي
             بس. */
          cb.onchange = ()=>{
            if(cb.checked) selectedIds.add(id); else selectedIds.delete(id);
            cb.closest('tr')?.classList.toggle('is-selected', cb.checked);
            updateBulkBar();
          };
          cb.onclick = (e)=>{ e.stopPropagation(); };
        });
      }
      if(window.YahmaVTable && scrollEl && tb){
        if(!window._fleetVT || window._fleetVT._tb !== tb){
          if(window._fleetVT && window._fleetVT.destroy) try{window._fleetVT.destroy()}catch(e){yahmaErr(e,'fleet.js:539');}
          window._fleetVT = window.YahmaVTable.create({
            scrollEl: scrollEl,
            tbody: tb,
            rowHeight: 52,
            overscan: 12,
            threshold: 35,
            colCount: 17,
            renderRow: function(c){ return renderFleetRow(c); },
            afterRender: function(tbody){ bindFleetRows(tbody); },
            emptyHtml: '<tr><td colspan="17"><div class="empty">لا توجد نتائج مطابقة للفلاتر الحالية</div></td></tr>'
          });
          window._fleetVT._tb = tb;
        }
        window._fleetVT.setItems(rows, true);
      } else {
        tb.innerHTML=rows.length?rows.map(renderFleetRow).join(''):`<tr><td colspan="17"><div class="empty">لا توجد نتائج مطابقة للفلاتر الحالية</div></td></tr>`;
        bindFleetRows(tb);
      }
    })();
    // Mobile card view — تخطّي البناء لو العنصر مخفي (أداء أفضل مع آلاف السجلات)
    if(cardsEl && window.innerWidth<=900 && getComputedStyle(cardsEl).display!=='none'){
      cardsEl.innerHTML=rows.length?rows.map(c=>{
        const card=cardState(c),lic=licenseState(c),insp=displayInspection(c,paymentStages),carTag=textTag(c.carStatus),rdy=vehicleReadiness(c);
        return `<div class="fleet-card" data-id="${escapeHtml(c.id)}">
          <div class="fleet-card-head">
            <label class="card-check"><input type="checkbox" class="row-check" data-id="${escapeHtml(c.id)}" ${selectedIds.has(String(c.id))?'checked':''}></label>
            <span class="fleet-card-plate">${escapeHtml(c.plate||'—')}</span>
            <span class="readiness-pill ${rdy.level}">${rdy.label}</span>
          </div>
          <div class="fleet-card-meta">
            <div><span>الماركة</span><b>${escapeHtml(c.brand||'—')} ${escapeHtml(c.model||'')}</b></div>
            <div><span>الفرع</span><b>${escapeHtml(c.branch||'—')}</b></div>
            <div><span>المالك</span><b>${escapeHtml(c.owner||'—')}</b></div>
            <div><span>التبويب</span><b>${escapeHtml(tabLabelOf(c,paymentStages))}</b></div>
            <div><span>الحالة</span><b>${escapeHtml(carTag.label)}</b></div>
          </div>
          <div class="fleet-card-tags">
            <span class="tag ${card.level}">كارت: ${escapeHtml(card.label)}</span>
            <span class="tag ${lic.level}">رخصة: ${escapeHtml(lic.label)}</span>
            <span class="tag ${insp.level}">فحص: ${escapeHtml(insp.label)}</span>${inPaymentIds.has(String(c.id)) ? ' <span class="tag amber">🕐 قيد الدفع</span>' : ''}
            <span class="tag ${textTag(c.insuranceStatus).level}">تأمين: ${escapeHtml(textTag(c.insuranceStatus).label)}</span>
          </div><div style="margin-top:12px;display:flex;justify-content:flex-start;gap:8px"><button type="button" class="btn btn-ghost btn-small fleet-view-btn" data-view-car="${escapeHtml(c.id)}">عرض الملف الكامل</button>${canDelete?`<button type="button" class="btn btn-danger btn-small fleet-del-btn" data-del-car="${escapeHtml(c.id)}" title="حذف السيارة">🗑</button>`:''}</div>
        </div>`;
      }).join(''):'<div class="empty">لا توجد نتائج مطابقة للفلاتر الحالية</div>';
      cardsEl.querySelectorAll('.fleet-card[data-id]').forEach(el => {
        el.onclick = (e) => {
          if (e.target.closest('.card-check, button, a, input, select, textarea')) return;
          openModal(el.dataset.id);
        };
      });
      cardsEl.querySelectorAll('.card-check').forEach(lbl => {
        lbl.onclick = (e) => {
          e.stopPropagation();
          if (e.target.matches && e.target.matches('.row-check')) return;
          const cb = lbl.querySelector('.row-check');
          if (cb && !cb.disabled) {
            cb.checked = !cb.checked;
            cb.dispatchEvent(new Event('change', { bubbles: true }));
          }
        };
      });
      cardsEl.querySelectorAll('[data-view-car]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();openVehicle360(btn.dataset.viewCar)}));
      cardsEl.querySelectorAll('[data-del-car]').forEach(btn=>btn.addEventListener('click',async e=>{
        e.stopPropagation();
        const car=fleet.find(c=>String(c.id)===String(btn.dataset.delCar)); if(!car) return;
        if(!confirm('حذف السيارة '+(car.plate||'')+' نهائيًا من الأسطول؟')) return;
        selectedIds.delete(String(car.id));
        await removeSoldVehiclesByPlates([car.plate],{skipConfirm:true,silent:true});
        if(typeof global.render==='function') global.render();
      }));
      cardsEl.querySelectorAll('.row-check').forEach(cb=>{
        const id = String(cb.dataset.id);
        cb.checked = selectedIds.has(id);
        const onToggle = ()=>{
          if(cb.checked) selectedIds.add(id); else selectedIds.delete(id);
          updateBulkBar();
        };
        cb.onchange = onToggle;
        cb.onclick = (e)=>{ e.stopPropagation(); onToggle(); };
      });
    }
    $('fleet-filter-count').textContent=`عرض ${allRows.length} من ${fleet.length}` + (pageSize>0 && allRows.length>pageSize ? ` — صفحة ${currentPage}` : '');
    const noteMap={
      in_payment:'سيارات في طابور الدفع — المكتوب عليها 🕐 قيد الدفع.',
      inspection_only:'سيارات لم يتم فحصها (تحتاج فحص).',
      license_only:'سيارات رخصتها منتهية أو قريبة الانتهاء.',
      card_only:'سيارات كارتتها منتهية أو قريبة أو ملغاة/موقوفة.',
      any_doc:'أي سيارة لديها مشكلة في الكارت أو الرخصة أو الفحص.',
      ready:'سيارات مستوفية لكل شروط الجاهزية للتأجير.',
      not_ready:'سيارات غير جاهزة للتأجير لأي سبب.',
      maintenance:'سيارات حالتها تحت الصيانة.',
      out:'سيارات خارج الخدمة.',
      exp_now:'سيارات انتهى الكارت أو الرخصة أو التأمين فيها بالفعل.',
      exp_30:'سيارات أقرب انتهاء (كارت/رخصة/تأمين) خلال 30 يومًا.',
      exp_60:'سيارات أقرب انتهاء خلال 31 – 90 يومًا.',
      exp_90:'سيارات أقرب انتهاء خلال 91 – 180 يومًا.'
    };
    $('fleet-filter-note').textContent=noteMap[activeQuick]||'يمكنك دمج أي عدد من الفلاتر معًا ثم تصدير النتائج الظاهرة إلى Excel.';
    document.querySelectorAll('.quick-filter').forEach(b=>b.classList.toggle('active',b.dataset.quick===activeQuick));
    document.getElementById('topbar-sub').textContent=`${fleet.length} سيارة — عرض ${rows.length} — جاهزية ${readinessStats().pct}%`;
  }
  const resetAndDraw=()=>{ currentPage=1; draw(); };
  const filterPanel=document.getElementById('fleet-filter-panel');
  const filterToggle=document.getElementById('fleet-filter-toggle');
  const filterBody=document.getElementById('fleet-filter-body');
  const setFiltersOpen=(open)=>{
    if(!filterPanel||!filterToggle||!filterBody) return;
    filterPanel.classList.toggle('is-open',open);
    filterBody.hidden=!open;
    filterToggle.setAttribute('aria-expanded',String(open));
    const arrow = filterToggle.querySelector('span[aria-hidden]');
    if (arrow) arrow.textContent = open ? '⌃' : '⌄';
    if(filterToggle.firstChild) filterToggle.firstChild.textContent=open?'إخفاء الفلاتر ':'إظهار الفلاتر ';
    else filterToggle.textContent=open?'إخفاء الفلاتر ':'إظهار الفلاتر ';
    window._fleetFiltersOpen=open;
  };
  if(filterToggle){
    filterToggle.addEventListener('click',()=>setFiltersOpen(!window._fleetFiltersOpen));
    setFiltersOpen(window._fleetFiltersOpen===true);
  }
  filters.filter(Boolean).forEach(el=>{el.addEventListener('change',resetAndDraw)});
  (function(){
    let t=null;
    if(search) search.addEventListener('input',function(){
      clearTimeout(t);
      t=setTimeout(resetAndDraw, 180);
    });
  })();
  document.querySelectorAll('.quick-filter,[data-fleet-quick]').forEach(b=>b.addEventListener('click',()=>{
    const quick=b.dataset.quick||b.dataset.fleetQuick;
    if(quick==='all'){ activeQuick=''; }
    else { activeQuick=activeQuick===quick?'':quick; }
    resetAndDraw();
  }));

  async function handleDeduplicateFleet(carsList) {
    const list = Array.isArray(carsList) ? carsList : (Array.isArray(fleet) ? fleet : []);
    if (!list.length) {
      alert('لا توجد سيارات في الأسطول لفحصها.');
      return;
    }

    const { clusters, totalDupsCount, plan } = findDuplicateCars(list);

    if (!clusters.length) {
      alert('✓ فحص الأسطول مكتمل: تم فحص جميع سيارات المنصة (' + list.length + ' سيارة) ولا توجد أي سيارة مكررة.');
      return;
    }

    const previewList = plan.slice(0, 8).map((p, idx) => {
      return (idx + 1) + ') ' + p.key + ':\n' +
        '   • الاحتفاظ بـ: ' + (p.keeper.brand || '') + ' ' + (p.keeper.model || '') + ' (فرع: ' + (p.keeper.branch || '—') + ')\n' +
        '   • حذف ' + p.duplicates.length + ' مكررة (فروع: ' + p.duplicates.map(d => d.branch || '—').join('، ') + ')';
    }).join('\n\n');

    const moreText = plan.length > 8 ? '\n\n... والمزيد (' + (plan.length - 8) + ' مجموعة أخرى)' : '';

    const confirmed = confirm(
      '⚠️ تم العثور على ' + totalDupsCount + ' سيارة مكررة في ' + plan.length + ' مجموعة:\n\n' +
      previewList + moreText + '\n\n' +
      'سيتم دمج أي بيانات ناقصة في السيارة المحتفظ بها، وحذف النسخ المكررة نهائيًا من المنصة وقاعدة البيانات.\n\nهل تريد المتابعة وحذف المكرر الآن؟'
    );

    if (!confirmed) return;

    const btn = $('fleet-clean-duplicates');
    if (btn) { btn.disabled = true; btn.textContent = 'جارِ الحذف...'; }

    let deletedCount = 0;
    let failedCount = 0;
    const keeperIdsToSave = [];
    const deleteIds = [];

    for (const p of plan) {
      const keeper = p.keeper;
      p.duplicates.forEach(dup => {
        ['serial', 'cardNumber', 'accountNo', 'companyName', 'licenseExpiry', 'cardExpiry',
          'inspectionStatus', 'insuranceStatus', 'odometer', 'owner', 'ownerNumber', 'notes'].forEach(f => {
          if ((!keeper[f] || String(keeper[f]).trim() === '') && dup[f]) {
            keeper[f] = dup[f];
          }
        });
        deleteIds.push(String(dup.id));
      });
      keeperIdsToSave.push(keeper.id);
    }

    for (const delId of deleteIds) {
      try {
        if (typeof deleteVehicleFromCloud === 'function') {
          const res = await deleteVehicleFromCloud(delId);
          if (res && res.ok) deletedCount++;
          else failedCount++;
        } else {
          deletedCount++;
        }
      } catch (err) {
        console.error('Failed to delete car:', delId, err);
        failedCount++;
      }
    }

    const deleteSet = new Set(deleteIds);
    if (Array.isArray(fleet)) {
      fleet = fleet.filter(c => !deleteSet.has(String(c.id)));
      if (typeof window !== 'undefined') window.fleet = fleet;
    }

    if (typeof saveData === 'function') {
      await saveData(keeperIdsToSave);
    }

    if (btn) { btn.disabled = false; btn.textContent = '🔍 فحص وحذف المكرر'; }

    if (typeof render === 'function') render();

    alert(
      '✓ اكتملت العملية بنجاح!\n\n' +
      '• تم حذف: ' + deletedCount + ' سيارة مكررة.\n' +
      (failedCount > 0 ? '• تعذر حذف ' + failedCount + ' من Supabase (تأكد من الصلاحيات والاتصال).\n' : '') +
      '• تم الاحتفاظ بـ ' + plan.length + ' سيارة وتحديث بياناتها بالكامل.'
    );
  }

  window.yahmaCheckDuplicates = handleDeduplicateFleet;
  window.yahmaFindDuplicates = findDuplicateCars;

  $('fleet-clean-duplicates')?.addEventListener('click', async () => {
    await handleDeduplicateFleet(cars);
  });
  /* عرض العربيات المستبعدة (حذفها المستخدم يدويًا) مع إمكانية الاستعادة */
  $('fleet-excluded-btn')?.addEventListener('click', () => {
    if(typeof excludedCars!=='function'){ alert('قائمة المستبعدة غير متاحة.'); return; }
    const list=excludedCars();
    const esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const overlay=document.createElement('div');
    overlay.className='overlay'; overlay.style.display='flex';
    overlay.innerHTML='<div class="modal" style="max-width:620px;max-height:85vh;overflow:auto">'
      +'<h2>🚫 العربيات المستبعدة <span style="font-size:13px;color:var(--muted);font-weight:600">('+list.length+')</span></h2>'
      +'<p class="muted-small" style="margin:0 0 12px">عربيات حذفتها يدويًا — لا تعود للأسطول مع رفع الشيت. استخدم «استعادة» لإعادتها (أو أضفها يدويًا).</p>'
      + (list.length ? '<table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr style="background:var(--ds-soft)"><th style="padding:8px;text-align:right">اللوحة</th><th style="padding:8px;text-align:right">الماركة / الموديل</th><th style="padding:8px;text-align:right">الفرع</th><th style="padding:8px;text-align:right">تاريخ الحذف</th><th style="padding:8px"></th></tr></thead><tbody>'
        + list.map((x,i)=>'<tr style="border-bottom:1px solid var(--line)"><td style="padding:7px 8px;font-weight:800">'+esc(x.plate)+'</td><td style="padding:7px 8px">'+esc((x.brand||'')+' '+(x.model||'')).trim()+'</td><td style="padding:7px 8px">'+esc(x.branch||'—')+'</td><td style="padding:7px 8px;color:var(--muted)">'+esc(String(x.at||'').slice(0,10))+'</td><td style="padding:7px 8px"><button type="button" class="btn btn-ghost btn-small" data-restore="'+i+'">↩ استعادة</button></td></tr>').join('')
        +'</tbody></table>' : '<div class="empty">لا توجد عربيات مستبعدة حاليًا.</div>')
      +'<div class="modal-actions"><div></div><div class="modal-actions-right"><button class="btn btn-ghost" type="button" id="excl-close">إغلاق</button></div></div>'
      +'</div>';
    document.body.appendChild(overlay);
    overlay.querySelector('#excl-close').onclick=()=>overlay.remove();
    overlay.onclick=e=>{ if(e.target===overlay) overlay.remove(); };
    overlay.querySelectorAll('[data-restore]').forEach(btn=>btn.onclick=()=>{
      const item=list[+btn.dataset.restore];
      if(!item) return;
      if(!confirm('استعادة العربية '+item.plate+' للأسطول؟\n(ستظهر من جديد ويمكن أن تُحدَّث بالشيت)')) return;
      const restored=restoreExcludedCar(item.key||item.plate);
      overlay.remove();
      if(restored){
        /* أعد تفعيل العربية في الأسطول (كانت مؤرشفة) واحفظ */
        try{
          const target=fleet.find(c=>String(c.id)===String(restored.carId) || excludedKeyOf(c.plate)===String(restored.key));
          if(target){
            target.carStatus='نشط';
            delete target.archivedAt;
            if(typeof saveData==='function'){ saveData([target.id]).catch(()=>{}); }
          }
        }catch(_){}
        if(typeof window.render==='function') window.render();
        else render(content, fleet);
      }
    });
  });
  $('fleet-clear-filters')?.addEventListener('click',()=>{if(search) search.value='';filters.forEach(el=>{if(el) el.value='';});activeQuick='';selectedIds.clear();_filterCacheKey=null;_filterCacheRows=null;resetAndDraw();updateBulkBar();});
  window._yahmaModuleExport = function(fmt){
    const rows=getFilteredRows();
    if(!rows.length){alert('لا توجد نتائج مطابقة للفلاتر.');return;}
    if(fmt==='pdf'){
      const d=fleetExportData(rows);
      const name='نتائج-الأسطول-مفلتر-'+new Date().toISOString().slice(0,10)+'.pdf';
      if(window.YahmaExport&&window.YahmaExport.exportTablePdf){
        window.YahmaExport.exportTablePdf({title:'نتائج الأسطول المفلترة',subtitle:'عدد السجلات: '+rows.length,headers:d.headers,rows:d.data,buttonId:'fleet-export-pdf',filename:name});
      } else if(typeof openPrintWindow==='function') openPrintWindow('نتائج الأسطول المفلترة','عدد السجلات: '+rows.length,d.headers,d.data);
      else alert('تعذر فتح نافذة PDF');
      return;
    }
    exportRows(rows);
  };

  /* ===== تصدير مخصص — اختيار الأعمدة =====
     نفس مصدر أعمدة التصدير العادي — مفيش قائمة تانية منفصلة. */
  const EXPORT_COLUMNS = FLEET_EXPORT_COLUMNS;
  function customExportData(sel,rows){
    const stages=getPaymentStages();
    const cols=sel.map(k=>FLEET_EXPORT_COLUMNS.find(c=>c.key===k));
    return {
      headers:cols.map(c=>c.label),
      data:rows.map(c=>cols.map(col=>col.get(c,stages)))
    };
  }

  function buildColumnCheckboxes(){
    const container=document.getElementById('export-columns-list');
    if(!container) return;
    container.innerHTML=EXPORT_COLUMNS.map(col=>`
      <label class="export-col-item" style="display:flex;align-items:center;gap:6px;padding:6px;border:1px solid var(--line,#e1e6f1);border-radius:8px;cursor:pointer">
        <input type="checkbox" class="export-col-chk" data-key="${col.key}" checked style="accent-color:#0B918D">
        <span>${col.label}</span>
      </label>
    `).join('');
  }

  function openCustomExport(){
    const modal=document.getElementById('fleet-export-custom-modal');
    if(modal){modal.style.display='flex'; buildColumnCheckboxes();}
  }
  function closeCustomExport(){
    const modal=document.getElementById('fleet-export-custom-modal');
    if(modal){modal.style.display='none';}
  }

  $('fleet-export-custom')?.addEventListener('click',openCustomExport);
  $('export-custom-cancel')?.addEventListener('click',closeCustomExport);
  $('export-select-all')?.addEventListener('click',()=>{
    document.querySelectorAll('.export-col-chk').forEach(cb=>cb.checked=true);
  });
  $('export-select-none')?.addEventListener('click',()=>{
    document.querySelectorAll('.export-col-chk').forEach(cb=>cb.checked=false);
  });

  $('export-custom-xlsx')?.addEventListener('click',()=>{
    const checked=document.querySelectorAll('.export-col-chk:checked');
    if(!checked.length){alert('اختر عمودًا واحدًا على الأقل.');return;}
    const sel=[...checked].map(cb=>cb.dataset.key);
    const rows=getFilteredRows();
    if(!rows.length){alert('لا توجد نتائج مطابقة للفلاتر.');return;}
    const d=customExportData(sel,rows);
    const headers=d.headers, data=d.data;
    const name='سيارات-مخصص-'+new Date().toISOString().slice(0,10)+'.xlsx';
    if(window.YahmaExport&&window.YahmaExport.exportRowsToExcel){
      window.YahmaExport.exportRowsToExcel(name,'سيارات مخصص',headers,data);
    } else {
      alert('مكتبة التصدير غير متاحة.');
    }
    closeCustomExport();
  });

  $('export-custom-pdf')?.addEventListener('click',()=>{
    const checked=document.querySelectorAll('.export-col-chk:checked');
    if(!checked.length){alert('اختر عمودًا واحدًا على الأقل.');return;}
    const sel=[...checked].map(cb=>cb.dataset.key);
    const rows=getFilteredRows();
    if(!rows.length){alert('لا توجد نتائج مطابقة للفلاتر.');return;}
    const d=customExportData(sel,rows);
    const headers=d.headers, data=d.data;
    const name='سيارات-مخصص-'+new Date().toISOString().slice(0,10)+'.pdf';
    if(window.YahmaExport&&window.YahmaExport.exportTablePdf){
      window.YahmaExport.exportTablePdf({title:'تصدير مخصص — نتائج الأسطول',subtitle:'عدد السجلات: '+rows.length,headers:headers,rows:data,buttonId:'fleet-export-custom-pdf',filename:name});
    } else if(typeof openPrintWindow==='function') {
      openPrintWindow('تصدير مخصص — نتائج الأسطول','عدد السجلات: '+rows.length,headers,data);
    } else {
      alert('تعذر فتح نافذة PDF');
    }
    closeCustomExport();
  });

  window._yahmaGetFilteredCars = getFilteredRows;
  /* أزرار fleet-export-* اتشالت من الشاشة. الربط هنا كان من غير ?.،
     فكان بيعمل TypeError ويوقّف رسم تبويب الأسطول كله. */
  $('fleet-export-filtered')?.addEventListener('click',()=>window._yahmaModuleExport('xlsx'));
  $('fleet-export-pdf')?.addEventListener('click',()=>window._yahmaModuleExport('pdf'));

  // Bulk actions
  const selectAllVisible=()=>{
    getFilteredRows().forEach(c=>selectedIds.add(String(c.id)));
    draw(); updateBulkBar();
  };
  const clearSelection=()=>{ selectedIds.clear(); draw(); updateBulkBar(); };
  $('bulk-head-check')?.addEventListener('change', (e)=>{
    if(e.target.checked) selectAllVisible(); else clearSelection();
  });
  $('bulk-select-all')?.addEventListener('change', (e)=>{
    if(e.target.checked) selectAllVisible(); else clearSelection();
  });
  $('fleet-admin-to-renewals')?.addEventListener('click', ()=>fleetAdminMoveSelectedCars('renewals'));
  $('fleet-admin-to-payments')?.addEventListener('click', ()=>fleetAdminMoveSelectedCars('payments'));
  $('fleet-admin-to-paid')?.addEventListener('click', ()=>fleetAdminMoveSelectedCars('paid'));
  $('fleet-admin-to-renewed')?.addEventListener('click', ()=>fleetAdminMoveSelectedCars('renewed'));
  $('bulk-renew-license')?.addEventListener('click', bulkRenewLicense);
  $('bulk-renew-card')?.addEventListener('click', bulkRenewCard);
  $('bulk-set-status')?.addEventListener('click', bulkSetStatus);
  $('bulk-set-inspection')?.addEventListener('click', bulkSetInspection);
  $('bulk-export')?.addEventListener('click', bulkExportSelected);
  $('bulk-mark-sold')?.addEventListener('click', async ()=>{
    const cars=getSelectedCars();
    if(!cars.length) return;
    const plates=cars.map(c=>c.plate);
    selectedIds.clear();
    await removeSoldVehiclesByPlates(plates);
  });
  $('bulk-clear-sel')?.addEventListener('click', clearSelection);

  // ===== رفع شيت تحديث بيانات السيارات =====
  const fleetFileInput = document.createElement('input');
  fleetFileInput.type = 'file';
  fleetFileInput.accept = '.xlsx,.xls,.csv';
  fleetFileInput.style.display = 'none';
  document.body.appendChild(fleetFileInput);

  fleetFileInput.onchange = async function(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async function(e) {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = global.XLSX.read(data, { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const json = XLSX.utils.sheet_to_json(sheet);

        if (!json.length) {
          alert('الملف فارغ.');
          return;
        }

        let updated = 0;
        let notFound = 0;
        const carsToSave = [];

        // دالة للبحث عن قيمة العمود بأسماء متعددة
        const getCellValue = (row, possibleNames) => {
          for (const name of possibleNames) {
            if (row[name] !== undefined && row[name] !== '' && row[name] !== null) {
              return row[name];
            }
          }
          return undefined;
        };

        for (const row of json) {
          const plate = row['رقم اللوحة'] || row.plate || '';
          if (!plate) continue;

          const car = fleet.find(c => String(c.plate || '').trim() === String(plate).trim());
          if (!car) {
            notFound++;
            continue;
          }

          // تحديث الحقول المتاحة
          if (row['الماركة'] !== undefined) car.brand = row['الماركة'];
          if (row['النوع'] !== undefined) car.type = row['النوع'];
          if (row['الموديل'] !== undefined) car.model = row['الموديل'];
          if (row['اللون'] !== undefined) car.color = row['اللون'];
          if (row['الرقم التسلسلي'] !== undefined) car.serial = row['الرقم التسلسلي'];
          if (row['حالة الرخصة'] !== undefined) car.licenseStatus = row['حالة الرخصة'];
          if (row['تاريخ انتهاء الرخصة'] !== undefined) car.licenseExpiry = row['تاريخ انتهاء الرخصة'];
          if (row['حالة التأمين'] !== undefined) car.insuranceStatus = row['حالة التأمين'];
          if (getCellValue(row, ['المالك', 'صاحب السيارة', 'اسم المالك', 'اسم العميل', 'العميل']) !== undefined) car.owner = getCellValue(row, ['المالك', 'صاحب السيارة', 'اسم المالك', 'اسم العميل', 'العميل']);
          if (getCellValue(row, ['رقم المالك', 'رقم هوية المالك', 'هوية المالك', 'رقم الهوية', 'الهوية الوطنية', 'رقم الهوية الوطنية']) !== undefined) car.ownerNumber = getCellValue(row, ['رقم المالك', 'رقم هوية المالك', 'هوية المالك', 'رقم الهوية', 'الهوية الوطنية', 'رقم الهوية الوطنية']);

          updated++;
          carsToSave.push(car.id);
        }

        // حفظ التغييرات
        if (typeof saveData === 'function') {
          await saveData(carsToSave);
        }

        // إعادة رسم الصفحة
        if (typeof render === 'function') render();

        alert(`تم تحديث ${updated} سيارة بنجاح.\n${notFound} سيارة لم يتم العثور عليها (تأكد من رقم اللوحة).`);
      } catch (err) {
        alert('خطأ في قراءة الملف: ' + (err.message || err));
        console.error(err);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  $('fleet-excel-import')?.addEventListener('click', () => fleetFileInput.click());
  // Pagination controls
  $('pager-first')?.addEventListener('click', ()=>{ currentPage=1; requestAnimationFrame(draw); });
  $('pager-prev')?.addEventListener('click', ()=>{ currentPage=Math.max(1,currentPage-1); requestAnimationFrame(draw); });
  $('pager-next')?.addEventListener('click', ()=>{ currentPage++; requestAnimationFrame(draw); });
  $('pager-last')?.addEventListener('click', ()=>{
    const total=getFilteredRows().length;
    const size=pageSize>0?pageSize:total||1;
    currentPage=Math.max(1, Math.ceil((total||1)/size));
    draw();
  });
  $('pager-size')?.addEventListener('change', (e)=>{
    pageSize=parseInt(e.target.value,10)||0;
    currentPage=1;
    draw();
  });

  // View toggle (table / cards)
  let fleetView = window.innerWidth <= 700 ? 'cards' : 'table';
  const applyView=()=>{
    const wrap=$('fleet-scroll'), cards=$('fleet-cards');
    if(fleetView==='cards'){ wrap?.classList.add('hide-mobile'); cards?.classList.add('show-mobile'); }
    else { wrap?.classList.remove('hide-mobile'); cards?.classList.remove('show-mobile'); }
    document.querySelectorAll('#fleet-view-toggle button').forEach(b=>b.classList.toggle('active', b.dataset.view===fleetView));
  };
  document.querySelectorAll('#fleet-view-toggle button').forEach(b=>b.addEventListener('click',()=>{ fleetView=b.dataset.view; applyView(); }));

  // زر إضافة سيارة أولى من حالة الفراغ
  $('fleet-empty-add-car')?.addEventListener('click',()=>{
    try{ openModal(null); }catch(_){yahmaErr(_,'fleet-view.js:empty-add-car');}
  });

  applyView();
  draw();
  updateBulkBar();
}
  window.YahmaFleetView = { render };
})(window !== undefined ? window : this);
