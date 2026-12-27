// Transactional notification policy. No provider calls or persistence here.
const brand = 'Ace Boudin Ball Express';
const templates = Object.freeze({
  order_confirmed: ['Order received', 'We received your order. Payment is required before preparation begins.'],
  paid: ['Payment confirmed', 'Your payment is confirmed.'],
  preparing: ['Preparing your order', 'The kitchen is preparing your order.'],
  ready: ['Ready for pickup', 'Your order is ready for pickup.'],
  completed: ['Order completed', 'Your order is complete. Thank you!'],
  cancelled: ['Order cancelled', 'Your order has been cancelled.'],
  refunded: ['Refund processed', 'Your refund has been processed. Your bank may take additional time to post it.'],
});
export function renderNotification(kind, orderId, trackingUrl) {
  if (!Object.hasOwn(templates, kind)) throw new TypeError('Unknown transactional notification');
  if (typeof orderId !== 'string' || !/^[a-z0-9-]{8,64}$/i.test(orderId)) throw new TypeError('Invalid order ID');
  const url = new URL(trackingUrl);
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new TypeError('Invalid tracking URL');
  const [subject, body] = templates[kind];
  const message = `${brand}: Order ${orderId.slice(0, 8).toUpperCase()}. ${body} ${url.href}`;
  return { subject: `${brand} — ${subject}`, email: message, sms: `${message} Reply STOP to stop texts.` };
}
// Supply current preferences and suppression state again immediately before dispatch.
// Existing contact data is already normalized by domain.contact; no marketing channel exists here.
export function eligibleChannels(contact, preferences = {}, suppression = {}) {
  const channels = [];
  if (contact?.email && preferences.email !== false && suppression.email !== true) channels.push('email');
  if (contact?.phone && contact.smsConsent === true && preferences.sms !== false && suppression.sms !== true) channels.push('sms');
  return channels;
}
export const MAX_ATTEMPTS = 5;
// Attempt number includes the failed attempt. Unknown acceptance requires reconciliation,
// not automatic resending: a timeout or 5xx may follow provider acceptance.
export function failureDisposition({ status, definitelyNotAccepted = false, attempt, now = Date.now() }) {
  if (!Number.isInteger(attempt) || attempt < 1 || !Number.isFinite(now)) throw new TypeError('Invalid retry input');
  if (status === 429 || (definitelyNotAccepted === true && (status == null || status === 408 || (status >= 500 && status <= 599)))) {
    if (attempt >= MAX_ATTEMPTS) return { state: 'failed', reason: 'retry_exhausted' };
    return { state: 'pending', reason: 'transient', nextAttemptAt: now + Math.min(3600000, 30000 * 2 ** (attempt - 1)) };
  }
  if (Number.isInteger(status) && status >= 400 && status < 500 && status !== 408) return { state: 'failed', reason: 'provider_rejected' };
  return { state: 'uncertain', reason: 'acceptance_unknown' };
}
