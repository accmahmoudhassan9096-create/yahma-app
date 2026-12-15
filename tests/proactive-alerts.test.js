/* تنبيهات قبل الموعد — قواعد النطاقات، منع التكرار، ورسالة واتساب. */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function dateDays(n) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function load() {
  const store = {};
  const sandbox = {
    console, Date, Math, JSON, Intl, Promise, Set, Object, Array, String, Number,
    isNaN, setTimeout, clearTimeout
  };
  sandbox.window = sandbox;
  sandbox.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  };
  sandbox.dateStatus = (value) => {
    if (!value) return { level: 'grey', days: null };
    const days = Math.round((new Date(value + 'T00:00:00') - new Date(dateDays(0) + 'T00:00:00')) / 86400000);
    return { level: days < 0 ? 'red' : days <= 30 ? 'amber' : 'green', days };
  };
  sandbox.inspectionDisplayStatus = (car) => (car && car.noInspection ? { level: 'red', label: 'تحتاج فحص' } : { level: 'green', label: 'ساري' });
  sandbox.fmtDate = () => '01/12/2026';
  sandbox.YahmaPayments = { localAll: () => [] };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'modules', 'proactive-alerts.js'), 'utf8'), vm.createContext(sandbox));
  return { api: sandbox.YahmaProactiveAlerts, store, sandbox };
}

test('تنبيه للرخصة والكارت داخل النطاقات، ومفيش تنبيه بعد 90 يوم', () => {
  const { api } = load();
  const car = { id: '1', plate: '1111', branch: 'الرياض', licenseExpiry: dateDays(20), cardExpiry: dateDays(-5) };
  const far = { id: '2', plate: '2222', branch: 'جدة', licenseExpiry: dateDays(120), cardExpiry: dateDays(200) };
  const alerts = api.build([car, far]);
  assert.deepStrictEqual(Array.from(alerts, (a) => a.id).sort(), ['1-card-expired', '1-license-d30']);
  assert.strictEqual(alerts.find((a) => a.type === 'license').label, 'خلال 30 يوم');
  assert.strictEqual(alerts.find((a) => a.type === 'card').label, 'منتهي');
});

test('السيارة في مرحلة دفع مفيش عليها تنبيهات', () => {
  const { api, sandbox } = load();
  sandbox.YahmaPayments.localAll = () => [{ carId: 'paid-1', status: 'paid' }];
  const alerts = api.build([
    { id: 'paid-1', plate: '3333', licenseExpiry: dateDays(10), cardExpiry: dateDays(-2) },
    { id: 'free', plate: '4444', licenseExpiry: dateDays(10) }
  ]);
  assert.ok(alerts.every((a) => a.carId !== 'paid-1'));
  assert.strictEqual(alerts.length, 1);
});

test('منع التكرار + تنبيه جديد لما السيارة تدخل نطاق تاني', () => {
  const { api } = load();
  const car = (days) => [{ id: '5', plate: '5555', branch: 'الدمام', licenseExpiry: dateDays(days) }];
  const first = api.due(car(85));
  assert.strictEqual(first.length, 1);
  assert.strictEqual(first[0].id, '5-license-d90');
  api.mark(first);
  assert.strictEqual(api.due(car(85)).length, 0, 'نفس النطاق ما يتكررش');
  const later = api.due(car(55));
  assert.strictEqual(later.length, 1, 'دخول نطاق 60 يوم تنبيه جديد');
  assert.strictEqual(later[0].id, '5-license-d60');
});

test('رسالة واتساب فيها اللوحة والنطاق وعدد التنبيهات', () => {
  const { api } = load();
  const alerts = api.build([{ id: '7', plate: '7777', branch: 'الرياض', licenseExpiry: dateDays(15) }]);
  const msg = api.text(alerts);
  assert.ok(msg.includes('7777'));
  assert.ok(msg.includes('خلال 30 يوم'));
  assert.ok(msg.includes('العدد: *1*'));
});

test('عدّاد التنبيه الأحمر بيعد السيارات اللي محتاجة فحص بس', () => {
  const { api } = load();
  assert.strictEqual(api.needsInspectionCount([
    { id: '1' },
    { id: '2', noInspection: true },
    { id: '3', noInspection: true }
  ]), 2);
  assert.strictEqual(api.needsInspectionCount([]), 0);
  /* من غير DOM مايرميش ويرجع العدد */
  assert.strictEqual(api.showInspectionAlert([{ id: '1', noInspection: true }]), 1);
  assert.strictEqual(api.showInspectionAlert([{ id: '2' }]), 0);
});

test('الفحص المطلوب بيظهر ملحوظ على تنبيه الرخصة', () => {
  const { api } = load();
  const alerts = api.build([{ id: '8', plate: '8888', licenseExpiry: dateDays(80), noInspection: true }]);
  assert.strictEqual(alerts[0].inspection, true);
});
