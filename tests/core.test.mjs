import test from 'node:test';
import assert from 'node:assert/strict';
import { entitled, defaultSettings, normaliseBooking, normaliseSettings } from '../lib/core.mjs';

test('dormant future billing helper rejects cancelled and unpaid subscriptions', () => {
  for (const status of ['canceled', 'unpaid', 'incomplete', 'paused']) {
    assert.equal(entitled({ status, paid_through_at: '2099-01-01T00:00:00Z' }), false);
  }
});
test('dormant future billing helper requires a future paid-through date', () => {
  assert.equal(entitled({ status: 'active', paid_through_at: '2020-01-01T00:00:00Z' }), false);
  assert.equal(entitled({ status: 'active', paid_through_at: '2099-01-01T00:00:00Z' }), true);
  assert.equal(entitled({ status: 'active' }), false);
});
test('dormant future billing helper allows only explicit grace period', () => {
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


test('optional business terms are off by default and required only when enabled',async()=>{
 const {publicSettings,normaliseBookingRequest}=await import('../lib/core.mjs');
 const {ukToday}=await import('../lib/booking-dry-run.mjs');
 const raw={customerName:'Test Name',email:'test@example.invalid',addressLine:'12 Test Road',postcode:'BT20 1AB',items:[{serviceId:'standard-clean',quantity:1,nextEmptyDate:ukToday()}]};
 assert.equal(publicSettings(defaultSettings).termsEnabled,false);
 assert.equal(normaliseBookingRequest(raw,defaultSettings).termsAcceptance,undefined);
 const s=normaliseSettings({...defaultSettings,termsEnabled:true,termsText:'Business terms',termsUrl:'https://example.invalid/terms'});
 const pub=publicSettings(s);
 assert.equal(pub.termsEnabled,true);assert.equal(pub.termsText,'Business terms');assert.equal(pub.termsUrl,'https://example.invalid/terms');
 assert.throws(()=>normaliseBookingRequest(raw,s),/Accept the current terms/);
 assert.throws(()=>normaliseBookingRequest({...raw,termsAccepted:true,termsVersion:'stale'},s),/Accept the current terms/);
 const accepted=normaliseBookingRequest({...raw,termsAccepted:true,termsVersion:pub.termsVersion},s).termsAcceptance;
 assert.equal(accepted.version,pub.termsVersion);assert.equal(accepted.text,'Business terms');assert.ok(Number.isFinite(Date.parse(accepted.acceptedAt)));
 assert.equal(normaliseBookingRequest(raw,s,{preview:true}).termsAcceptance,undefined);
 const changed=normaliseSettings({...s,termsText:'Updated terms'});
 assert.notEqual(publicSettings(changed).termsVersion,pub.termsVersion);
 assert.throws(()=>normaliseBookingRequest({...raw,termsAccepted:true,termsVersion:pub.termsVersion},changed));
});
test('enabled terms need content, reject unsafe links and hide disabled terms from public settings',async()=>{
 const {publicSettings}=await import('../lib/core.mjs');
 assert.throws(()=>normaliseSettings({...defaultSettings,termsEnabled:true}),/Add your terms/);
 for(const termsUrl of ['javascript:alert(1)','http://example.invalid','https://name:pass@example.invalid'])assert.throws(()=>normaliseSettings({...defaultSettings,termsEnabled:true,termsUrl}));
 const s=normaliseSettings({...defaultSettings,termsEnabled:false,termsText:'not published'});
 assert.equal(publicSettings(s).termsText,undefined);
});
