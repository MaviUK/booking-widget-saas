import test from 'node:test';
import assert from 'node:assert/strict';
import { eligibleSqueegeeJobChoices, resolveSqueegeeTestService } from '../assets/test-job-choices.js';
import { buildUnscheduledTestJob } from '../lib/squeegee-test-job.mjs';

const blue = '11111111-1111-4111-8111-111111111111';
const brown = '22222222-2222-4222-8222-222222222222';
const commercial = '33333333-3333-4333-8333-333333333333';
const attempt = '44444444-4444-4444-8444-444444444444';
const catalog = [
  { id: blue, description: '(One Off) Blue' },
  { id: brown, description: '(4 Weekly) Brown' },
  { id: commercial, description: 'Commercial clean' }
];

test('all live service types are selectable without website mappings', () => {
  assert.deepEqual(eligibleSqueegeeJobChoices(catalog), catalog.map(s => ({
    id: s.id, label: s.description, selectable: true
  })));
});
test('the owner can select any live UUID, including a recurring-labelled service', () => {
  for (const entry of catalog) {
    const selected = resolveSqueegeeTestService(catalog, entry.id);
    assert.equal(selected.id, entry.id);
    const payload = buildUnscheduledTestJob(selected.id, attempt);
    assert.deepEqual(payload.services, [entry.id]);
    assert.equal(payload.price, 0);
    assert.equal(payload.frequencyType, 'adhoc');
    assert.equal(payload.firstAppointment.initialDate, undefined);
    assert.equal(payload.frequencyInterval, undefined);
  }
});
test('a missing, stale or other-business service is never accepted', () => {
  assert.deepEqual(eligibleSqueegeeJobChoices(null), []);
  assert.deepEqual(eligibleSqueegeeJobChoices([]), []);
  assert.equal(resolveSqueegeeTestService([], blue), null);
  assert.equal(resolveSqueegeeTestService([catalog[1]], blue), null);
  assert.equal(resolveSqueegeeTestService(catalog, null), null);
  assert.equal(resolveSqueegeeTestService(catalog, '../private'), null);
});
test('invalid entries and duplicates are excluded; unsupported IDs are displayed but not writable', () => {
  const all = [...catalog, catalog[0],
    { id: '../private', description: 'Invalid' },
    { id: 'legacy-service', description: 'Legacy service' },
    { id: attempt, description: '' }];
  const choices = eligibleSqueegeeJobChoices(all);
  assert.equal(choices.length, 4);
  assert.deepEqual(choices[3], { id: 'legacy-service', label: 'Legacy service — unsupported test job ID', selectable: false });
  assert.equal(resolveSqueegeeTestService(all, 'legacy-service'), null);
});
