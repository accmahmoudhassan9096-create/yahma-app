/* قاعدة الفحص المعتمدة:
   السيارة تحتاج فحص لو رخصتها انتهت أو خلال 3 شهور من النهاردة،
   وإلا الفحص ساري. بتتحسب من التاريخ الحالي في كل استدعاء
   (بكرا وبعده السيارة بتنتقل تلقائياً لما تدخل النطاق). */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { utils } = require('./harness');

function dateAfterMonths(n) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setMonth(d.getMonth() + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function dateDays(n) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

test('الرخصة منتهية → السيارة تحتاج فحص', () => {
  const st = utils.inspectionDisplayStatus({ licenseExpiry: dateDays(-10), inspectionStatus: 'تم الفحص' });
  assert.strictEqual(st.level, 'red');
  assert.strictEqual(st.label, 'تحتاج فحص');
});

test('الرخصة خلال 3 شهور → السيارة تحتاج فحص حتى لو الحقل المخزّن تم الفحص', () => {
  const st = utils.inspectionDisplayStatus({ licenseExpiry: dateAfterMonths(2), inspectionStatus: 'تم الفحص' });
  assert.ok(st.level === 'amber' || st.level === 'red');
  assert.strictEqual(st.label, 'تحتاج فحص');
});

test('الرخصة أبعد من 3 شهور → الفحص ساري حتى لو الحقل المخزّن لم يفحص', () => {
  const st = utils.inspectionDisplayStatus({ licenseExpiry: dateAfterMonths(4), inspectionStatus: 'لم يفحص' });
  assert.strictEqual(st.level, 'green');
  assert.strictEqual(st.label, 'ساري');
});

test('التصنيف بيتحسب من التاريخ في كل استدعاء — سيارتين بنفس الحقل المخزّن مختلفين حسب الرخصة', () => {
  const far = { licenseExpiry: dateAfterMonths(5), inspectionStatus: 'تم الفحص' };
  const near = { licenseExpiry: dateAfterMonths(2), inspectionStatus: 'تم الفحص' };
  assert.strictEqual(utils.inspectionDisplayStatus(far).level, 'green');
  assert.strictEqual(utils.inspectionDisplayStatus(near).level, 'amber');
  /* الدالة بتنادى expiresWithinMonths/new Date في كل مرة، فالسيارة
     هتنتقل تلقائياً من green لـ amber لما رخصتها تدخل نطاق 3 شهور. */
});

test('سيارة في أي مرحلة دفع = تم الفحص حتى لو رخصتها خلال 3 شهور', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const sandbox = { console, Date, Math, JSON, Intl, Promise, Set, setTimeout, clearTimeout };
  sandbox.window = sandbox;
  sandbox.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {}
  };
  sandbox.YahmaPayments = {
    localAll: () => [
      { carId: 'c-under', status: 'pending' },
      { carId: 'c-paid', status: 'paid' },
      { carId: 'c-renew', status: 'paid', note: 'license-renewed|2026-01-01' }
    ]
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'modules', 'utils.js'), 'utf8'), ctx);

  const near = { id: 'c-under', licenseExpiry: dateAfterMonths(1), inspectionStatus: 'لم يفحص' };
  const paid = { id: 'c-paid', licenseExpiry: dateDays(-20), inspectionStatus: 'لم يفحص' };
  const renew = { id: 'c-renew', licenseExpiry: dateAfterMonths(2), inspectionStatus: 'منتهي' };
  const normal = { id: 'c-normal', licenseExpiry: dateAfterMonths(1), inspectionStatus: 'لم يفحص' };

  [near, paid, renew].forEach(function (car) {
    assert.strictEqual(sandbox.YahmaUtils.inspectionDisplayStatus(car).label, 'تم الفحص');
    assert.strictEqual(sandbox.YahmaUtils.inspectionDisplayStatus(car).level, 'green');
  });
  assert.strictEqual(sandbox.YahmaUtils.inspectionDisplayStatus(normal).label, 'تحتاج فحص',
    'سيارة مش في الدفع لسه بتتبع قاعدة الرخصة');
});

test('أداء: تقييم آلاف السيارات ما بيقرأش التخزين لكل سيارة', () => {
  /* كان الكود بيحسب توقيع الكاش بـ 3 getItem في كل نداء → 12,000
     قراءة لـ 4,000 سيارة، وده اللي كان بيبطّي التنقل بين التبويبات. */
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  let reads = 0;
  const sandbox = { console, Date, Math, JSON, Intl, Promise, Set, setTimeout, clearTimeout };
  sandbox.window = sandbox;
  sandbox.localStorage = { getItem: () => { reads++; return null; }, setItem: () => {}, removeItem: () => {} };
  sandbox.YahmaPayments = {
    localAll: () => { sandbox.localStorage.getItem('yahma-payment-paid-v1'); return []; }
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'modules', 'utils.js'), 'utf8'), vm.createContext(sandbox));

  for (let i = 0; i < 4000; i++) {
    sandbox.YahmaUtils.inspectionDisplayStatus({ id: 'c' + i, licenseExpiry: '2028-01-01' });
  }
  assert.ok(reads < 50, 'قراءات التخزين كانت ' + reads + ' — الكاش لازم يمنع القراءة لكل سيارة');
});

test('النص الخام لسه شغال زي ما كان (توافق مع الحقول القديمة)', () => {
  assert.strictEqual(utils.inspectionDisplayStatus('تم الفحص').level, 'green');
  assert.strictEqual(utils.inspectionDisplayStatus('لم يفحص').level, 'red');
  assert.strictEqual(utils.inspectionDisplayStatus('').level, 'grey');
});
