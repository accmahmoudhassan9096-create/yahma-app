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

test('النص الخام لسه شغال زي ما كان (توافق مع الحقول القديمة)', () => {
  assert.strictEqual(utils.inspectionDisplayStatus('تم الفحص').level, 'green');
  assert.strictEqual(utils.inspectionDisplayStatus('لم يفحص').level, 'red');
  assert.strictEqual(utils.inspectionDisplayStatus('').level, 'grey');
});
