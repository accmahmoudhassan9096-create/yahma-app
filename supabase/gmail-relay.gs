/**
 * Yahma Gmail relay (Google Apps Script web app).
 * Sends platform emails from the script owner's Gmail account (MailApp, send-only permission). No domain needed.
 *
 * Setup: see supabase/GMAIL-RELAY-SETUP.md
 * Script Properties:  RELAY_TOKEN  (long random value, same as Supabase secret GMAIL_RELAY_TOKEN)
 * Optional property:  DAILY_CAP    (default 90 emails per day, Gmail free limit is about 100)
 */
var DEFAULT_DAILY_CAP = 90;
var SENDER_NAME = 'منصة يهماء لتأجير السيارات';

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return json_({ ok: false, error: 'POST only' });
}

function escapeHtml_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var props = PropertiesService.getScriptProperties();
    var expected = props.getProperty('RELAY_TOKEN');
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    // Fail closed: no configured token, or wrong token, rejects everything.
    if (!expected || expected.length < 20 || data.token !== expected) return json_({ ok: false, error: 'unauthorized' });

    var to = String(data.to || '').trim();
    var subject = String(data.subject || '').trim().slice(0, 200);
    var message = String(data.message || '');
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to)) return json_({ ok: false, error: 'invalid recipient' });
    if (!subject) return json_({ ok: false, error: 'missing subject' });
    if (message.length > 20000) return json_({ ok: false, error: 'message too long' });

    lock.waitLock(20000);
    var cap = Number(props.getProperty('DAILY_CAP')) || DEFAULT_DAILY_CAP;
    var today = Utilities.formatDate(new Date(), 'Asia/Riyadh', 'yyyy-MM-dd');
    var count = props.getProperty('COUNT_DATE') === today ? Number(props.getProperty('COUNT') || 0) : 0;
    if (count >= cap) return json_({ ok: false, error: 'daily limit reached (' + cap + ')' });

    var options = {
      name: SENDER_NAME,
      htmlBody: '<div dir="rtl" style="font-family:Arial,sans-serif;white-space:pre-wrap;line-height:1.8">' + escapeHtml_(message) +
        '</div><hr><div dir="rtl" style="color:#667085">' + SENDER_NAME + '</div>'
    };
    if (data.pdfBase64) {
      var name = String(data.filename || 'yahma-report.pdf').replace(/[^\w.\-\u0600-\u06FF]/g, '_').slice(0, 120);
      options.attachments = [Utilities.newBlob(Utilities.base64Decode(String(data.pdfBase64)), 'application/pdf', name)];
    }
    MailApp.sendEmail(to, subject, message + '\n\n— ' + SENDER_NAME, options);

    props.setProperty('COUNT_DATE', today);
    props.setProperty('COUNT', String(count + 1));
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err).slice(0, 200) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

/** Run once from the editor to grant Gmail permission. Sends nothing. */
function authorize() {
  Logger.log('Remaining Gmail quota today: ' + MailApp.getRemainingDailyQuota());
}

/** Run once from the editor: sends one test email to the script owner only. */
function sendTest() {
  var me = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail(me, 'اختبار ترحيل جيميل — منصة يهماء', 'هذه رسالة تجريبية للتأكد من أن الإرسال من جيميل يعمل. أُرسلت لك فقط.', { name: SENDER_NAME });
  Logger.log('Test sent to ' + me);
}
