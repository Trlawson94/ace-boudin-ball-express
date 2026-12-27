import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderNotification, eligibleChannels, failureDisposition } from '../server/notifications.js';
const id = '12345678-1234-1234-1234-123456789abc';
const link = 'https://example.test/?order=private-test-token';
test('all ten transactional templates are distinct and include private tracking', () => {
  const kinds = ['order_confirmed', 'paid', 'preparing', 'ready', 'completed', 'cancelled', 'refunded', 'payment_failed', 'invoice_available', 'refund_hold'];
  const messages = kinds.map(kind => renderNotification(kind, id, link));
  assert.equal(new Set(messages.map(m => m.subject)).size, kinds.length);
  for (const m of messages) {
    assert.ok(m.email.includes(link));
    assert.ok(m.sms.endsWith('Reply STOP to stop texts.'));
    assert.ok(!m.subject.includes(link));
  }
  assert.match(messages[0].email, /Payment is required/);
  assert.match(messages[5].email, /cancelled/);
  assert.match(messages[6].email, /refund has been processed/i);
});
test('unknown kinds and unsafe URLs are rejected', () => {
  for (const kind of ['marketing', 'constructor', '__proto__']) assert.throws(() => renderNotification(kind, id, link));
  for (const url of ['javascript:alert(1)', 'http://example.test/', 'https://user:pass@example.test/']) assert.throws(() => renderNotification('paid', id, url));
  assert.throws(() => renderNotification('paid', 'bad', link));
  assert.ok(renderNotification('paid', id, 'http://localhost:3000/?order=test'));
});
test('consent, preferences and current suppression control channels', () => {
  const contact = { email: 'test@example.test', phone: '+17135550123', smsConsent: true };
  assert.deepEqual(eligibleChannels(contact), ['email', 'sms']);
  assert.deepEqual(eligibleChannels({ ...contact, smsConsent: false }), ['email']);
  assert.deepEqual(eligibleChannels(contact, { email: false }), ['sms']);
  assert.deepEqual(eligibleChannels(contact, {}, { sms: true }), ['email']);
  assert.deepEqual(eligibleChannels(contact, { sms: false }, { email: true }), []);
  assert.deepEqual(eligibleChannels(null), []);
});
test('explicit transient rejection backs off and exhausts retries', () => {
  const now = 1000;
  assert.deepEqual(failureDisposition({ status: 429, attempt: 1, now }), { state: 'pending', reason: 'transient', nextAttemptAt: 31000 });
  assert.equal(failureDisposition({ status: 503, definitelyNotAccepted: true, attempt: 4, now }).nextAttemptAt, 241000);
  assert.deepEqual(failureDisposition({ status: 429, attempt: 5, now }), { state: 'failed', reason: 'retry_exhausted' });
});
test('permanent rejection and ambiguous acceptance are not retried blindly', () => {
  for (const status of [400, 401, 403, 404, 422]) assert.equal(failureDisposition({ status, attempt: 1 }).state, 'failed');
  for (const status of [undefined, 408, 500, 503]) assert.equal(failureDisposition({ status, attempt: 1 }).state, 'uncertain');
  assert.throws(() => failureDisposition({ attempt: 0 }));
});
