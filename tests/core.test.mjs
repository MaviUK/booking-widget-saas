import test from 'node:test';
import assert from 'node:assert/strict';
import { entitled, defaultSettings, normaliseBooking, normaliseSettings } from '../lib/core.mjs';

test('cancelled and unpaid subscriptions never allow booking', () => {
  for (const status of ['canceled', 'unpaid', 'incomplete', 'paused']) {
    assert.equal(entitled({ status, paid_through_at: '2099-01-01T00:00:00Z' }), false);
  }
});
test('active subscription requires a future paid-through date', () => {
  assert.equal(entitled({ status: 'active', paid_through_at: '2020-01-01T00:00:00Z' }), false);
  assert.equal(entitled({ status: 'active', paid_through_at: '2099-01-01T00:00:00Z' }), true);
  assert.equal(entitled({ status: 'active' }), false);
});
test('past due only allowed in explicit grace period', () => {
  assert.equal(entitled({ status: 'past_due', grace_until: '2099-01-01T00:00:00Z' }), true);
  assert.equal(entitled({ status: 'past_due' }), false);
});
test('rejects unsafe or malformed allowed origins', () => {
  for (const domain of ['http://example.com', 'https://example.com/a', 'https://x.com@evil.org', 'javascript:hello']) {
    assert.throws(() => normaliseSettings({ ...defaultSettings, allowedOrigins: [domain] }));
  }
});
test('booking cannot inject price or select unavailable service', () => {
  const base = { customerName: 'Test Name', email: 'test@example.com', addressLine: '12 High Street', postcode: 'BT20 1AB', serviceId: 'standard-clean', pricePence: 1 };
  assert.equal(normaliseBooking(base, defaultSettings).pricePence, 1500);
  assert.throws(() => normaliseBooking({ ...base, serviceId: 'hacked' }, defaultSettings));
});


test('Service mapping IDs are stored only in private settings', async () => {
  const { publicSettings } = await import('../lib/core.mjs');
  const settings = normaliseSettings({
    ...defaultSettings,
    allowedOrigins: ['https://example.com'],
    services: [{
      id: 'regular', name: 'Regular clean', pricePence: 500, cadence: 'four_weekly',
      squeegeeServiceId: '11111111-1111-4111-8111-111111111111'
    }]
  });
  assert.equal(settings.services[0].squeegeeServiceId, '11111111-1111-4111-8111-111111111111');
  const publicForm = publicSettings(settings);
  assert.equal(publicForm.services[0].squeegeeServiceId, undefined);
  assert.equal(publicForm.allowedOrigins, undefined);
  assert.equal(JSON.stringify(publicForm).includes('11111111-1111-4111-8111-111111111111'), false);
  assert.equal(publicForm.services[0].pricePence, 500);
});
test('Rejects unsafe Squeegee service identifiers', () => {
  assert.throws(() => normaliseSettings({
    ...defaultSettings, services: [{ ...defaultSettings.services[0], squeegeeServiceId: '../private' }]
  }), /Invalid Squeegee service mapping/);
});
