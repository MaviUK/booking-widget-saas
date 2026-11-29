import test from 'node:test';
import assert from 'node:assert/strict';
import { makeServiceDrafts, newServiceDraft, changeServiceMapping, serviceSettingsFromDrafts, MAX_SERVICES } from '../assets/service-designer.js';
import { defaultSettings, normaliseSettings, publicSettings, normaliseBooking } from '../lib/core.mjs';
const external = '11111111-1111-4111-8111-111111111111';
const website = 'web-22222222-2222-4222-8222-222222222222';
const catalogEntry = { id: external, description: ' (4 Weekly) Blue ' };

test('import uses live name and independent private mapping, never guesses price or frequency', () => {
  const row = newServiceDraft(website, catalogEntry);
  assert.deepEqual(row, { id: website, name: '(4 Weekly) Blue', price: '', cadence: '', squeegeeServiceId: external });
  assert.throws(() => serviceSettingsFromDrafts([row]), /price/);
  row.price = '5.00';
  assert.throws(() => serviceSettingsFromDrafts([row]), /frequency/);
  row.cadence = 'four_weekly';
  const settings = normaliseSettings({ ...defaultSettings, services: serviceSettingsFromDrafts([row]) });
  assert.equal(settings.services[0].pricePence, 500);
  assert.equal(settings.services[0].squeegeeServiceId, external);
  assert.equal(JSON.stringify(publicSettings(settings)).includes(external), false);
  assert.equal(normaliseBooking({ customerName: 'Test Customer', email: 'test@example.com',
    addressLine: '10 Example Street', postcode: 'BT20 1AB', serviceId: website, pricePence: 1 }, settings).pricePence, 500);
});
test('existing saved options round-trip without losing their IDs or mapping', () => {
  const services = [{ id: 'old-option', name: 'Existing option', pricePence: 1500, cadence: 'one_off', squeegeeServiceId: external },
    { id: 'unmapped', name: 'Unmapped', pricePence: 0, cadence: 'weekly', squeegeeServiceId: null }];
  assert.deepEqual(serviceSettingsFromDrafts(makeServiceDrafts(services)), services);
});
test('only selected draft options are published, and removing an option removes it from the widget', () => {
  const one = { ...newServiceDraft('web-1', catalogEntry), price: '15', cadence: 'one_off' };
  const two = { ...newServiceDraft('web-2', catalogEntry), price: '5', cadence: 'four_weekly' };
  const drafts = [one, two];
  const settings = normaliseSettings({ ...defaultSettings, services: serviceSettingsFromDrafts(drafts.filter(row => row.id !== one.id)) });
  assert.deepEqual(publicSettings(settings).services.map(s => s.id), ['web-2']);
  assert.throws(() => serviceSettingsFromDrafts([]), /between 1/);
});
test('supports all 27 services and bounds the settings size', () => {
  const drafts = Array.from({ length: MAX_SERVICES }, (_, i) => ({
    ...newServiceDraft('web-' + i, { id: 'service-' + i, description: 'Service ' + i }), price: '5', cadence: 'weekly'
  }));
  for (const count of [27, MAX_SERVICES]) {
    const services = serviceSettingsFromDrafts(drafts.slice(0, count));
    assert.equal(normaliseSettings({ ...defaultSettings, services }).services.length, count);
  }
  assert.throws(() => serviceSettingsFromDrafts([...drafts, drafts[0]]));
});
test('rejects invalid prices, IDs, duplicate IDs and malformed external mappings', () => {
  const row = { ...newServiceDraft(website, catalogEntry), price: '5', cadence: 'one_off' };
  for (const price of ['', '-1', '1.234', '1e2', '100001', 'NaN']) {
    assert.throws(() => serviceSettingsFromDrafts([{ ...row, price }]));
  }
  assert.throws(() => serviceSettingsFromDrafts([row, row]));
  assert.throws(() => newServiceDraft(external, catalogEntry));
  assert.throws(() => newServiceDraft(website, { id: '../private', description: 'Bad' }));
  assert.throws(() => serviceSettingsFromDrafts([{ ...row, squeegeeServiceId: '../private' }]));
});

test('changing the mapped service fills the editable name without altering the website ID, price or frequency', () => {
  const replacement = { id: '33333333-3333-4333-8333-333333333333', description: ' (One Off) Brown ' };
  const initial = { ...newServiceDraft(website, catalogEntry), name: 'My custom name', price: '7.50',
    cadence: 'custom', frequencyType: 'weeks', frequencyInterval: 6 };
  const changed = changeServiceMapping(initial, [catalogEntry, replacement], replacement.id);
  assert.deepEqual(changed, { ...initial, name: '(One Off) Brown', squeegeeServiceId: replacement.id });
  assert.equal(initial.name, 'My custom name');
  changed.name = 'Brown bin cleaning';
  assert.equal(serviceSettingsFromDrafts([changed])[0].name, 'Brown bin cleaning');
  assert.deepEqual(changeServiceMapping(changed, [replacement], replacement.id), changed);
});
test('catalogue reloads and removing the mapping do not erase a manually edited name', () => {
  const initial = { ...newServiceDraft(website, catalogEntry), name: 'Custom display name', price: '5', cadence: 'weekly' };
  const saved = serviceSettingsFromDrafts([initial]);
  assert.equal(makeServiceDrafts(saved)[0].name, 'Custom display name');
  assert.deepEqual(changeServiceMapping(initial, [], ''), { ...initial, squeegeeServiceId: null });
  assert.throws(() => changeServiceMapping(initial, [], external), /valid service/);
  assert.throws(() => changeServiceMapping(initial, [{ id: '../private', description: 'Invalid' }], '../private'));
});
test('a service name copied from the catalogue fits the existing customer-facing name limit', () => {
  const initial = newServiceDraft(website);
  const item = { id: external, description: 'A'.repeat(90) };
  assert.equal(changeServiceMapping(initial, [item], item.id).name.length, 70);
});
