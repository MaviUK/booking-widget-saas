import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFrequency, readFrequency, frequencySettings, frequencyLabel, explicitServiceFrequency } from '../assets/frequency.js';
import { defaultSettings, normaliseSettings, publicSettings, normaliseBooking } from '../lib/core.mjs';
import { newServiceDraft, makeServiceDrafts, serviceSettingsFromDrafts } from '../assets/service-designer.js';
import { dryRunSummary, ukToday } from '../lib/booking-dry-run.mjs';
import { getSqueegeeServices } from '../lib/squeegee.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const base = { id: 'test-service', name: 'Test clean', pricePence: 500, squeegeeServiceId: id };
const booking = { customerName: 'Test Customer', email: 'test@example.com', addressLine: '12 Test Road', postcode: 'BT20 1AB', serviceId: base.id };
test('legacy one-off, weekly and four-weekly remain unchanged', () => {
  for (const [cadence, type, interval] of [['one_off','adhoc',null],['weekly','weeks',1],['four_weekly','weeks',4]]) {
    const service = { ...base, cadence };
    assert.deepEqual(readFrequency(service), { frequencyType: type, frequencyInterval: interval });
    assert.deepEqual(serviceSettingsFromDrafts(makeServiceDrafts([service])), [service]);
    assert.deepEqual(normaliseSettings({ ...defaultSettings, services: [service] }).services, [service]);
  }
});
test('custom daily, fortnightly, six/eight-weekly and monthly schedules survive save, reload and preview', () => {
  for (const [type,n,label] of [['days',1,'Daily'],['days',10,'Every 10 days'],['weeks',2,'Every 2 weeks'],['weeks',6,'Every 6 weeks'],['weeks',8,'Every 8 weeks'],['months',1,'Monthly'],['months',3,'Every 3 months']]) {
    const service = { ...base, ...frequencySettings(type,n) };
    const settings = normaliseSettings({ ...defaultSettings, services: serviceSettingsFromDrafts(makeServiceDrafts([service])) });
    assert.deepEqual(settings.services[0], service);
    const published = publicSettings(settings).services[0];
    assert.equal(published.squeegeeServiceId, undefined);
    assert.deepEqual(readFrequency(published), { frequencyType: type, frequencyInterval: n });
    const request = normaliseBooking({ ...booking, frequencyType: 'days', frequencyInterval: 999, cadence: 'one_off' }, settings);
    assert.deepEqual(readFrequency(request), { frequencyType: type, frequencyInterval: n });
    const preview = dryRunSummary({ service: settings.services[0], scheduledDate: ukToday(), match: {} });
    assert.equal(preview.service.frequencyType, type);
    assert.equal(preview.service.frequencyInterval, n);
    assert.equal(preview.approvedToWrite, false);
    assert.equal(frequencyLabel(type,n), label);
  }
});
test('invalid frequency cannot be saved or silently converted to one-off', () => {
  for (const [type,n] of [['weeks',0],['weeks',-2],['days',1.5],['months',366],['weeks',''],['weeks','1e2'],['hours',3],['adhoc',2]]) {
    assert.throws(() => validateFrequency(type,n));
    assert.equal(explicitServiceFrequency({ frequencyType:type,frequencyInterval:n }),null);
    assert.throws(() => normaliseSettings({ ...defaultSettings, services: [{ ...base,cadence:'custom',frequencyType:type,frequencyInterval:n }] }));
  }
  assert.throws(() => normaliseSettings({ ...defaultSettings, services: [{ ...base,cadence:'unknown' }] }));
  assert.throws(() => readFrequency({cadence:'custom',frequencyType:'adhoc'}));
});
test('only explicit valid upstream frequency metadata is prefilled', async () => {
  const entries = [
    { id, description:'Regular clean', frequencyType:'weeks',frequencyInterval:6, apiKey:'secret' },
    { id:'22222222-2222-4222-8222-222222222222',description:'Every 4 weeks' },
    { id:'33333333-3333-4333-8333-333333333333',description:'Bad metadata',frequencyType:'weeks',frequencyInterval:-1 },
    { id:'44444444-4444-4444-8444-444444444444',description:'One-off',frequencyType:'adhoc' }
  ];
  const catalog = await getSqueegeeServices('test-key', async () => ({ok:true,json:async()=>({success:true,data:entries})}));
  const byId = Object.fromEntries(catalog.map(row=>[row.id,row]));
  const imported = newServiceDraft('web-1', byId[id]);
  assert.equal(imported.cadence,'custom');
  assert.equal(imported.frequencyType,'weeks');
  assert.equal(imported.frequencyInterval,6);
  assert.equal(imported.price,'');
  assert.equal(newServiceDraft('web-2',byId[entries[1].id]).cadence,'');
  assert.equal(newServiceDraft('web-3',byId[entries[2].id]).cadence,'');
  assert.equal(newServiceDraft('web-4',byId[entries[3].id]).cadence,'one_off');
  assert.equal(JSON.stringify(catalog).includes('secret'),false);
});
test('custom weekly interval 1 and 4 canonicalize to legacy values; monthly is not four-weekly', () => {
  assert.deepEqual(frequencySettings('weeks','1'),{cadence:'weekly'});
  assert.deepEqual(frequencySettings('weeks','4'),{cadence:'four_weekly'});
  assert.deepEqual(frequencySettings('months',1),{cadence:'custom',frequencyType:'months',frequencyInterval:1});
});
